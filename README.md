# la gadoche

Showcase website for the [@la.gadoche](https://www.instagram.com/la.gadoche/) Instagram account. Built with Angular 22.

## Run it

```bash
npm install
npm start        # dev server at http://localhost:4200
npm run build    # production build in dist/la-gadoche/browser
```

## Show Instagram posts

Open `src/app/instagram.config.ts` and paste post or reel links into `FEATURED_POSTS`:

```ts
export const FEATURED_POSTS: string[] = [
  'https://www.instagram.com/p/XXXXXXXXXXX/',
  'https://www.instagram.com/reel/XXXXXXXXXXX/',
];
```

Each post is shown with Instagram's official embed, so no API key or login is needed.
While the list is empty, the gallery shows placeholder tiles that link to the profile.

## Theme

Colors and fonts come from the logo and live in `src/styles.scss`:

| Token          | Value     | Used for                 |
| -------------- | --------- | ------------------------ |
| `--pink`       | `#fdc1e3` | page background          |
| `--terracotta` | `#d05d27` | headings, buttons, links |
| `--olive`      | `#948b60` | accents, leaf dividers   |
| `--cream`      | `#fff6fb` | cards                    |

Headings use **Shrikhand** (closest free match to the swirly logo lettering), body text uses **Nunito**.
Both are bundled through `@fontsource`, so there are no calls to Google Fonts.
