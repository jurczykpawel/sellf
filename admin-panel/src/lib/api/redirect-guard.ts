import { canReadBuyers } from '@/lib/api/api-keys';
import { ApiAuthError } from '@/lib/api/errors';
import { forwardsBuyerDataOutside } from '@/lib/payment/oto-redirect';

const FIELDS = ['success_redirect_url', 'pass_params_to_redirect'] as const;

/**
 * A key without a buyer-data scope may not point a data-forwarding redirect outside the shop.
 * Judged on the row as it will be stored. When the key changes one of the two fields, `changes` gets
 * both judged values, so a write running alongside cannot pair them differently.
 */
export function guardBuyerRedirect(changes: Record<string, unknown>, stored: Record<string, unknown>, scopes: string[]): void {
  if (canReadBuyers(scopes) || !FIELDS.some(field => changes[field] !== undefined && changes[field] !== stored[field])) return;
  const merged = { ...stored, ...changes };
  if (forwardsBuyerDataOutside(merged)) {
    throw new ApiAuthError('FORBIDDEN', 'Sending buyer data to a site outside the shop needs the users:read or payments:read permission');
  }
  for (const field of FIELDS) if (merged[field] !== undefined) changes[field] = merged[field];
}
