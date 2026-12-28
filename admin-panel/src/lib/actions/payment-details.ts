'use server';
/**
 * Additional order context for the admin transaction dialog, read with one request: server
 * actions of a page run one after another, so a request per section made the dialog slow.
 */
import { z } from 'zod';
import { PURCHASE_ATTRIBUTION_COLUMNS, toPurchaseAttributionView } from '@/lib/attribution/report';
import { withAdminClient } from '@/lib/actions/admin-auth';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ActionResponse } from '@/lib/actions/admin-auth';
import type { PurchaseAttributionView } from '@/lib/attribution/report';

type DataClient = SupabaseClient;

export interface PaymentPartnerDetail {
  /** referral: partner via coupon; cocreator: fixed co-creator share without a coupon. */
  id: string; kind: 'referral' | 'cocreator'; partner: string; coupon: string | null; currency: string;
  percentage_bps: number | null; fixed_minor: number | null;
  accrued_minor: number; current_minor: number; paid_minor: number;
  status: 'accrued' | 'held' | 'reserved' | 'reversed' | 'paid';
}
type Rate = { percentage_bps: number | null; fixed_minor: number | null };
interface CommissionRow {
  id: string; kind?: 'referral' | 'cocreator'; currency: string; accrued_minor: number; eligible_at: string | null;
  dispute_seen: boolean; dispute_reviewed_at: string | null;
  member: { display_name: string; code: string }; binding: { coupon: { code: string } } | null;
  rule: Rate | null; cocreator_rule?: Rate | null; payment: { status: string };
  ledger: { amount_minor: number; allocations: { released_at: string | null; payout: { status: string } }[] }[];
}
async function loadPartners(dataClient: DataClient, transactionId: string): Promise<ActionResponse<PaymentPartnerDetail[]>> {
  const { data, error } = await dataClient.from('affiliate_commissions').select(`
    id,kind,currency,accrued_minor,eligible_at,dispute_seen,dispute_reviewed_at,
    member:affiliate_memberships(display_name,code),binding:affiliate_coupon_bindings(coupon:coupons(code)),
    rule:affiliate_rules(percentage_bps,fixed_minor),cocreator_rule:affiliate_cocreator_rules(percentage_bps,fixed_minor),payment:payment_transactions(status),
    ledger:affiliate_ledger(amount_minor,allocations:affiliate_payout_allocations(released_at,payout:affiliate_payouts(status)))
  `).eq('payment_id', transactionId);
  if (error) return { success: false, error: 'Payment details unavailable' };
  const rows = data as unknown as CommissionRow[];
  return { success: true, data: rows.map(c => {
    let current = 0, paid = 0, reserved = false;
    for (const entry of c.ledger) {
      const amount = Number(entry.amount_minor);
      current += amount;
      for (const allocation of entry.allocations) {
        if (allocation.released_at) continue;
        if (allocation.payout.status === 'paid') paid += amount;
        if (allocation.payout.status === 'reserved') reserved = true;
      }
    }
    const eligible = c.eligible_at !== null && Date.parse(c.eligible_at) <= Date.now()
      && ((!c.dispute_seen && c.payment.status !== 'disputed') || c.dispute_reviewed_at !== null);
    const rate = c.rule ?? c.cocreator_rule ?? { percentage_bps: null, fixed_minor: null };
    return { id: c.id, kind: c.kind ?? 'referral', partner: c.member.display_name || c.member.code, coupon: c.binding?.coupon.code ?? null,
      currency: c.currency, percentage_bps: rate.percentage_bps, fixed_minor: rate.fixed_minor,
      accrued_minor: Number(c.accrued_minor), current_minor: current, paid_minor: paid,
      status: current <= 0 ? 'reversed' : reserved ? 'reserved' : paid >= current ? 'paid' : eligible ? 'accrued' : 'held' };
  }) };
}

export interface PaymentEventDetail {
  quantity: number; status: string; purchased_starts_at?: string | null;
  session: { title: string | null; starts_at: string; ends_at: string | null; timezone: string; venue: string | null; online_url: string | null };
  tier: { label: string | null; price: number; sort: number };
}
async function loadEvent(dataClient: DataClient, transactionId: string): Promise<ActionResponse<PaymentEventDetail | null>> {
  const { data, error } = await dataClient.from('seat_reservations').select(`quantity,status,
    session:product_sessions(title,starts_at,ends_at,timezone,venue,online_url),
    tier:product_price_tiers(label,price,sort)`).eq('transaction_id', transactionId).maybeSingle();
  if (error) return { success: false, error: 'Event details unavailable' };
  if (!data) return { success: true, data: null };
  const snapshot = await dataClient.from('payment_line_items').select('session_label,session_starts_at,tier_label,unit_price')
    .eq('transaction_id', transactionId).eq('item_type', 'main_product').maybeSingle();
  if (snapshot.error) return { success: false, error: 'Event details unavailable' };
  const event = data as unknown as PaymentEventDetail;
  const line = snapshot.data;
  return { success: true, data: { ...event, purchased_starts_at: line?.session_starts_at ?? null,
    session: { ...event.session, title: line?.session_label ?? event.session.title },
    tier: { ...event.tier, label: line?.tier_label ?? event.tier.label, price: line?.unit_price ?? event.tier.price },
  } };
}

export interface PaymentLicenseDetail {
  email: string; productId: string; licenseId: string | null;
  /** The latest license is revoked: `dispute` while a payment dispute holds it (it returns after a win). */
  revoked: 'dispute' | 'other' | null;
}
async function loadLicense(dataClient: DataClient, transactionId: string): Promise<ActionResponse<PaymentLicenseDetail | null>> {
  const tx = await dataClient.from('payment_transactions').select('id,session_id,stripe_payment_intent_id,stripe_invoice_id,product_id,customer_email,product:products(issue_license_on_purchase)').eq('id', transactionId).maybeSingle();
  if (tx.error) return { success: false, error: 'License details unavailable' };
  const row = tx.data as unknown as { id: string; session_id: string | null; stripe_payment_intent_id: string | null; stripe_invoice_id: string | null; product_id: string; customer_email: string | null; product: { issue_license_on_purchase: boolean } | null } | null;
  if (!row?.product?.issue_license_on_purchase || !row.customer_email) return { success: true, data: null };
  const latest = () => dataClient.from('issued_licenses').select('id,revoked_at,revoked_by_dispute_id').eq('product_id', row.product_id)
    .order('issued_at', { ascending: false }).limit(1);
  // The order references of SQL license_order_references.
  const references = [row.id, row.session_id, row.stripe_payment_intent_id, row.stripe_invoice_id].filter((value): value is string => !!value);
  let license = await latest().in('order_id', references).maybeSingle();
  // Older licenses carry another reference; issued_licenses stores the address in lower case.
  if (!license.error && !license.data) license = await latest().eq('email', row.customer_email.toLowerCase()).maybeSingle();
  if (license.error) return { success: false, error: 'License details unavailable' };
  const revoked = !license.data?.revoked_at ? null : license.data.revoked_by_dispute_id ? 'dispute' : 'other';
  return { success: true, data: { productId: row.product_id, email: row.customer_email, licenseId: license.data?.id ?? null, revoked } };
}

async function loadAttribution(dataClient: DataClient, transactionId: string): Promise<ActionResponse<PurchaseAttributionView | null>> {
  const { data, error } = await dataClient.from('purchase_attribution')
    .select(PURCHASE_ATTRIBUTION_COLUMNS).eq('transaction_id', transactionId).maybeSingle();
  if (error) return { success: false, error: 'Failed to load source' };
  return { success: true, data: data ? toPurchaseAttributionView(data as unknown as Parameters<typeof toPurchaseAttributionView>[0]) : null };
}

/** One section's failure stays in that section; the others still show. */
async function settle<T>(load: Promise<ActionResponse<T>>, error: string): Promise<ActionResponse<T>> {
  try { return await load; } catch (cause) {
    console.error('[getPaymentDetailSections] Error:', cause instanceof Error ? cause.message : cause);
    return { success: false, error };
  }
}

export interface PaymentDisputeDetail {
  status: string;
  amount: number | null;
  currency: string | null;
}

async function loadDisputes(dataClient: DataClient, transactionId: string): Promise<ActionResponse<PaymentDisputeDetail[]>> {
  const { data, error } = await dataClient.from('payment_disputes')
    .select('status,amount:payload->dispute->amount,currency:payload->dispute->>currency')
    .eq('transaction_id', transactionId).order('suspended_at', { ascending: false });
  if (error) return { success: false, error: 'Disputes unavailable' };
  return { success: true, data: (data ?? []).map(({ status, amount, currency }) => ({
    status, amount: typeof amount === 'number' ? amount : null,
    currency: typeof currency === 'string' && /^[A-Z]{3}$/i.test(currency) ? currency : null,
  })) };
}

export interface PaymentDetailSections {
  disputes: ActionResponse<PaymentDisputeDetail[]>;
  event: ActionResponse<PaymentEventDetail | null>;
  partners: ActionResponse<PaymentPartnerDetail[]>;
  license: ActionResponse<PaymentLicenseDetail | null>;
  attribution: ActionResponse<PurchaseAttributionView | null>;
}

export async function getPaymentDetailSections(transactionId: string): Promise<ActionResponse<PaymentDetailSections>> {
  if (!z.uuid().safeParse(transactionId).success) return { success: false, error: 'Invalid transaction' };
  return withAdminClient(async ({ dataClient }) => {
    const [event, partners, license, disputes, attribution] = await Promise.all([
      settle(loadEvent(dataClient, transactionId), 'Event details unavailable'),
      settle(loadPartners(dataClient, transactionId), 'Payment details unavailable'),
      settle(loadLicense(dataClient, transactionId), 'License details unavailable'),
      settle(loadDisputes(dataClient, transactionId), 'Disputes unavailable'),
      settle(loadAttribution(dataClient, transactionId), 'Failed to load source'),
    ]);
    return { success: true, data: { event, partners, license, attribution, disputes } };
  });
}
