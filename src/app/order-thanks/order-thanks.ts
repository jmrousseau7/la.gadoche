import { Component, ElementRef, signal, viewChild } from '@angular/core';

/** The baker holding up the order slip (drawn for this thank-you). */
const PICTURE = 'mascot-thanks.webp';

/**
 * The thank-you shown over the whole page once an order is sent: the baker in big, in the middle
 * of the screen, and what she says in a bubble above her.
 */
@Component({
  selector: 'app-order-thanks',
  templateUrl: './order-thanks.html',
  styleUrl: './order-thanks.scss',
})
export class OrderThanks {
  private readonly bravo = viewChild.required<ElementRef<HTMLDialogElement>>('bravo');
  /** Her picture's address, once it is wanted: visitors who do not order never download it. */
  protected readonly picture = signal<string | null>(null);

  /** Call when an order starts being sent: her picture is then there when the thank-you opens. */
  prepare(): void {
    this.picture.set(PICTURE);
  }

  /**
   * Shows it. Where it cannot open (a browser from before 2022, without `showModal`), the same
   * message under the order form is what the visitor sees.
   */
  open(): void {
    this.prepare();
    const dialog = this.bravo().nativeElement;
    if (typeof dialog.showModal === 'function' && !dialog.open) {
      dialog.showModal();
    }
  }
}
