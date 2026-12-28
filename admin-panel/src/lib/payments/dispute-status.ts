/** Stripe dispute statuses with a label; any other status is shown as Stripe names it. */
const DISPUTE_STATUSES: ReadonlySet<string> = new Set(['warning_needs_response', 'warning_under_review', 'warning_closed',
  'needs_response', 'under_review', 'won', 'lost', 'prevented', 'appeal_needs_response', 'appeal_under_review']);

export function disputeStatusLabel(status: string, t: (key: string) => string): string {
  return DISPUTE_STATUSES.has(status) ? t(`disputeStatuses.${status}`) : status;
}
