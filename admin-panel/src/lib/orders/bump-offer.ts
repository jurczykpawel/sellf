/**
 * Countdown of an order bump's special price. The server signs the deadline when it first shows the
 * add-on and keeps it in one cookie per add-on; only that signature, not yet expired, gives the special
 * price afterwards. A buyer who clears browser data gets a new countdown (there is no login to tie it to).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const BUMP_OFFER_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
export const bumpOfferCookie = (bumpId: string): string => `sf_bump_offer_${bumpId}`;

interface BumpOffer { bump_price: number; original_price: number; urgency_duration_minutes: number | null }

/** A countdown exists only for a price below the regular one. */
export const isTimedOffer = (offer: BumpOffer): boolean =>
  (offer.urgency_duration_minutes ?? 0) > 0 && offer.bump_price < offer.original_price;

function mac(bumpId: string, deadline: number): string {
  const secret = process.env.CHECKOUT_BINDING_SECRET;
  if (!secret) throw new Error('CHECKOUT_BINDING_SECRET env var is not set');
  return createHmac('sha256', secret).update(`bump-offer|${bumpId}|${deadline}`).digest('base64url');
}

export const signBumpOffer = (bumpId: string, deadline: number): string => `${deadline}.${mac(bumpId, deadline)}`;

/** The signed deadline (epoch ms), or null for a missing or altered value. */
export function readBumpOffer(bumpId: string, value: string | undefined): number | null {
  const [deadlineText, signature] = value?.split('.') ?? [];
  const deadline = Number(deadlineText);
  if (!signature || !Number.isSafeInteger(deadline)) return null;
  const expected = Buffer.from(mac(bumpId, deadline));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected) ? deadline : null;
}

/** What the buyer pays for the add-on now; `offerEnded` when the special price is refused. */
export function chargedBumpPrice(offer: BumpOffer, value: string | undefined, bumpId: string) {
  const ended = isTimedOffer(offer) && !((readBumpOffer(bumpId, value) ?? 0) > Date.now());
  return { price: ended ? offer.original_price : offer.bump_price, offerEnded: ended };
}
