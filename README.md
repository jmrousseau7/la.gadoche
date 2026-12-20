# la gadoche

Showcase website for the [@la.gadoche](https://www.instagram.com/la.gadoche/) Instagram account. Built with Angular 22.

## Run it

```bash
npm install
npm start        # dev server at http://localhost:4200
npm run build    # production build in dist/la-gadoche/browser
```

## Show Instagram posts

On the deployed site the gallery fills itself: the site's server code (`worker/instagram.js`) asks
Instagram for the account's latest posts, and the page draws each one as a photo print linking to
the post. It needs the `INSTAGRAM_TOKEN` secret, described at the top of that file. A new post
shows up within about 10 minutes.

Until those posts arrive, or when they cannot be fetched (as with `npm start`, where the server
code does not run), the gallery shows hand-picked posts instead. To pick some, open
`src/app/instagram.config.ts` and paste post or reel links into `FEATURED_POSTS`:

```ts
export const FEATURED_POSTS: string[] = [
  'https://www.instagram.com/p/XXXXXXXXXXX/',
  'https://www.instagram.com/reel/XXXXXXXXXXX/',
];
```

Each hand-picked post is shown with Instagram's official embed, so no API key or login is needed.
While the list is empty, the gallery shows placeholder tiles that link to the profile.

## Theme

Colors and fonts come from the logo and live in `src/styles.scss`:

| Token          | Value     | Used for                 |
| -------------- | --------- | ------------------------ |
| `--pink`       | `#fdc1e3` | page background          |
| `--terracotta` | `#d05d27` | headings, buttons, links |
| `--olive`      | `#948b60` | accents, leaf dividers   |
| `--cream`      | `#fff6fb` | cards                    |

The logo on the site is `public/logo.svg`, a vector redraw of the original `public/logo.png` (kept as
the source artwork, no longer loaded by the pages). The favicon is `public/favicon.svg` (the G alone,
larger), with `public/favicon.png` for browsers that only take bitmap icons.

Headings use **Shrikhand** (closest free match to the swirly logo lettering), body text uses **Nunito**.
Both are bundled through `@fontsource`, so there are no calls to Google Fonts.

The three font files the first screen needs are preloaded in `src/index.html`, so the text does not
show in a fallback font first. Those links name the files as the build writes them: this relies on
`"outputHashing": "bundles"` in `angular.json` (font files keep their plain names) and on the file
names of the `@fontsource` packages. Check the links after changing either.
