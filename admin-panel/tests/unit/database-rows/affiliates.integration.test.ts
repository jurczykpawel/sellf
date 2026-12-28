/**
 * A partner earns nothing on their own purchase, also under another spelling of their address (F-4ffcb97e5e);
 * generated co-creator codes are reserved (X-24ffe6a7dc); creator terms need a confirmed address (FA-a87ddb22).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { applicationSchema } from '@/lib/affiliates/admin/contracts';
import { account, db, order, product, sql, type Account } from './db';

const signedIn = vi.hoisted(() => ({ user: null as unknown }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: signedIn.user }, error: null }) } }) }));
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(), checkRateLimit: async () => true }));

let admin: Account, program: any;
const rpc = async (name: string, args: Record<string, unknown>) => {
  const { data, error } = await db.rpc(name as never, args as never);
  if (error) throw error;
  return data as any;
};
const setProgram = (changes: Record<string, unknown>) => db.from('affiliate_programs').select('*').single().then(({ data }) => rpc('affiliate_program_update', {
  p_actor: admin.id, p_expected_version: data!.version, p_enabled: data!.enabled, p_terms_version: data!.terms_version, p_terms: data!.terms,
  p_hold_days: data!.hold_days, p_buffer_days: data!.buffer_days, p_thresholds: data!.thresholds, ...changes }));

beforeAll(async () => {
  admin = await account({ admin: true });
  program = (await db.from('affiliate_programs').select('*').single()).data;
  await setProgram({ p_enabled: true, p_terms_version: 'rows-v1', p_terms: { en: 'Terms', pl: 'Regulamin' } });
});
const partners: Array<{ member: string; coupon: string }> = [];
// The ledger refuses deletes by design; the fixtures go with triggers off, so no commission stays in other tests' data.
afterAll(async () => {
  if (partners.length) {
    const members = partners.map(p => `'${p.member}'`).join(','), coupons = partners.map(p => `'${p.coupon}'`).join(',');
    sql(`BEGIN; SET LOCAL session_replication_role='replica';
      CREATE TEMP TABLE gone ON COMMIT DROP AS SELECT transaction_id AS id FROM public.coupon_redemptions WHERE coupon_id IN (${coupons});
      DELETE FROM public.affiliate_ledger WHERE member_id IN (${members});
      DELETE FROM public.affiliate_commissions WHERE payment_id IN (SELECT id FROM gone);
      DELETE FROM public.affiliate_work WHERE payment_id IN (SELECT id FROM gone);
      DELETE FROM public.payment_line_items WHERE transaction_id IN (SELECT id FROM gone);
      DELETE FROM public.payment_transactions WHERE id IN (SELECT id FROM gone);
      DELETE FROM public.coupon_redemptions WHERE coupon_id IN (${coupons});
      DELETE FROM public.affiliate_coupon_bindings WHERE coupon_id IN (${coupons});
      DELETE FROM public.coupons WHERE id IN (${coupons}); COMMIT;`);
  }
  await setProgram({ p_enabled: program.enabled, p_terms_version: program.terms_version, p_terms: program.terms });
});

const apply = (who: Account, code: string) => db.rpc('affiliate_apply', { p_user: who.id, p_code: code, p_display_name: 'Partner', p_channel: '', p_terms_version: 'rows-v1' });

describe('partner application', () => {
  it('takes an own code', async () => {
    const who = await account();
    expect((await apply(who, `own-${randomUUID().slice(0, 8)}`)).error).toBeNull();
  });
  it('cannot take a co-creator code', async () => {
    const who = await account(), code = `creator-${randomUUID().replaceAll('-', '')}`;
    expect(applicationSchema.safeParse({ code, display_name: 'P', channel: '', terms_version: 'v', accepted: true, captcha_token: 't' }).success).toBe(false);
    expect((await apply(who, code)).error?.code).toBe('22023');
  });
});

describe('creator terms', () => {
  it('are accepted by a confirmed address only', async () => {
    const terms = `rows-${randomUUID()}`;
    sql(`INSERT INTO public.affiliate_creator_terms(terms_version,terms) VALUES('${terms}','{"en":"T","pl":"R"}');`);
    const member = async (who: Account) => {
      await rpc('affiliate_cocreator_set', { p_actor: admin.id, p_product: (await product()).id, p_expected_revision: 0, p_email: who.email,
        p_display_name: 'Creator', p_percentage_bps: 1000, p_fixed_minor: null, p_currency: null });
      return db.rpc('affiliate_creator_accept', { p_user: who.id, p_terms_version: terms });
    };
    expect((await member(await account({ confirmed: false }))).error?.code).toBe('42501');
    expect((await member(await account())).error).toBeNull();
  });
  it('are not accepted by the panel action for a session without a confirmed address', async () => {
    const { acceptCreatorTerms } = await import('@/lib/affiliates/cocreator/actions');
    signedIn.user = { id: randomUUID(), email: 'unconfirmed@example.com' };
    expect(await acceptCreatorTerms({ terms_version: 'rows-v1', accepted: true })).toMatchObject({ success: false, errorCode: 'FORBIDDEN' });
  });
});

/** A paid order with the partner's coupon, booked by the sync; returns the commission. */
async function commission(partner: { id: string; email: string }, member: string, coupon: string, buyerEmail: string): Promise<{ accrued: number; own: boolean }> {
  const item = await product(), paid = order(item.id, { id: partner.id, email: partner.email });
  sql(`UPDATE public.payment_transactions SET user_id=NULL, customer_email='${buyerEmail}', refunded_amount=0, refunded_at=NULL, refunded_by=NULL WHERE id='${paid.id}';
    INSERT INTO public.affiliate_rules(product_id,revision,enabled,percentage_bps) VALUES('${item.id}',1,true,2000);
    UPDATE public.payment_line_items SET net_amount=10000 WHERE transaction_id='${paid.id}';
    INSERT INTO public.coupon_redemptions(coupon_id,transaction_id,customer_email,discount_amount) VALUES('${coupon}','${paid.id}','${buyerEmail}',10);`);
  const token = randomUUID();
  // The session time comes from the database clock: the container may run behind the host, and a later time is refused.
  sql(`UPDATE public.affiliate_work SET status='leased', lease_token='${token}', leased_until=now()+interval '1 minute' WHERE payment_id='${paid.id}';`);
  const generation = sql(`SELECT requested_generation FROM public.affiliate_work WHERE payment_id='${paid.id}';`);
  await rpc('affiliate_apply_sync', { p_payment: paid.id, p_token: token, p_generation: Number(generation), p_session_created_at: sql('SELECT to_jsonb(now());').slice(1, -1), p_livemode: false });
  const [accrued, own] = sql(`SELECT accrued_minor || '|' || self_referral FROM public.affiliate_commissions WHERE payment_id='${paid.id}';`).split('|');
  return { accrued: Number(accrued), own: own === 'true' };
}

async function partner(email: string) {
  const who = await account(), tag = randomUUID().slice(0, 8);
  sql(`UPDATE auth.users SET email='${email}' WHERE id='${who.id}';`);
  const member = await rpc('affiliate_apply', { p_user: who.id, p_code: `p-${tag}`, p_display_name: 'Partner', p_channel: '', p_terms_version: 'rows-v1' });
  await rpc('affiliate_member_update', { p_actor: admin.id, p_member: member.id, p_expected_version: member.version, p_status: 'approved', p_reason: 'test' });
  const made = await db.from('coupons').insert({ code: `ROWS${tag.toUpperCase()}`, discount_type: 'percentage', discount_value: 10 }).select('id').single();
  if (made.error) throw made.error;
  partners.push({ member: member.id, coupon: made.data.id });
  await rpc('affiliate_coupon_bind', { p_actor: admin.id, p_coupon: made.data.id, p_member: member.id, p_expected_version: 0 });
  return { who: { id: who.id, email }, member: member.id as string, coupon: made.data.id as string };
}

describe('self referral', () => {
  const tag = randomUUID().slice(0, 8);
  it('a purchase by somebody else earns the commission', async () => {
    const p = await partner(`jan${tag}@gmail.com`);
    expect(await commission(p.who, p.member, p.coupon, `other${tag}@gmail.com`)).toEqual({ accrued: 2000, own: false });
  });
  it.each([
    ['dots and a plus part at gmail', `ola${tag}@gmail.com`, `o.la${tag}+x@GoogleMail.com`],
    ['a plus part elsewhere', `ewa${tag}@example.com`, `Ewa${tag}+shop@example.com`],
  ])('the partner’s own address with %s earns nothing', async (_name, own, typed) => {
    const p = await partner(own);
    expect(await commission(p.who, p.member, p.coupon, typed)).toEqual({ accrued: 0, own: true });
  });
  it('dots separate two people outside gmail', async () => {
    const p = await partner(`a.b${tag}@example.com`);
    expect((await commission(p.who, p.member, p.coupon, `ab${tag}@example.com`)).own).toBe(false);
  });
});
