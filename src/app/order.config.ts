export interface Product {
  /** Short unique key, never shown. */
  id: string;
  name: string;
  /** Optional line under the name (ingredients, size...). Leave '' for none. */
  description: string;
  /** Price of one, in dollars. */
  price: number;
}

/**
 * What can be ordered, in the order shown on the page.
 *
 * SAMPLE PRICES: replace them with the real ones before the site goes live.
 */
export const PRODUCTS: Product[] = [
  { id: 'levain', name: 'Pain au levain', description: '', price: 9 },
  { id: 'focaccia', name: 'Focaccia', description: '', price: 8 },
  { id: 'brioche', name: 'Brioche moelleuse', description: '', price: 12 },
  { id: 'biscuits-miso', name: 'Biscuits miso et chocolat blanc', description: '', price: 3 },
  { id: 'biscuits-chocolat', name: 'Biscuits aux pépites de chocolat', description: '', price: 3 },
];

/** Most of one item in a single order. */
export const MAX_PER_ITEM = 6;

/** Earliest pickup that can be asked for, in days from today. */
export const ORDER_LEAD_DAYS = 2;

/** Latest pickup that can be asked for, in days from today. */
export const ORDER_MAX_DAYS = 30;

/** Longest first name, e-mail address and note the form accepts. */
export const NAME_MAX = 60;
export const EMAIL_MAX = 254;
export const NOTE_MAX = 300;

/** What an e-mail address must look like: something@domain.tld, no spaces or list separators. */
export const EMAIL_PATTERN = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:".]{2,}$/;

/**
 * Where the form sends an order: the site's own server code (worker/index.js), which e-mails it
 * to the bakery. The path is relative to the page, so it follows <base href>.
 *
 * This file is also read by that server code: keep it free of Angular imports.
 */
export const ORDER_URL = 'api/order';
