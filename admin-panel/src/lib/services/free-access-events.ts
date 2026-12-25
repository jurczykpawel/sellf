/** Free-product lead delivery shared by authenticated and magic-link grants. @see free-product-access.ts */
import { resolveCustomerLocale } from '@/lib/webhooks/customer-locale';
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url';
import { freeClaimOrderId } from '@/lib/license-keys/access';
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
    let orderId = freeClaimOrderId(user.id, product.id);
    // Claimed again after access and license were taken away: the new grant gets a license of its own.
    const { data: earlier, error: earlierError } = await adminClient.from('issued_licenses').select('revoked_at').eq('order_id', orderId).eq('product_id', product.id).maybeSingle();
    if (earlierError) console.error('[free-access] Earlier license unavailable');
    let accessGrantId: string | undefined;
    if (earlier?.revoked_at && Date.parse(access.access_granted_at) > Date.parse(earlier.revoked_at)) {
      const requested = await adminClient.from('user_product_access').update({ license_requested: true }).eq('id', access.id);
      if (requested.error) console.error('[free-access] License request unavailable');
      accessGrantId = access.id;
      orderId = `access_${access.id}`;
    }
    const buyer = { email: user.email, userId: user.id, locale };
    const fields = savedValues !== undefined ? { customFieldValues: savedValues } : {};
    const sendMail = !lead || lead.sendMail;
    let license: { token: string; kid: string; jwksUrl: string } | undefined;
    let licenses: Awaited<ReturnType<typeof issueLicensesForOrder>> = [];
    if (isBundle) {
      const components = await resolveComponentProductIds(adminClient, product.id).catch(() => []);
      licenses = await issueLicensesForOrder(adminClient, {
        productIds: [product.id, ...components], orderId, email: user.email, userId: user.id,
        freeGrant: { locale }, ...fields, accessGrant: accessGrantId ? { productId: product.id, id: accessGrantId } : undefined,
      }).catch(() => { console.error('[free-access] Bundle licenses unavailable'); return []; });
      const parent = licenses.find(item => item.productId === product.id);
      if (parent) license = { token: parent.token, kid: parent.kid, jwksUrl: parent.jwksUrl };
      if (sendMail && licenses.length) await mailOrderLicenses(adminClient, { ...buyer, licenses });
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
 * A free bundle claimed again: issue and mail the licenses of components that have none under this claim
 * (added to the bundle since). Licenses that exist, also revoked ones, are left alone. Never throws.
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
    const { data: held } = await adminClient.from('user_product_access').select('product_id')
      .eq('user_id', user.id).in('product_id', components).throwOnError();
    const missing = components.filter(id => held.some(row => row.product_id === id)
      && !issued.some(license => license.order_id === orderId && license.product_id === id));
    if (!missing.length) return;
    if (!locale) {
      const account = await adminClient.auth.admin.getUserById(user.id);
      locale = await resolveCustomerLocale(adminClient, account.data.user?.user_metadata?.locale);
    }
    const licenses = await issueLicensesForOrder(adminClient, { productIds: missing, orderId, email: user.email, userId: user.id,
      freeGrant: { locale }, ...(access.custom_field_values ? { customFieldValues: access.custom_field_values as Record<string, string> } : {}) });
    await mailOrderLicenses(adminClient, { email: user.email, userId: user.id, locale, licenses, added: true });
  } catch {
    console.error('[free-access] Added bundle licenses unavailable');
  }
}
