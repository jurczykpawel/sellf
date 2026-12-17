/**
 * The two outcomes that leave the money with the seller: a dispute won, and a bank inquiry closed without becoming
 * a chargeback (Stripe `warning_closed`). An inquiry is the same Stripe object with `warning_*` statuses.
 * @see https://docs.stripe.com/disputes/how-disputes-work
 */
export const SELLER_OUTCOMES = ['won', 'warning_closed'] as const;
export type SellerOutcome = (typeof SELLER_OUTCOMES)[number];
/** The status a dispute that ends with this outcome is opened with. */
export const openingStatus = (outcome: string): 'needs_response' | 'warning_needs_response' => outcome === 'warning_closed' ? 'warning_needs_response' : 'needs_response';

/** A recorded dispute event with another status. */
export function withDisputeStatus<T extends { data: { object: { status: string } } }>(event: T, status: string): T {
  return { ...event, data: { ...event.data, object: { ...event.data.object, status } } };
}
