/** Compare the displayed or saved terms with the confirmed buyer's current offer. */
import { z } from 'zod';
import { getAccessRenewalOffer } from '@/lib/access/renewal';
import type { AccessRenewalDecision } from '@/lib/access/renewal';

export type RenewalOffer = Exclude<AccessRenewalDecision, { reason: string }>;
export interface RenewalRefusal {
  ok: false;
  status: number;
  error: string;
  code: 'renewal_changed' | 'renewal_unavailable' | 'renewal_pending';
  reason?: string;
  offer?: RenewalOffer;
}

export const savedRenewal = z.object({ access_id: z.uuid(), access_version: z.int().positive() });

export const renewalRequest = z.object({
  renewal: z.strictObject({
    shown_unit_price: z.number().positive().max(99999999), shown_days: z.int().min(1).max(3650),
    currency: z.string().regex(/^[A-Za-z]{3}$/).toUpperCase(), access_version: z.int().positive(),
  }),
  quantity: z.literal(1).optional(), couponCode: z.never().optional(), bumpProductId: z.never().optional(),
  bumpProductIds: z.never().optional(), customAmount: z.never().optional(), repurchase: z.never().optional(), sessionId: z.never().optional(),
});

export function renewalRef(offer: Pick<RenewalOffer, 'access_id' | 'access_version'>): string {
  return offer.access_id + ':' + offer.access_version;
}

export async function checkRenewal(productId: string, shown: z.infer<typeof renewalRequest>['renewal'], ref?: string): Promise<
  { ok: true; offer: RenewalOffer } | RenewalRefusal
> {
  const offer = await getAccessRenewalOffer(productId);
  if ('reason' in offer) return { ok: false, status: offer.reason === 'unauthenticated' ? 401 : 403,
    code: 'renewal_unavailable', error: 'Renewal unavailable', reason: offer.reason };
  if (offer.unit_price !== shown.shown_unit_price || offer.currency !== shown.currency ||
    offer.duration_days !== shown.shown_days || offer.access_version !== shown.access_version ||
    (ref && renewalRef(offer) !== ref)) {
    return { ok: false, status: 409, code: 'renewal_changed', error: 'Renewal offer changed', offer };
  }
  return { ok: true, offer };
}
