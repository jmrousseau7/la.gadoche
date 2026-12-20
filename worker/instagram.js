// GET /api/instagram  ->  { "posts": [{ "link", "image", "kind", "caption" }, ...], "updatedAt": "..." }
//
// The latest posts of the site's own Instagram account, for the gallery, which draws them itself
// (a picture and a caption, linking to the post). Part of the site's Worker (see index.js):
// Cloudflare runs it, the browser only ever sees its answer.
//
// It uses Meta's "Instagram API with Unified Login" (host graph.facebook.com, permission
// instagram_basic, professional account). This is the only setup Meta offers to apps created
// since late 2026; tokens of the older "Instagram Login" setup (graph.instagram.com) do not work
// here. Setting:
//
//   INSTAGRAM_TOKEN  secret, set in the Cloudflare dashboard (the Worker > Settings > Variables
//                    and Secrets: the runtime ones, not those of the Build section). The access
//                    token made in the Meta app dashboard (Instagram > API setup with Unified
//                    login > Generate access tokens). The posts shown are those of the Instagram
//                    account that token was generated for. Whether it expires is set by the
//                    app's login configuration: choose "Never". Meta has no simple way to renew
//                    it: if it does expire, make a new one and replace this secret.
//
// The token never leaves this code: it is not in the answer and is never logged.
//
// Answers:
//   200 { posts, updatedAt }                 the list. For each post:
//                                              link     its page on instagram.com
//                                              image    a picture of it on Meta's image servers
//                                                       ('' when there is none). These addresses
//                                                       stop working after a while: never keep
//                                                       them, ask again.
//                                              kind     'photo', 'video' or 'album'
//                                              caption  its text on one line, shortened
//   200 { posts: [], error: 'unavailable' }  Instagram could not be reached, or refused the token
//   503 { posts: [], error: 'not-configured' }  INSTAGRAM_TOKEN is missing

// The version is pinned on purpose. Meta retires a version about 2 years after its release.
const API = 'https://graph.facebook.com/v27.0';
const MAX_POSTS = 9;
const CACHE_SECONDS = 600; // an answer is reused this long: a new post shows up within 10 minutes
const RETRY_SECONDS = 60; // after a failure, wait this long before asking Instagram again
const BROWSER_CACHE = 'public, max-age=60'; // how long a visitor's own browser may reuse an answer
const TIMEOUT_MS = 8000;
const CAPTION_MAX = 140;
const POST_LINK = /^https:\/\/(?:www\.)?instagram\.com\/(?:p|reel|tv)\/[A-Za-z0-9_-]+\/?$/;
// Meta's own domains: a picture anywhere else is left out.
const IMAGE_DOMAINS = ['cdninstagram.com', 'fbcdn.net', 'fbsbx.com', 'instagram.com', 'facebook.com'];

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
    // What comes out of Cloudflare's cache has its cache-control rewritten by the domain's
    // "Browser Cache TTL" setting (4 hours by default): send the same body under our own headers.
    return new Response(cached.body, { status: cached.status, headers: headers(BROWSER_CACHE) });
  }

  const token = env.INSTAGRAM_TOKEN;
  if (!token) {
    return json({ posts: [], error: 'not-configured' }, 503, 'no-store');
  }

  let body;
  let seconds = CACHE_SECONDS;
  try {
    body = { posts: await latestPosts(token), updatedAt: new Date().toISOString() };
  } catch (error) {
    console.error('Instagram feed failed:', describe(error));
    body = { posts: [], error: 'unavailable' };
    seconds = RETRY_SECONDS;
  }
  // Kept at the edge for `seconds`; browsers are told their own, shorter time.
  ctx.waitUntil(cache.put(cacheKey, json(body, 200, `public, max-age=${seconds}`)));
  return json(body, 200, BROWSER_CACHE);
}

/** The newest posts, newest first. */
async function latestPosts(token) {
  const auth = `access_token=${encodeURIComponent(token)}`;
  // With this kind of token "me" is not the Instagram account: its number has to be asked for.
  const accounts = await getJson(`${API}/me/assigned_instagram_accounts?fields=id,username&${auth}`);
  const id = Array.isArray(accounts.data) ? accounts.data[0]?.id : null;
  if (typeof id !== 'string' || !/^\d+$/.test(id)) {
    throw new Error('no Instagram account is attached to this token');
  }
  const data = await getJson(
    `${API}/${id}/media?fields=permalink,timestamp,media_type,media_url,thumbnail_url,caption` +
      `&limit=${MAX_POSTS}&${auth}`,
  );
  if (!Array.isArray(data.data)) {
    throw new Error('unexpected answer from Instagram');
  }
  return data.data
    .filter((media) => typeof media?.permalink === 'string' && POST_LINK.test(media.permalink))
    .sort((a, b) => String(b.timestamp ?? '').localeCompare(String(a.timestamp ?? '')))
    .slice(0, MAX_POSTS)
    .map((media) => ({
      link: media.permalink,
      // A video's own address is the film: its still picture is the thumbnail.
      image: picture(media.media_type === 'VIDEO' ? media.thumbnail_url : media.media_url),
      kind: media.media_type === 'VIDEO' ? 'video' : media.media_type === 'CAROUSEL_ALBUM' ? 'album' : 'photo',
      caption: oneLine(media.caption),
    }));
}

/** The address of a picture if it is one the page may show (https, on Meta's servers), else ''. */
function picture(address) {
  if (typeof address !== 'string' || address.length > 2000) {
    return '';
  }
  let url;
  try {
    url = new URL(address);
  } catch {
    return '';
  }
  const host = url.hostname.toLowerCase();
  const known = IMAGE_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  // An album whose first item is a video has the film as its address: no picture then.
  const film = /\.(?:mp4|mov|m4v)$/i.test(url.pathname);
  return url.protocol === 'https:' && known && !film ? url.href : '';
}

/** A caption on one line, without control characters, cut to CAPTION_MAX characters. */
function oneLine(text) {
  if (typeof text !== 'string') {
    return '';
  }
  // Counted in whole characters, so that an emoji is never cut in two.
  const chars = [...text.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim()];
  return chars.length > CAPTION_MAX
    ? `${chars.slice(0, CAPTION_MAX - 1).join('').trimEnd()}…`
    : chars.join('');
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

/** Error text that is safe to log: short, and with any token removed. */
function describe(error) {
  return `${error?.name ?? 'Error'}: ${String(error?.message ?? error)}`
    .replace(/access_token=[^&\s"']+/g, 'access_token=[removed]')
    .slice(0, 300);
}

function headers(cacheControl) {
  return {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': cacheControl,
    'x-content-type-options': 'nosniff',
  };
}

function json(body, status, cacheControl) {
  return new Response(JSON.stringify(body), { status, headers: headers(cacheControl) });
}
