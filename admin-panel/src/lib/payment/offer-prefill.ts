/**
 * Buyer data for the offer checkout after a purchase. It never goes in the offer address, where tag
 * managers and pixels read it: the page after payment seals it into a short-lived ticket, and the route
 * `/api/oto/continue` turns the ticket into an HttpOnly cookie per offer product (a server page cannot
 * set cookies). The offer checkout reads the cookie on the server.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export interface OfferPrefill {
  email?: string;
  name?: string;
  /** Path back to the purchase, for the decline button. */
  back?: string;
}

export interface OfferTicket {
  /** Offer checkout path with its query. */
  to: string;
  offers: Array<{ slug: string; maxAge: number }>;
  buyer: OfferPrefill;
}

const TICKET_TTL_MS = 60_000;

export const offerCookieName = (slug: string): string => `sf_offer_${slug}`;

function ticketKey(): Buffer | null {
  const secret = process.env.CHECKOUT_BINDING_SECRET;
  return secret ? createHash('sha256').update(`offer-prefill:${secret}`).digest() : null;
}

/** Null without the shop's checkout secret: the offer then opens with no filled fields. */
export function sealOfferTicket(ticket: OfferTicket): string | null {
  const key = ticketKey();
  if (!key) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify({ ...ticket, until: Date.now() + TICKET_TTL_MS })), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function openOfferTicket(sealed: string): OfferTicket | null {
  const key = ticketKey();
  if (!key) return null;
  try {
    const raw = Buffer.from(sealed, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(raw.subarray(12, 28));
    const ticket = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString()) as OfferTicket & { until: number };
    return ticket.until > Date.now() ? ticket : null;
  } catch {
    return null;
  }
}

export const offerCookieValue = (buyer: OfferPrefill): string => Buffer.from(JSON.stringify(buyer)).toString('base64url');

export function readOfferPrefill(value: string | undefined): OfferPrefill {
  if (!value) return {};
  try {
    const { email, name, back } = JSON.parse(Buffer.from(value, 'base64url').toString()) as Record<string, unknown>;
    return {
      ...(typeof email === 'string' ? { email } : {}),
      ...(typeof name === 'string' ? { name } : {}),
      ...(typeof back === 'string' ? { back } : {}),
    };
  } catch {
    return {};
  }
}
