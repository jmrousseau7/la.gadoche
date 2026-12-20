/**
 * Server side of the site (Cloudflare Worker).
 *
 * The site itself is static: Cloudflare serves its files without running this code. This code
 * only runs for addresses that are not a file, and it answers two of them:
 *
 *   POST /api/order      the order form. Checks the order again, then e-mails it to the bakery.
 *   GET  /api/instagram  the gallery's latest Instagram posts (see instagram.js, with its own
 *                        settings).
 *
 * Settings:
 *   EMAIL      the "send_email" binding declared in wrangler.jsonc. The sender's domain (see
 *              ORDER_FROM) must be onboarded in Cloudflare: Email Service > Email Sending.
 *   ORDER_TO   secret: the mailbox that receives the orders. Set it in the Cloudflare dashboard
 *              (the Worker > Settings > Variables and Secrets), never in this repository.
 *              It must be a verified destination address (Email Service > Email Routing >
 *              Destination Addresses): on the free plan a Worker can only write to those.
 *
 * To try it on your machine: "npm run build", then "npx wrangler dev", with ORDER_TO=... in a
 * .dev.vars file. E-mails are then printed in the terminal instead of being sent.
 *
 * Nothing about the customer is stored or written to the logs.
 */
import {
  EMAIL_MAX,
  EMAIL_PATTERN,
  MAX_PER_ITEM,
  NAME_MAX,
  NOTE_MAX,
  ORDER_LEAD_DAYS,
  ORDER_MAX_DAYS,
  PRODUCTS,
} from '../src/app/order.config.ts';
import { instagramFeed } from './instagram.js';

/** Shown as the sender of the order e-mails. */
const ORDER_FROM = { email: 'commandes@gadoche.com', name: 'la gadoche (site)' };

/** A real order is a few hundred bytes. */
const MAX_BODY_BYTES = 4096;
const DAY_MS = 86_400_000;
const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTHS = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/order') {
      return takeOrder(request, env, url);
    }
    if (url.pathname === '/api/instagram') {
      return instagramFeed(request, env, ctx);
    }
    return new Response(null, { status: 404 });
  },
};

async function takeOrder(request, env, url) {
  if (request.method !== 'POST') {
    return json({ ok: false, error: 'method' }, 405, { Allow: 'POST' });
  }
  // Only the site's own pages may send an order: a form on another site is turned away.
  if (request.headers.get('Origin') !== url.origin) {
    return json({ ok: false, error: 'forbidden' }, 403);
  }
  if (!(request.headers.get('Content-Type') ?? '').toLowerCase().startsWith('application/json')) {
    return json({ ok: false, error: 'type' }, 415);
  }
  const text = await readText(request, MAX_BODY_BYTES);
  if (text === null) {
    return json({ ok: false, error: 'too-large' }, 413);
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return json({ ok: false, error: 'invalid' }, 400);
  }
  if (typeof data !== 'object' || data === null) {
    return json({ ok: false, error: 'invalid' }, 400);
  }
  // The form has a field that people never see. Only a robot fills it: say yes, send nothing.
  if (typeof data.website === 'string' && data.website.trim()) {
    return json({ ok: true });
  }
  const order = readOrder(data);
  if (!order) {
    return json({ ok: false, error: 'invalid' }, 400);
  }
  if (!env.EMAIL || !env.ORDER_TO) {
    const missing = [!env.EMAIL && 'the EMAIL binding', !env.ORDER_TO && 'the ORDER_TO secret'];
    console.error(`Order not sent: missing ${missing.filter(Boolean).join(' and ')}.`);
    return json({ ok: false, error: 'not-configured' }, 503);
  }
  try {
    await env.EMAIL.send({
      to: env.ORDER_TO,
      from: ORDER_FROM,
      replyTo: order.email, // so that "Reply" writes to the customer
      subject: `Commande de ${order.name} pour ${order.day}`,
      text: orderText(order),
    });
  } catch (error) {
    // Cloudflare's reason only (for example E_RECIPIENT_NOT_ALLOWED), never the order itself.
    console.error('Order e-mail failed:', error?.code ?? error?.name ?? 'unknown error');
    return json({ ok: false, error: 'send-failed' }, 502);
  }
  return json({ ok: true });
}

/**
 * The order as the form sent it, checked from scratch: this address is public, so nothing in it
 * can be trusted. Names and prices come from the menu, never from the request.
 * Returns null when anything is off.
 */
function readOrder(data) {
  if (!Array.isArray(data.items) || !data.items.length || data.items.length > PRODUCTS.length) {
    return null;
  }
  const seen = new Set();
  const lines = [];
  for (const item of data.items) {
    const product = PRODUCTS.find((p) => p.id === item?.id);
    const qty = item?.qty;
    if (!product || seen.has(product.id) || !Number.isInteger(qty) || qty < 1 || qty > MAX_PER_ITEM) {
      return null;
    }
    seen.add(product.id);
    lines.push({ name: product.name, qty, cents: Math.round(product.price * 100) * qty });
  }

  const name = oneLine(data.name);
  const email = oneLine(data.email);
  const note = typeof data.note === 'string' ? tidy(data.note, true) : '';
  if (!name || name.length > NAME_MAX || note.length > NOTE_MAX) {
    return null;
  }
  if (!email || email.length > EMAIL_MAX || !EMAIL_PATTERN.test(email)) {
    return null;
  }

  // The form applies the exact dates in the visitor's own time zone. Here, one day of slack on
  // each side covers the time difference; anything further off is refused.
  const dayNumber = dayOf(data.date);
  const today = Math.floor(Date.now() / DAY_MS);
  if (!(dayNumber >= today + ORDER_LEAD_DAYS - 1 && dayNumber <= today + ORDER_MAX_DAYS + 1)) {
    return null;
  }

  return {
    lines,
    totalCents: lines.reduce((sum, line) => sum + line.cents, 0),
    name,
    email,
    note,
    day: longDay(dayNumber),
  };
}

function orderText(order) {
  return [
    'Nouvelle commande reçue par le site.',
    '',
    ...order.lines.map((line) => `- ${line.qty} × ${line.name} (${money(line.cents)})`),
    `Total : ${money(order.totalCents)}`,
    '',
    `Cueillette souhaitée : ${order.day}`,
    `Nom : ${order.name}`,
    `Courriel : ${order.email}`,
    ...(order.note ? ['Note :', order.note] : []),
    '',
    'Pour confirmer, réponds à ce courriel : ta réponse ira à la personne qui a commandé.',
  ].join('\n');
}

/** Reads the request as text, or null if it is larger than `maxBytes` or not valid UTF-8. */
async function readText(request, maxBytes) {
  if (Number(request.headers.get('Content-Length') ?? 0) > maxBytes) {
    return null;
  }
  if (!request.body) {
    return '';
  }
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** A single-line text field: '' unless it is a string; no control characters, no line breaks. */
function oneLine(value) {
  return typeof value === 'string' ? tidy(value, false) : '';
}

/** Trims, and removes control characters (keeping line breaks when `multiline`). */
function tidy(value, multiline) {
  const text = value.replace(/\r\n?/g, '\n');
  return (
    multiline
      ? text.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n')
      : text.replace(/[\u0000-\u001f\u007f]+/g, ' ')
  ).trim();
}

/** Days since 1970 for a real YYYY-MM-DD calendar day, otherwise NaN. */
function dayOf(iso) {
  const m = typeof iso === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso) : null;
  if (!m) {
    return NaN;
  }
  const time = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const d = new Date(time);
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? time / DAY_MS : NaN;
}

/** "samedi 26 décembre 2026". Written out here: it must not depend on the server's languages. */
function longDay(dayNumber) {
  const d = new Date(dayNumber * DAY_MS);
  const date = d.getUTCDate();
  return `${WEEKDAYS[d.getUTCDay()]} ${date === 1 ? '1er' : date} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** 1850 -> "18,50 $" */
function money(cents) {
  return `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')} $`;
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}
