import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';

/**
 * Temporary switch: false = no table and no Hans, she hands the loaf off at the right edge of the
 * screen. Set it back to true to restore the table scene.
 */
const TABLE_SCENE = false;

/**
 * Walking speeds in mascot-heights per second, so they match her stride at any size. One walk cycle
 * covers 0.64 of her height: when a speed changes, set its cycle in the stylesheet to 0.64 / speed.
 */
const SPEED = 1; // empty-handed (0.64s cycle)
const SPEED_CARRYING = 0.5; // careful with a loaf (1.28s cycle)

/** Timing of the bread run, in ms. */
const BAKING = 1000; // waiting in front of the closed oven
const DOOR_OPEN = 900; // door open with the loaf showing, before she takes it
const GRAB = 600; // loaf in her mitts, before she sets off
const PUT_DOWN = 450; // standing at the table (or the edge), before she lets go of the loaf
const ADMIRE = 700; // looking at the loaf on the table, before she heads back
const RECHECK = 2000; // how often she checks whether she is allowed to move again

/** Timing of Hans, the hand that steals the loaf behind her back, in ms. */
const HANS_DELAY = 900; // after she turns away from the table
const HANS_MOVE = 350; // sliding in, and sliding back out with the loaf (0.35s in the stylesheet)
const HANS_HOLD = 200; // hand resting on the loaf before pulling it away

/** How far over the table's left edge she steps to put the loaf down, in mascot-heights. */
const TABLE_OVERLAP = 0.1;

/**
 * Little baker at the bottom of the screen. She takes a loaf from her oven on the left and sets it
 * on the table on the right. While she fetches the next one, a big hand reaches in from the right
 * edge and takes the loaf. Purely decorative.
 *
 * While TABLE_SCENE is off, she carries the loaf to the right edge instead and it leaves the screen.
 */
@Component({
  selector: 'app-mascot',
  templateUrl: './mascot.html',
  styleUrl: './mascot.scss',
  host: { 'aria-hidden': 'true' },
})
export class Mascot {
  private readonly walker = viewChild.required<ElementRef<HTMLElement>>('walker');
  private readonly table = viewChild<ElementRef<HTMLElement>>('table'); // absent while TABLE_SCENE is off
  protected readonly tableScene = TABLE_SCENE;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private destroyed = false;
  /** Settles once Hans has finished with the previous loaf. */
  private hans: Promise<void> = Promise.resolve();

  /** Position along her track: 0 = at the oven, 1 = right edge of the screen. */
  protected readonly x = signal(0.4);
  protected readonly walking = signal(false);
  /** The artwork faces left, so it is mirrored when she heads right. */
  protected readonly facingRight = signal(false);
  /** Duration of the current walk, in ms. */
  protected readonly walkMs = signal(0);
  protected readonly carrying = signal(false);
  /** On her way back to the oven, empty-handed, she waves (her own set of walk frames). */
  protected readonly waving = computed(
    () => this.walking() && !this.facingRight() && !this.carrying(),
  );
  protected readonly ovenOpen = signal(false);
  protected readonly loafOnTable = signal(false);
  /** The loaf is leaving with Hans. */
  protected readonly loafTaken = signal(false);
  protected readonly hansReaching = signal(false);

  constructor() {
    afterNextRender(() => void this.run());
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      // Pending waits never resolve, which ends both her loop and Hans.
      this.timers.forEach((id) => clearTimeout(id));
    });
  }

  /** The bread run, over and over. */
  private async run(): Promise<void> {
    while (!this.destroyed) {
      // Stand still while the tab is hidden or the visitor asked their system for less motion.
      if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        await this.wait(RECHECK);
        continue;
      }

      await this.walkTo(0); // to the oven, empty-handed
      await this.wait(BAKING);
      this.ovenOpen.set(true);
      await this.wait(DOOR_OPEN);
      this.carrying.set(true); // the loaf goes from the oven to her mitts as the door shuts
      this.ovenOpen.set(false);
      await this.wait(GRAB);

      if (TABLE_SCENE) {
        await this.walkTo(this.atTable());
        await this.hans; // on a very narrow screen she can be back before Hans is done
        await this.wait(PUT_DOWN);
        this.carrying.set(false); // the loaf goes from her mitts to the table
        this.loafOnTable.set(true);
        await this.wait(ADMIRE);

        this.hans = this.hansTakesLoaf(); // not awaited: it happens while she fetches the next loaf
      } else {
        await this.walkTo(1); // to the right edge of the screen
        await this.wait(PUT_DOWN);
        this.carrying.set(false); // the loaf goes from her mitts...
        this.loafTaken.set(true); // ...out past the edge
        await this.wait(HANS_MOVE);
        this.loafTaken.set(false);
      }
    }
  }

  /** Hans reaches in from the right edge, covers the loaf and pulls it away. */
  private async hansTakesLoaf(): Promise<void> {
    await this.wait(HANS_DELAY);
    this.hansReaching.set(true);
    await this.wait(HANS_MOVE + HANS_HOLD);
    this.hansReaching.set(false);
    this.loafOnTable.set(false);
    this.loafTaken.set(true); // the loaf slides out together with the hand
    await this.wait(HANS_MOVE);
    this.loafTaken.set(false);
  }

  private async walkTo(to: number): Promise<void> {
    const from = this.x();
    const { span, height } = this.measure();
    const speed = this.carrying() ? SPEED_CARRYING : SPEED;
    const ms = height > 0 ? ((Math.abs(to - from) * span) / (speed * height)) * 1000 : 0;

    this.facingRight.set(to > from);
    this.walkMs.set(ms);
    this.walking.set(true);
    this.x.set(to);
    await this.wait(ms);
    this.walking.set(false);
    this.walkMs.set(0); // so a window resize repositions her at once instead of gliding
  }

  /** Track position where she stands to set the loaf on the table. */
  private atTable(): number {
    const { span, width, height } = this.measure();
    const track = this.walker().nativeElement.parentElement;
    const table = this.table()?.nativeElement;
    if (!track || !table || span <= 0) {
      return 1;
    }
    const herRightSide = table.offsetLeft + TABLE_OVERLAP * height;
    return Math.min(1, Math.max(0, (herRightSide - width - track.offsetLeft) / span));
  }

  /** Her size, and how far she can travel between the oven and the right edge, in px. */
  private measure(): { width: number; height: number; span: number } {
    const el = this.walker().nativeElement;
    const width = el.clientWidth;
    const span = Math.max(0, (el.parentElement?.clientWidth ?? 0) - width);
    return { width, height: el.clientHeight, span };
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const id = setTimeout(() => {
        this.timers.delete(id);
        resolve();
      }, ms);
      this.timers.add(id);
    });
  }
}
