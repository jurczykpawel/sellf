/**
 * Buyer details of an order placed without an account wait for the account owner: they reach the profile only
 * after the signed-in owner confirms them.
 * @see supabase/migrations/20261222120000_release_2026_12_6.sql
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => session.client }));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true }));

import { GET as getProfile } from '@/app/api/profile/get/route';

const URL_ = process.env.SUPABASE_URL!;
const db = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const run = crypto.randomUUID().slice(0, 8);
const users: string[] = [];
const emails: string[] = [];
let productId = '';

const INVOICE = { full_name: 'Anna Kowalska', first_name: 'Anna', last_name: 'Kowalska', needs_invoice: 'true', nip: '5260250274',
  company_name: 'Studio Anna', address: 'ul. Wiejska 1', city: 'Warszawa', postal_code: '00-902', country: 'PL' };
const DETAILS = { full_name: 'Anna Kowalska', first_name: 'Anna', last_name: 'Kowalska', tax_id: '5260250274',
  company_name: 'Studio Anna', address_line1: 'ul. Wiejska 1', city: 'Warszawa', zip_code: '00-902', country: 'PL' };
const COLUMNS = 'full_name, first_name, last_name, tax_id, company_name, address_line1, city, zip_code, country';
const EMPTY = Object.fromEntries(Object.keys(DETAILS).map(key => [key, null]));

async function order(email: string, metadata: Record<string, string>) {
  const { error } = await db.from('payment_transactions').insert({ product_id: productId, customer_email: email, amount: 100,
    currency: 'PLN', status: 'completed', session_id: `cs_test_${crypto.randomUUID().replaceAll('-', '')}`, metadata });
  if (error) throw error;
}

/** An account confirmed after a guest order with `metadata` (none: without an order), and its signed-in client. */
async function buyer(name: string, metadata?: Record<string, string>) {
  const email = `guest-details-${name}-${run}@example.com`;
  emails.push(email);
  if (metadata) await order(email, metadata);
  const { data, error } = await db.auth.admin.createUser({ email, password: 'Buyer-pass-123', email_confirm: true });
  if (error) throw error;
  users.push(data.user.id);
  const client: SupabaseClient = createClient(URL_, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const signIn = await client.auth.signInWithPassword({ email, password: 'Buyer-pass-123' });
  if (signIn.error) throw signIn.error;
  return { id: data.user.id, email, client };
}

const profile = async (id: string) => (await db.from('profiles').select(COLUMNS).eq('id', id).single()).data;
const proposal = async (id: string) =>
  (await db.from('guest_detail_proposals').select('details, ordered_at, status, screen_shown').eq('user_id', id).maybeSingle()).data;
const migrate = (id: string) => db.rpc('migrate_guest_payment_data_to_profile', { p_user_id: id });

beforeAll(async () => {
  const { data, error } = await db.from('products').insert({ name: `Guest details ${run}`, slug: `guest-details-${run}`, price: 1, currency: 'PLN' }).select('id').single();
  if (error) throw error;
  productId = data.id;
});

afterAll(async () => {
  await db.from('payment_transactions').delete().in('customer_email', emails);
  for (const id of users) await db.auth.admin.deleteUser(id);
  await db.from('products').delete().eq('id', productId);
});

describe('guest order details wait for the account owner', () => {
  it('keeps the profile empty and proposes the invoice order details', async () => {
    const { id } = await buyer('invoice', INVOICE);
    expect(await profile(id)).toEqual(EMPTY);
    expect(await proposal(id)).toMatchObject({ details: DETAILS, status: 'pending', screen_shown: false });
  });

  it('proposes only the name without an invoice', async () => {
    const { id } = await buyer('name', { ...INVOICE, needs_invoice: 'false' });
    expect((await proposal(id))?.details).toEqual({ full_name: 'Anna Kowalska', first_name: 'Anna', last_name: 'Kowalska' });
  });

  it('proposes nothing for an order without details, or without an order', async () => {
    expect(await proposal((await buyer('blank', { full_name: '', needs_invoice: 'false' })).id)).toBeNull();
    expect(await proposal((await buyer('none')).id)).toBeNull();
  });

  it('keeps the first proposal, decided or not, when another order arrives', async () => {
    const user = await buyer('again', INVOICE);
    await order(user.email, { full_name: 'Other Person' });
    expect((await migrate(user.id)).error).toBeNull();
    expect((await proposal(user.id))?.details).toEqual(DETAILS);
    expect((await user.client.rpc('decide_guest_details', { p_confirm: false })).data).toBe(true);
    expect((await migrate(user.id)).error).toBeNull();
    expect(await proposal(user.id)).toMatchObject({ details: null, status: 'rejected' });
    expect(await profile(user.id)).toEqual(EMPTY);
  });

  it('lets the owner read the proposal and offers the screen once', async () => {
    const user = await buyer('screen', INVOICE);
    expect((await user.client.rpc('get_guest_details')).data).toMatchObject({ details: DETAILS });
    expect((await user.client.rpc('take_guest_details_screen')).data).toBe(true);
    expect((await user.client.rpc('take_guest_details_screen')).data).toBe(false);
    expect((await user.client.rpc('get_guest_details')).data).toMatchObject({ details: DETAILS });
  });

  it('writes the shown fields once when confirmed twice at the same time', async () => {
    const user = await buyer('confirm', { full_name: 'Anna Kowalska', needs_invoice: 'true', company_name: 'Studio Anna' });
    await db.from('profiles').update({ city: 'Own City' }).eq('id', user.id);
    const results = await Promise.all([1, 2].map(() => user.client.rpc('decide_guest_details', { p_confirm: true })));
    expect(results.map(result => result.error)).toEqual([null, null]);
    expect(results.map(result => result.data).sort()).toEqual([false, true]);
    expect(await profile(user.id)).toEqual({ ...EMPTY, full_name: 'Anna Kowalska', company_name: 'Studio Anna', city: 'Own City' });
    expect(await proposal(user.id)).toMatchObject({ details: null, status: 'confirmed' });
    expect((await user.client.rpc('get_guest_details')).data).toBeNull();
    expect((await user.client.rpc('decide_guest_details', { p_confirm: false })).data).toBe(false);
    expect((await proposal(user.id))?.status).toBe('confirmed');
  });

  it("gives another account and a visitor no way to the owner's proposal", async () => {
    const owner = await buyer('owner', INVOICE);
    const other = await buyer('other');
    expect((await other.client.rpc('get_guest_details')).data).toBeNull();
    expect((await other.client.rpc('take_guest_details_screen')).data).toBe(false);
    expect((await other.client.rpc('decide_guest_details', { p_confirm: true })).data).toBe(false);
    expect((await other.client.rpc('decide_guest_details', { p_confirm: true, p_user_id: owner.id })).error).not.toBeNull();
    const anon = createClient(URL_, process.env.SUPABASE_ANON_KEY!);
    for (const client of [owner.client, other.client, anon]) {
      expect((await client.from('guest_detail_proposals').select('*')).error?.code).toBe('42501');
      expect((await client.from('guest_detail_proposals').update({ status: 'confirmed' }).eq('user_id', owner.id)).error?.code).toBe('42501');
    }
    expect((await anon.rpc('decide_guest_details', { p_confirm: true })).error?.code).toBe('42501');
    expect(await proposal(owner.id)).toMatchObject({ status: 'pending', screen_shown: false });
    expect(await profile(owner.id)).toEqual(EMPTY);
  });

  it('leaves the waiting details out of /api/profile/get', async () => {
    const user = await buyer('api', INVOICE);
    session.client = user.client;
    const body = await (await getProfile()).json();
    expect(body.data).toMatchObject(EMPTY);
    expect(JSON.stringify(body)).not.toContain('Studio Anna');
  });

  it('removes the proposal with the account', async () => {
    const { id } = await buyer('delete', INVOICE);
    expect(await proposal(id)).not.toBeNull();
    expect((await db.auth.admin.deleteUser(id)).error).toBeNull();
    expect(await proposal(id)).toBeNull();
  });
});
