/** Instagram account shown on the site. */
export const INSTAGRAM_HANDLE = 'la.gadoche';
export const INSTAGRAM_PROFILE_URL = `https://www.instagram.com/${INSTAGRAM_HANDLE}/`;

/**
 * Where the gallery gets the account's latest posts: the site's own server function
 * (functions/api/instagram.js, run by Cloudflare Pages). It answers with a list of post links.
 * The path is relative to the page, so it follows <base href>.
 */
export const LATEST_POSTS_URL = 'api/instagram';

/**
 * Hand-picked posts, newest first. Shown until the latest posts arrive, and kept if they never do
 * (for example with `ng serve`, where the server function does not run).
 *
 * Paste the full link of a post or reel, e.g.
 *   'https://www.instagram.com/p/ABC123xyz/'
 *   'https://www.instagram.com/reel/ABC123xyz/'
 *
 * Each one is rendered with Instagram's official embed.
 * While this list is empty and no latest posts came in, the gallery shows placeholder tiles
 * linking to the profile.
 */
export const FEATURED_POSTS: string[] = [];
