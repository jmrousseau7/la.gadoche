// GET /api/instagram  ->  { "posts": ["https://www.instagram.com/p/.../", ...], "updatedAt": "..." }
//
// The latest posts of the site's own Instagram account, for the gallery. Part of the site's
// Worker (see index.js): Cloudflare runs it, the browser only ever sees its answer.
//
// It uses Meta's "Instagram API with Unified Login" (host graph.facebook.com, permission
// instagram_basic, professional account). This is the only setup Meta offers to apps created
// since late 2026; tokens of the older "Instagram Login" setup (graph.instagram.com) do not work
// here. Settings:
//
//   INSTAGRAM_TOKEN  secret, set in the Cloudflare dashboard (the Worker > Settings > Variables
//                    and Secrets: the runtime ones, not those of the Build section). The access
//                    token made in the Meta app dashboard (Instagram > API setup with Unified
//                    login > Generate access tokens). The posts shown are those of the Instagram
//                    account that token was generated for. Whether it expires is set by the
//                    app's login configuration: choose "Never". Meta has no simple way to renew
//                    it: if it does expire, make a new one and replace this secret.
//   IG_STORE         KV namespace binding, optional (it would be declared in wrangler.jsonc).
//                    Holds the last good answer, shown while Instagram cannot be reached or the
//                    token has stopped working. Without it the gallery falls back to its
//                    placeholders in those cases.
//
// The token never leaves this code: it is not in the answer and is never logged.
//
// Answers:
//   200 { posts, updatedAt }                 fresh list
//   200 { posts, updatedAt, stale: true }    Instagram could not be reached: last good list
//   200 { posts: [], error: 'unavailable' }  Instagram could not be reached and nothing is saved
//   503 { posts: [], error: 'not-configured' }  INSTAGRAM_TOKEN is missing

// The version is pinned on purpose. Meta retires a version about 2 years after its release.
const API = 'https://graph.facebook.com/v27.0';
const MAX_POSTS = 9;
const CACHE_SECONDS = 600; // an answer is reused this long: a new post shows up within 10 minutes
const RETRY_SECONDS = 60; // after a failure, wait this long before asking Instagram again
const TIMEOUT_MS = 8000;
const POST_LINK = /^https:\/\/(?:www\.)?instagram\.com\/(?:p|reel|tv)\/[A-Za-z0-9_-]+\/?$/;

export async function instagramFeed(request, env, ctx) {
  if (request.method !== 'GET') {
    const refused = json({ posts: [], error: 'method' }, 405, 'no-store');
    refused.headers.set('allow', 'GET');
    return refused;
  }
  // The edge cache. It works on the site's own domain; where it does not (Cloudflare does not
  // promise it on *.workers.dev), every visit simply asks Instagram again.
  const cache = caches.default;
  // One cache entry whatever the query string, so the cache cannot be bypassed with ?x=1, ?x=2...
  const cacheKey = new Request(new URL('/api/instagram', request.url).toString());
  const cached = await cache.match(cacheKey);
  if (cached) {
    return cached;
  }

  const token = env.INSTAGRAM_TOKEN;
  if (!token) {
    return json({ posts: [], error: 'not-configured' }, 503, 'no-store');
  }

  // The saved list is tied to the secret it came from (by its fingerprint, never the secret
  // itself). When the secret is replaced, for example with another account's, it is ignored.
  const store = env.IG_STORE;
  const seed = await fingerprint(token);
  let lastGood = store ? await readJson(store, 'feed') : null;
  if (lastGood?.seed !== seed) {
    lastGood = null;
  }

  let response;
  try {
    const posts = await latestPosts(token);
    const body = { posts, updatedAt: new Date().toISOString() };
    response = json(body, 200, `public, max-age=${CACHE_SECONDS}`);
    // Written only when the list changed, to stay far below the daily KV write allowance.
    if (store && JSON.stringify(lastGood?.posts) !== JSON.stringify(posts)) {
      ctx.waitUntil(store.put('feed', JSON.stringify({ ...body, seed })));
    }
  } catch (error) {
    console.error('Instagram feed failed:', describe(error));
    const body = lastGood?.posts?.length
      ? { posts: lastGood.posts, updatedAt: lastGood.updatedAt, stale: true }
      : { posts: [], error: 'unavailable' };
    response = json(body, 200, `public, max-age=${RETRY_SECONDS}`);
  }

  ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

/** Links of the newest posts, newest first. */
async function latestPosts(token) {
  const auth = `access_token=${encodeURIComponent(token)}`;
  // With this kind of token "me" is not the Instagram account: its number has to be asked for.
  const accounts = await getJson(`${API}/me/assigned_instagram_accounts?fields=id,username&${auth}`);
  const id = Array.isArray(accounts.data) ? accounts.data[0]?.id : null;
  if (typeof id !== 'string' || !/^\d+$/.test(id)) {
    throw new Error('no Instagram account is attached to this token');
  }
  const data = await getJson(`${API}/${id}/media?fields=permalink,timestamp&limit=${MAX_POSTS}&${auth}`);
  if (!Array.isArray(data.data)) {
    throw new Error('unexpected answer from Instagram');
  }
  return data.data
    .filter((media) => typeof media?.permalink === 'string' && POST_LINK.test(media.permalink))
    .sort((a, b) => String(b.timestamp ?? '').localeCompare(String(a.timestamp ?? '')))
    .slice(0, MAX_POSTS)
    .map((media) => media.permalink);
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
    // Meta's own reason and its number (190: token no longer valid, 10: permission missing...).
    const reason = data?.error;
    throw new Error(reason ? `${reason.message} (code ${reason.code ?? '?'})` : `HTTP ${res.status}`);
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
