import { Component, inject, signal } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { FEATURED_POSTS, INSTAGRAM_PROFILE_URL, LATEST_POSTS_URL } from '../instagram.config';

interface EmbeddedPost {
  link: string;
  embedUrl: SafeResourceUrl;
}

// Only accept real instagram.com post/reel links, so nothing else can be framed.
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
  /** Starts with the hand-picked posts, replaced by the account's latest posts once they arrive. */
  protected readonly posts = signal<EmbeddedPost[]>(this.embed(FEATURED_POSTS));

  constructor() {
    void this.loadLatest();
  }

  /**
   * Asks the site's own server function for the latest posts. On any failure (function not
   * deployed, as with `ng serve`; no network; Instagram down) the gallery keeps what it shows.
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
      const links = (data as { posts?: unknown } | null)?.posts;
      if (!Array.isArray(links)) {
        return;
      }
      const posts = this.embed(links.filter((link): link is string => typeof link === 'string'));
      if (posts.length) {
        this.posts.set(posts);
      }
    } catch {
      // Not JSON, timed out or unreachable: nothing to do.
    }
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
