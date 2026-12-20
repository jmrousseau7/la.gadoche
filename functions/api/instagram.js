// GET /api/instagram  ->  { "posts": ["https://www.instagram.com/p/.../", ...], "updatedAt": "..." }
//
// The latest posts of the site's own Instagram account, for the gallery. This is a Cloudflare
// Pages Function: Cloudflare runs it, the browser only ever sees its answer.
//
// It uses Meta's "Instagram API with Instagram Login" (host graph.instagram.com, permission
// instagram_business_basic, professional account). Set in the Pages project settings:
//
//   INSTAGRAM_TOKEN  secret. A long-lived Instagram user access token (valid 60 days). The posts
//                    shown are those of the account the token belongs to. To switch account, or
//                    after making a new token by hand, just replace this secret.
//   IG_STORE         KV namespace binding, optional but strongly recommended. Holds the renewed
//                    token and the last good answer. Without it the token cannot be renewed, and
//                    the gallery falls back to its placeholders about 60 days after the token was
//                    made.
//
// The token never leaves this function: it is not in the answer and is never logged.
//
// Answers:
//   200 { posts, updatedAt }                 fresh list
//   200 { posts, updatedAt, stale: true }    Instagram could not be reached: last good list
//   200 { posts: [], error: 'unavailable' }  Instagram could not be reached and nothing is saved
//   503 { posts: [], error: 'not-configured' }  INSTAGRAM_TOKEN is missing

const API = 'https://graph.instagram.com';
const API_VERSION = 'v27.0'; // pinned on purpose. Meta retires a version about 2 years after release.
const MAX_POSTS = 9;
const CACHE_SECONDS = 600; // an answer is reused this long: a new post shows up within 10 minutes
const RETRY_SECONDS = 60; // after a failure, wait this long before asking Instagram again
const RENEW_AFTER_MS = 7 * 24 * 3600 * 1000; // renew the 60-day token once it is a week old
const RENEW_RETRY_MS = 24 * 3600 * 1000; // after a failed renewal, try again a day later
const TIMEOUT_MS = 8000;
const POST_LINK = /^https:\/\/(?:www\.)?instagram\.com\/(?:p|reel|tv)\/[A-Za-z0-9_-]+\/?$/;

export async function onRequestGet(context) {
  const { request, env } = context;
  const cache = caches.default;
  // One cache entry whatever the query string, so the cache cannot be bypassed with ?x=1, ?x=2...
  const cacheKey = new Request(new URL('/api/instagram', request.url).toString());
  const cached = await cache.match(cacheKey);
  if (cached) {
    return cached;
  }

  const secret = env.INSTAGRAM_TOKEN;
  if (!secret) {
    return json({ posts: [], error: 'not-configured' }, 503, 'no-store');
  }

  // Everything saved is tied to the secret it came from (by its fingerprint, never the secret
  // itself). When the secret is replaced, the saved token and list are ignored: the new one wins.
  const store = env.IG_STORE;
  const seed = await fingerprint(secret);
  let [saved, lastGood] = store
    ? await Promise.all([readJson(store, 'token'), readJson(store, 'feed')])
    : [null, null];
  if (saved?.seed !== seed) {
    saved = null;
  }
  if (lastGood?.seed !== seed) {
    lastGood = null;
  }
  const token = saved?.token || secret;

  let response;
  try {
    const posts = await latestPosts(token);
    const body = { posts, updatedAt: new Date().toISOString() };
    response = json(body, 200, `public, max-age=${CACHE_SECONDS}`);
    if (store) {
      // Written only when the list changed, to stay far below the daily KV write allowance.
      if (JSON.stringify(lastGood?.posts) !== JSON.stringify(posts)) {
        context.waitUntil(store.put('feed', JSON.stringify({ ...body, seed })));
      }
      context.waitUntil(renewTokenIfDue(store, token, saved, seed));
    }
  } catch (error) {
    console.error('Instagram feed failed:', describe(error));
    const body = lastGood?.posts?.length
      ? { posts: lastGood.posts, updatedAt: lastGood.updatedAt, stale: true }
      : { posts: [], error: 'unavailable' };
    response = json(body, 200, `public, max-age=${RETRY_SECONDS}`);
  }

  context.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

/** Links of the newest posts, newest first. */
async function latestPosts(token) {
  const data = await getJson(
    `${API}/${API_VERSION}/me/media?fields=permalink,timestamp&limit=${MAX_POSTS}` +
      `&access_token=${encodeURIComponent(token)}`,
  );
  if (!Array.isArray(data.data)) {
    throw new Error('unexpected answer from Instagram');
  }
  return data.data
    .filter((media) => typeof media?.permalink === 'string' && POST_LINK.test(media.permalink))
    .sort((a, b) => String(b.timestamp ?? '').localeCompare(String(a.timestamp ?? '')))
    .slice(0, MAX_POSTS)
    .map((media) => media.permalink);
}

/**
 * Long-lived tokens last 60 days and can be renewed once they are a day old. Renewing weekly keeps
 * the site working as long as it gets at least one visit every couple of months.
 */
async function renewTokenIfDue(store, token, saved, seed) {
  const now = Date.now();
  const renewedAt = saved?.renewedAt ?? 0;
  if (now - renewedAt < RENEW_AFTER_MS || now - (saved?.triedAt ?? 0) < RENEW_RETRY_MS) {
    return;
  }
  try {
    const data = await getJson(
      `${API}/refresh_access_token?grant_type=ig_refresh_token` +
        `&access_token=${encodeURIComponent(token)}`,
    );
    if (typeof data.access_token !== 'string' || !data.access_token) {
      throw new Error('no token in the answer');
    }
    // Meta does not say whether this is a new token or the same one extended: always keep it.
    await store.put('token', JSON.stringify({ token: data.access_token, renewedAt: now, seed }));
  } catch (error) {
    // Expected the first day (a token under 24 hours old cannot be renewed yet).
    console.error('Instagram token renewal failed:', describe(error));
    await store.put('token', JSON.stringify({ token, renewedAt, triedAt: now, seed }));
  }
}

/** SHA-256 of a text, in hex. */
async function fingerprint(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function getJson(url) {
  const res = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    // not JSON: handled below
  }
  if (!res.ok || !data || data.error) {
    throw new Error(data?.error?.message ?? `HTTP ${res.status}`);
  }
  return data;
}

async function readJson(store, key) {
  try {
    return await store.get(key, 'json');
  } catch {
    return null; // unreadable entry: carry on as if there were none
  }
}

/** Error text that is safe to log: short, and with any token removed. */
function describe(error) {
  return `${error?.name ?? 'Error'}: ${String(error?.message ?? error)}`
    .replace(/access_token=[^&\s"']+/g, 'access_token=[removed]')
    .slice(0, 300);
}

function json(body, status, cacheControl) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': cacheControl,
      'x-content-type-options': 'nosniff',
    },
  });
}
