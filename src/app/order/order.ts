import { Component, computed, isDevMode, signal, viewChild } from '@angular/core';
import { INSTAGRAM_HANDLE } from '../instagram.config';
import { OrderThanks } from '../order-thanks/order-thanks';
import {
  EMAIL_MAX,
  EMAIL_PATTERN,
  MAX_PER_ITEM,
  NAME_MAX,
  NOTE_MAX,
  ORDER_LEAD_DAYS,
  ORDER_MAX_DAYS,
  ORDER_URL,
  PRODUCTS,
} from '../order.config';

const MONEY = new Intl.NumberFormat('fr-CA', { style: 'currency', currency: 'CAD' });
const DAY = new Intl.DateTimeFormat('fr-CA', { weekday: 'long', day: 'numeric', month: 'long' });
/** How long to wait for the server before calling the sending a failure. */
const SEND_TIMEOUT_MS = 15_000;

/** Local calendar day as YYYY-MM-DD (the format of a date field), `offset` days from today. */
function isoDay(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "samedi 26 décembre" from YYYY-MM-DD, or '' when it is not a real date. */
function longDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) {
    return '';
  }
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getMonth() === +m[2] - 1 ? DAY.format(d) : '';
}

/**
 * Order form. Sending posts the order to the site's server code (ORDER_URL), which e-mails it to
 * the bakery. If that fails (no connection, or no server as with `ng serve`), the form falls back
 * on the visitor sending the order themselves: it is copied as a text to paste in an Instagram
 * message.
 */
@Component({
  selector: 'app-order',
  imports: [OrderThanks],
  templateUrl: './order.html',
  styleUrl: './order.scss',
})
export class Order {
  protected readonly menu = PRODUCTS.map((p) => ({ ...p, cents: Math.round(p.price * 100) }));
  protected readonly maxPerItem = MAX_PER_ITEM;
  protected readonly nameMax = NAME_MAX;
  protected readonly emailMax = EMAIL_MAX;
  protected readonly noteMax = NOTE_MAX;
  protected readonly handle = INSTAGRAM_HANDLE;
  /** Instagram's link that opens a conversation with the account. It cannot carry a text. */
  protected readonly dmUrl = `https://ig.me/m/${INSTAGRAM_HANDLE}`;
  protected readonly minDate = isoDay(ORDER_LEAD_DAYS);
  protected readonly maxDate = isoDay(ORDER_MAX_DAYS);
  /** The thank-you shown over the whole page once an order is sent. */
  private readonly thanks = viewChild.required(OrderThanks);
  /** TEMPORARY, TO REMOVE with the test button in order.html. True only with `ng serve`. */
  protected readonly testing = isDevMode();

  private readonly quantities = signal<Record<string, number>>({});
  protected readonly name = signal('');
  protected readonly email = signal('');
  protected readonly date = signal('');
  protected readonly note = signal('');
  /** A field people never see. Only robots fill it; the server then drops the order. */
  private readonly website = signal('');
  /** What is wrong with the order, shown once the visitor has tried to send it. */
  protected readonly error = signal('');
  /**
   * 'sending' and 'sent': the order is on its way to, or reached, the server. Once sent, the form
   * is emptied and stays 'sent' (thank-you message shown) until the visitor starts a new order.
   * 'failed': it did not get through, so the Instagram way is offered instead.
   * 'copied': the message is in the clipboard. 'manual': it could not be, so it is shown instead.
   */
  protected readonly status = signal<'editing' | 'sending' | 'sent' | 'failed' | 'copied' | 'manual'>(
    'editing',
  );
  /** Whether to offer sending the order oneself, by Instagram message. */
  protected readonly byHand = computed(() => ['failed', 'copied', 'manual'].includes(this.status()));

  protected readonly lines = computed(() =>
    this.menu
      .map((p) => ({ id: p.id, name: p.name, qty: this.qty(p.id), cents: p.cents * this.qty(p.id) }))
      .filter((line) => line.qty > 0),
  );
  protected readonly totalCents = computed(() => this.lines().reduce((sum, l) => sum + l.cents, 0));

  /** The order, as the message the visitor sends themselves when the site could not send it. */
  protected readonly message = computed(() => {
    const note = this.note().trim();
    return [
      'Allô la gadoche ! J’aimerais commander :',
      ...this.lines().map((l) => `- ${l.qty} × ${l.name} (${this.money(l.cents)})`),
      `Total : ${this.money(this.totalCents())}`,
      `Cueillette souhaitée : ${longDay(this.date())}`,
      `Nom : ${this.name().trim()}`,
      ...(note ? [`Note : ${note}`] : []),
    ].join('\n');
  });

  protected qty(id: string): number {
    return this.quantities()[id] ?? 0;
  }

  protected money(cents: number): string {
    return MONEY.format(cents / 100);
  }

  protected add(id: string, delta: number): void {
    const next = Math.min(MAX_PER_ITEM, Math.max(0, this.qty(id) + delta));
    this.quantities.update((q) => ({ ...q, [id]: next }));
    this.edited();
  }

  protected setName(event: Event): void {
    this.name.set((event.target as HTMLInputElement).value.slice(0, NAME_MAX));
    this.edited();
  }

  protected setEmail(event: Event): void {
    this.email.set((event.target as HTMLInputElement).value.slice(0, EMAIL_MAX));
    this.edited();
  }

  protected setDate(event: Event): void {
    this.date.set((event.target as HTMLInputElement).value);
    this.edited();
  }

  protected setNote(event: Event): void {
    this.note.set((event.target as HTMLTextAreaElement).value.slice(0, NOTE_MAX));
    this.edited();
  }

  protected setWebsite(event: Event): void {
    this.website.set((event.target as HTMLInputElement).value);
  }

  /**
   * Sends the order to the bakery through the site's server.
   * `pretend` is TEMPORARY, TO REMOVE with the test button in order.html: nothing is sent, and
   * after a wait like the server's the order counts as sent.
   */
  protected async send(event: Event, pretend = false): Promise<void> {
    event.preventDefault(); // the form must never reload the page
    // Not twice: a sent order can only be sent again once something in it has changed.
    if (this.status() === 'sending' || this.status() === 'sent' || !this.validate()) {
      return;
    }
    this.status.set('sending');
    this.thanks().prepare(); // her picture loads while the order travels
    const delivered = pretend
      ? await new Promise<boolean>((done) => setTimeout(() => done(true), 800))
      : await this.post();
    if (delivered) {
      // The order is with the bakery: the form starts over, under the thank-you message.
      this.clear();
      this.status.set('sent');
      this.thanks().open();
    } else {
      this.status.set('failed'); // everything stays as typed, to try again or send by hand
    }
  }

  /** Empties the order and the fields. */
  private clear(): void {
    this.quantities.set({});
    this.name.set('');
    this.email.set('');
    this.date.set('');
    this.note.set('');
    this.error.set('');
  }

  /** The other way: put the order in the clipboard, ready to paste in an Instagram message. */
  protected async copy(): Promise<void> {
    if (!this.validate()) {
      return;
    }
    try {
      await navigator.clipboard.writeText(this.message());
      this.status.set('copied');
    } catch {
      // No clipboard access (refused, or page not served over https): show the text to copy by hand.
      this.status.set('manual');
    }
  }

  protected selectAll(event: Event): void {
    (event.target as HTMLTextAreaElement).select();
  }

  /** True when the server answered that it e-mailed the order. Any other outcome is a failure. */
  private async post(): Promise<boolean> {
    try {
      const response = await fetch(ORDER_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: this.lines().map((l) => ({ id: l.id, qty: l.qty })),
          name: this.name().trim(),
          email: this.email().trim(),
          date: this.date(),
          note: this.note().trim(),
          website: this.website(),
        }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      if (!response.ok) {
        return false;
      }
      const answer: unknown = await response.json();
      return typeof answer === 'object' && answer !== null && (answer as { ok?: unknown }).ok === true;
    } catch {
      return false; // offline, too slow, or the answer was not the server's
    }
  }

  /** After any change, what was sent or copied is out of date, and a shown error may be fixed. */
  private edited(): void {
    if (this.status() !== 'sending') {
      this.status.set('editing');
    }
    if (this.error()) {
      this.error.set(this.check());
    }
  }

  private validate(): boolean {
    const problem = this.check();
    this.error.set(problem);
    return !problem;
  }

  /** First thing that keeps the order from being sent, or '' when it is ready. */
  private check(): string {
    if (!this.lines().length) {
      return 'Ajoute au moins un article à ta commande.';
    }
    if (!this.name().trim()) {
      return 'Écris ton nom.';
    }
    const email = this.email().trim();
    if (!email) {
      return 'Écris ton courriel, pour recevoir la confirmation.';
    }
    if (!EMAIL_PATTERN.test(email)) {
      return 'Vérifie ton courriel : il semble incomplet.';
    }
    const day = this.date();
    if (!longDay(day)) {
      return 'Choisis un jour de cueillette.';
    }
    // Recomputed here, in case the page stayed open past midnight.
    const first = isoDay(ORDER_LEAD_DAYS);
    const last = isoDay(ORDER_MAX_DAYS);
    if (day < first) {
      return `La cueillette est possible à partir du ${longDay(first)}.`;
    }
    if (day > last) {
      return `Choisis un jour d’ici le ${longDay(last)}.`;
    }
    return '';
  }
}
