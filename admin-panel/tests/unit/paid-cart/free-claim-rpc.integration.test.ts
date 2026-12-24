/** The claim function itself (the server runs it for the account) gives no seat of an event and skips no required field. */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { mail } from '../../helpers/shop-checkout';
import { claimAs } from '../../helpers/free-claim';
import { account, days, item } from './shop';

async function buyer() {
  const email = mail('claim'), id = await account(email), password = crypto.randomUUID();
  const { createAdminClient } = await import('@/lib/supabase/admin');
  await createAdminClient().auth.admin.updateUserById(id, { password });
  const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  expect((await client.auth.signInWithPassword({ email, password })).error).toBeNull();
  return { email, claim: async (slug: string) => (await claimAs(client, { product_slug_param: slug })).data };
}

describe('claim in the database', () => {
  it('refuses an event whose price is in its tiers (DB-02)', async () => {
    const event = await item({ price: 0, event_mode: true }), b = await buyer();
    expect(await b.claim(event.slug)).toBeFalsy();
    expect(days(b.email, event.id)).toBeUndefined();
  });

  it('refuses a product with a required field nobody filled in (DB-03)', async () => {
    const guide = await item({ price: 0, custom_checkout_fields: [{ id: 'domain', type: 'text', label: 'Domain', required: true, max_length: 100 }] }), b = await buyer();
    expect(await b.claim(guide.slug)).toBeFalsy();
    expect(days(b.email, guide.id)).toBeUndefined();
  });

  it('grants a plain free product', async () => {
    const free = await item({ price: 0 }), b = await buyer();
    expect(await b.claim(free.slug)).toBe(true);
  });
});
