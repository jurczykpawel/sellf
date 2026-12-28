/** Access comes after the payment, unless the seller chooses otherwise. */
import { config, hasAccess, markPaid, order, place, product, signIn, sql } from './kit';
import { readFileSync } from 'node:fs';
import { mail } from '../../helpers/shop-checkout';
import { bankTransferConfigSchema } from '@/lib/orders/bank-transfer-config';
import { getTransferAvailability } from '@/lib/orders/transfer-public';
import { describe, expect, it } from 'vitest';

async function buy() {
  const course = await product(), email = mail('access');
  const user = await signIn(email);
  const placed = await place({ productId: course.id, email });
  expect(placed.status).toBe(200);
  return { user, productId: course.id, id: placed.id };
}
/** The statement the release migration runs on an updating shop. */
const update = () => /^UPDATE public\.bank_transfer_config SET bank_transfer_grant_access_on_placement[^;]*;/m
  .exec(readFileSync('../supabase/migrations/20261222120000_release_2026_12_6.sql', 'utf8'))?.[0] ?? 'SELECT 1;';
const setting = () => sql('SELECT bank_transfer_grant_access_on_placement FROM public.bank_transfer_config;');

describe('access of a transfer order', () => {
  it('a shop that keeps the default gives it after the payment', async () => {
    expect(bankTransferConfigSchema.parse({}).bank_transfer_grant_access_on_placement).toBe(false);
    const made = await buy();
    expect(hasAccess(made.user, made.productId)).toBe(false);
    expect((await getTransferAvailability()).accessOnPlacement).toBe(false);
    await markPaid(made.id);
    expect(hasAccess(made.user, made.productId)).toBe(true);
  });

  it.each([true, false])('the update switches it off in a shop with transfers enabled=%s', enabled => {
    config(`bank_transfer_enabled=${enabled},bank_transfer_grant_access_on_placement=true`);
    sql(update());
    expect(setting()).toBe('f');
  });

  it('an order placed with immediate access before the update keeps it', async () => {
    config('bank_transfer_grant_access_on_placement=true');
    const made = await buy();
    sql(update());
    expect(hasAccess(made.user, made.productId)).toBe(true);
    expect((await order(made.id)).metadata).toMatchObject({ access_on_placement: true });
  });

  it('a seller who switches it on again gives access at once', async () => {
    config('bank_transfer_grant_access_on_placement=true');
    const made = await buy();
    expect(hasAccess(made.user, made.productId)).toBe(true);
    expect((await getTransferAvailability()).accessOnPlacement).toBe(true);
  });
});
