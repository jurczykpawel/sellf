/** Free-product lead delivery shared by authenticated and magic-link grants. @see free-product-access.ts */
import { randomUUID } from 'node:crypto';
import { resolveCustomerLocale } from '@/lib/webhooks/customer-locale';
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url';
import { claimLicenseOrder, freeClaimOrderId, type ClaimOrder } from '@/lib/license-keys/access';
import { issueLicense } from '@/lib/license-keys/issue';
import { issueLicensesForOrder, resolveComponentProductIds } from '@/lib/services/bundle-order';
import { mailOrderLicenses, sendLicenseMail } from '@/lib/license-keys/license-mail';
import { WebhookService } from '@/lib/services/webhook-service';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { FreeProductInput } from '@/lib/services/free-product-access';

export async function emitFreeAccessLead(adminClient: SupabaseClient, { product, user, customFieldValues, locale }: FreeProductInput, lead?: { data: Record<string, unknown>; sendMail: boolean }): Promise<boolean> {
  try {
    const { data: row, error } = await adminClient.from('products').select('id,name,slug,price,currency,icon,is_bundle').eq('id', product.id).single();
    if (error || !row) {
      console.error('[free-access] Product details unavailable');
      return false;
    }
    const { is_bundle: isBundle, ...details } = row;
    const { data: access, error: accessError } = await adminClient.from('user_product_access').select('id,access_granted_at,access_expires_at,custom_field_values').eq('user_id', user.id).eq('product_id', product.id).single();
    if (accessError || !access) {
      console.error('[free-access] Access details unavailable');
      return false;
    }
    if (!locale) {
      const account = await adminClient.auth.admin.getUserById(user.id).catch(() => ({ data: { user: null } }));
      locale = await resolveCustomerLocale(adminClient, account.data.user?.user_metadata?.locale);
    }
    const savedValues = (access.custom_field_values ?? customFieldValues) as Record<string, string> | undefined;
    const { orderId, accessGrantId } = await claimLicenseOrder(adminClient, {
      userId: user.id, productId: product.id, access: { id: access.id, grantedAt: access.access_granted_at },
    });
    const buyer = { email: user.email, userId: user.id, locale };
    const fields = savedValues !== undefined ? { customFieldValues: savedValues } : {};
    const sendMail = !lead || lead.sendMail;
    let license: { token: string; kid: string; jwksUrl: string } | undefined;
    let licenses: Awaited<ReturnType<typeof issueLicensesForOrder>> = [];
    if (isBundle) {
      const components = await resolveComponentProductIds(adminClient, product.id).catch(() => []);
      // A claim made again after the bundle's license was revoked replaces the component licenses revoked before it.
      const regranted = orderId === freeClaimOrderId(user.id, product.id) ? undefined : access.access_granted_at;
      const grantLocale = locale;
      licenses = await componentClaims(adminClient, { userId: user.id, bundleId: product.id, components, issuedUnder: orderId, regranted })
        .then(claims => issueLicensesForOrder(adminClient, {
          productIds: [product.id, ...components], orderId, email: user.email, userId: user.id,
          freeGrant: { locale: grantLocale, ...(sendMail ? { bundleMailId: product.id } : {}) }, ...fields, claims: { ...claims, [product.id]: { orderId, accessGrantId } },
        })).catch(() => { console.error('[free-access] Bundle licenses unavailable'); return []; });
      const parent = licenses.find(item => item.productId === product.id);
      if (parent) license = { token: parent.token, kid: parent.kid, jwksUrl: parent.jwksUrl };
      if (sendMail && licenses.length) await flushBundleMail(adminClient, product.id, buyer, licenses)
        .catch(() => console.error('[free-access] Bundle mail registration unavailable'));
    } else {
      const issued = await issueLicense(adminClient, { productId: product.id, orderId, accessGrantId, ...buyer, ...fields })
        .catch(() => { console.error('[free-access] License issuance failed'); return null; });
      // A key revoked while the access stayed never goes out again; an unreadable state counts as revoked.
      const active = issued?.reused
        ? await adminClient.from('issued_licenses').select('id').eq('id', issued.id!).is('revoked_at', null).maybeSingle() : null;
      if (issued && (!active || active.data)) {
        license = { token: issued.token, kid: issued.kid, jwksUrl: `${getCanonicalOriginOrNull() ?? ''}/api/licenses/jwks?seller=${issued.sellerId}` };
        if (sendMail) await sendLicenseMail(adminClient, { ...buyer, productSlug: details.slug, productName: details.name, token: issued.token });
      }
    }
    const payload = {
      ...lead?.data, ...fields,
      customer: buyer, product: details,
      accessGrantedAt: access.access_granted_at, accessExpiresAt: access.access_expires_at,
      ...(license ? { license } : {}),
      ...(licenses.length ? { licenses } : {}),
    };
    await WebhookService.trigger('lead.captured', payload, adminClient, product.id, lead ? `lead:${lead.data.leadId}` : orderId);
    return true;
  } catch {
    console.error('[free-access] Lead delivery failed');
    return false;
  }
}

/**
 * Each component's license goes under the component's own claim number. A key issued under the bundle's
 * number (claims before 2026.12.7) stays there.
 */
async function componentClaims(adminClient: SupabaseClient, input: { userId: string; bundleId: string; components: string[]; issuedUnder: string; regranted?: string }) {
  const { userId, bundleId, components, issuedUnder, regranted } = input;
  const { data: held } = await adminClient.from('user_product_access').select('id,product_id,access_granted_at')
    .eq('user_id', userId).in('product_id', components).throwOnError();
  const { data: earlier } = await adminClient.from('issued_licenses').select('product_id')
    .eq('order_id', issuedUnder).in('product_id', components).throwOnError();
  const claims: Record<string, ClaimOrder & { claimedBundleId?: string }> = {};
  for (const productId of components) {
    if (earlier.some(license => license.product_id === productId)) continue;
    const row = held.find(access => access.product_id === productId);
    const grantedAt = row && regranted && Date.parse(regranted) > Date.parse(row.access_granted_at) ? regranted : row?.access_granted_at;
    claims[productId] = { claimedBundleId: bundleId,
      ...await claimLicenseOrder(adminClient, { userId, productId, access: row && { id: row.id, grantedAt: grantedAt! } }) };
  }
  return claims;
}

/**
 * A free bundle claimed again: issue and mail the licenses of components that have none (added to the bundle
 * since, or given again after a revocation) and whose access runs. Licenses that exist, also revoked ones, are left alone. Never throws.
 */
export async function sendAddedBundleLicenses(adminClient: SupabaseClient, { product, user, locale }: Pick<FreeProductInput, 'product' | 'user' | 'locale'>): Promise<void> {
  try {
    const components = await resolveComponentProductIds(adminClient, product.id);
    if (!components.length) return;
    const { data: access } = await adminClient.from('user_product_access').select('id,grant_source,custom_field_values')
      .eq('user_id', user.id).eq('product_id', product.id).single().throwOnError();
    if (access.grant_source !== 'free') return;
    const orders = [`access_${access.id}`, freeClaimOrderId(user.id, product.id)];
    const { data: issued } = await adminClient.from('issued_licenses').select('order_id,product_id').in('order_id', orders).throwOnError();
    const orderId = issued.some(license => license.order_id === orders[0]) ? orders[0] : orders[1];
    const { data: held } = await adminClient.from('user_product_access').select('product_id,access_expires_at')
      .eq('user_id', user.id).in('product_id', components).throwOnError();
    const active = held.filter(row => !row.access_expires_at || Date.parse(row.access_expires_at) > Date.now());
    const candidates = components.filter(id => active.some(row => row.product_id === id)
      && !issued.some(license => license.order_id === orderId && license.product_id === id));
    const buyer = { email: user.email, userId: user.id, locale };
    if (!candidates.length) return await flushBundleMail(adminClient, product.id, buyer);
    const claims = await componentClaims(adminClient, { userId: user.id, bundleId: product.id, components: candidates, issuedUnder: orderId });
    const { data: keyed } = await adminClient.from('issued_licenses').select('order_id,product_id')
      .in('order_id', Object.values(claims).map(claim => claim.orderId)).in('product_id', candidates).throwOnError();
    const missing = candidates.filter(id => !keyed.some(license => license.product_id === id && license.order_id === claims[id].orderId));
    if (!missing.length) return await flushBundleMail(adminClient, product.id, buyer);
    if (!locale) {
      const account = await adminClient.auth.admin.getUserById(user.id);
      locale = await resolveCustomerLocale(adminClient, account.data.user?.user_metadata?.locale);
    }
    await issueLicensesForOrder(adminClient, { productIds: missing, orderId, email: user.email, userId: user.id,
      claims, freeGrant: { locale, bundleMailId: product.id }, ...(access.custom_field_values ? { customFieldValues: access.custom_field_values as Record<string, string> } : {}) });
    await flushBundleMail(adminClient, product.id, { ...buyer, locale });
  } catch {
    console.error('[free-access] Added bundle licenses unavailable');
  }
}

// Issuance saves the bundle id with each new key. Freeze the currently ungrouped
// rows in one UPDATE so concurrent claims can only deliver disjoint batches.
// A crash before registration leaves the same batch identity for the next claim.
async function flushBundleMail(db: SupabaseClient, bundle: string, buyer: { userId: string; email: string; locale?: 'en' | 'pl' }, initial: { productId: string; token: string }[] = []) {
  await db.from('issued_licenses').update({ bundle_mail_batch: bundle + ':' + randomUUID() })
    .eq('user_id', buyer.userId).eq('bundle_mail_batch', bundle).throwOnError();
  const { data } = await db.from('issued_licenses').select('bundle_mail_batch,product_id,license_key')
    .eq('user_id', buyer.userId).like('bundle_mail_batch', bundle + ':%').is('revoked_at', null)
    .order('issued_at').throwOnError();
  for (const batch of new Set(data.map(row => row.bundle_mail_batch))) {
    const licenses = data.filter(row => row.bundle_mail_batch === batch && row.product_id)
      .map(row => ({ productId: row.product_id, token: row.license_key }));
    // The first bundle mail also lists keys the buyer already held independently.
    const existing = initial.filter(l => l.productId !== bundle && !licenses.some(key => key.productId === l.productId));
    if (existing.length) {
      const { data: held } = await db.from('issued_licenses').select('license_key,claimed_bundle_id')
        .eq('user_id', buyer.userId).in('product_id', existing.map(l => l.productId)).is('revoked_at', null).throwOnError();
      licenses.push(...existing.filter(l => held.some(row => row.license_key === l.token && row.claimed_bundle_id !== bundle)));
    }
    // Judged one by one: a key that ended meanwhile does not hold back the others.
    const checks = await Promise.all(licenses.map(l => db.rpc('license_mail_is_current', { p_email: buyer.email, p_keys: [l.token] })));
    if (checks.some(check => check.error)) continue;
    const current = licenses.filter((_, i) => checks[i].data);
    const delivery = await mailOrderLicenses(db, { ...buyer, licenses: current, bundleBatch: batch });
    if (delivery && delivery !== 'failed') {
      await db.from('issued_licenses').update({ bundle_mail_batch: null })
        .eq('user_id', buyer.userId).eq('bundle_mail_batch', batch).throwOnError();
    }
  }
}
