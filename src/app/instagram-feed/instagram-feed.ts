import { Component, inject, signal } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { FEATURED_POSTS, INSTAGRAM_PROFILE_URL, LATEST_POSTS_URL } from '../instagram.config';

/** One of the account's latest posts, drawn by the site itself as a photo print. */
interface LatestPost {
  link: string;
  /** Address of its picture, or '' when there is none to show. */
  image: string;
  kind: 'photo' | 'video' | 'album';
  caption: string;
}

/** A hand-picked post, shown with Instagram's own embed. */
interface EmbeddedPost {
  link: string;
  embedUrl: SafeResourceUrl;
}

// Only accept real instagram.com post/reel links, so nothing else can be linked or framed.
const POST_LINK = /^https:\/\/(?:www\.)?instagram\.com\/(p|reel|tv)\/([A-Za-z0-9_-]+)\/?/;

/** How long to wait for the list of latest posts before keeping what is already shown, in ms. */
const LATEST_TIMEOUT = 8000;

@Component({
  selector: 'app-instagram-feed',
  templateUrl: './instagram-feed.html',
  styleUrl: './instagram-feed.scss',
})
export class InstagramFeed {
  private readonly sanitizer = inject(DomSanitizer);

  protected readonly profileUrl = INSTAGRAM_PROFILE_URL;
  protected readonly placeholders = Array.from({ length: 6 }, (_, i) => i);
  /** The hand-picked posts: shown until the account's latest posts arrive, and if they never do. */
  protected readonly featured = this.embed(FEATURED_POSTS);
  /** The account's latest posts, once they have arrived. */
  protected readonly latest = signal<LatestPost[]>([]);
  /** Links of the posts whose picture did not load: they show the logo instead. */
  protected readonly withoutPicture = signal<ReadonlySet<string>>(new Set());

  constructor() {
    void this.loadLatest();
  }

  protected pictureFailed(link: string): void {
    this.withoutPicture.update((links) => new Set(links).add(link));
  }

  /**
   * Asks the site's own server code for the latest posts. On any failure (no server code, as with
   * `ng serve`; no network; Instagram down) the gallery keeps what it shows.
   */
  private async loadLatest(): Promise<void> {
    try {
      const res = await fetch(LATEST_POSTS_URL, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(LATEST_TIMEOUT),
      });
      if (!res.ok) {
        return;
      }
      const data: unknown = await res.json();
      const list = (data as { posts?: unknown } | null)?.posts;
      if (!Array.isArray(list)) {
        return;
      }
      const posts = list.flatMap((item) => this.read(item) ?? []);
      if (posts.length) {
        this.latest.set(posts);
      }
    } catch {
      // Not JSON, timed out or unreachable: nothing to do.
    }
  }

  /** One entry of the server's answer, checked again here; null when it is not a usable post. */
  private read(item: unknown): LatestPost | null {
    // A bare link is what the server code answered before it sent pictures: still a post.
    const post = (typeof item === 'string' ? { link: item } : item) as Partial<LatestPost> | null;
    if (typeof post?.link !== 'string' || !POST_LINK.test(post.link)) {
      return null;
    }
    return {
      link: post.link,
      image: typeof post.image === 'string' && post.image.startsWith('https://') ? post.image : '',
      kind: post.kind === 'video' || post.kind === 'album' ? post.kind : 'photo',
      caption: typeof post.caption === 'string' ? post.caption : '',
    };
  }

  private embed(links: string[]): EmbeddedPost[] {
    return links.flatMap((link) => {
      const match = POST_LINK.exec(link.trim());
      if (!match) {
        console.warn(`Ignoring invalid Instagram link: ${link}`);
        return [];
      }
      const [, kind, code] = match;
      const embedUrl = `https://www.instagram.com/${kind}/${code}/embed/`;
      return [{ link, embedUrl: this.sanitizer.bypassSecurityTrustResourceUrl(embedUrl) }];
    });
  }
}
