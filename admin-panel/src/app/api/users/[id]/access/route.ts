/**
 * User Access Management — internal API for admin panel UI
 *
 * Used by: AccessManagementModal component (session/cookie auth)
 * Data source: user_product_access_detailed view + user_product_access table
 *
 * NOT the same as /api/v1/users/:id/access which supports API key auth
 * with scopes, pagination, and standardized response format.
 *
 * Access: platform_admin only (via requireAdminApi)
 */

import { NextRequest, NextResponse } from 'next/server';
import { licenseMailKey } from '@/lib/license-keys/license-mail';
import { accessLicenseSchema, freeClaimOrderId, grantAccessConflict, grantLicenseWasRevoked, issueAccessLicense, updateGrantAccess } from '@/lib/license-keys/access';
import { mutateAccessAudited } from '@/lib/services/business-events';
import { failedBundleComponents } from '@/lib/services/bundle-access';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireAdminApi } from '@/lib/auth-server';
import { isDemoMode, DEMO_MODE_API_ERROR } from '@/lib/demo-guard';
import {
  validateGrantAccess,
  sanitizeGrantAccessData
} from '@/lib/validations/access';
import { readJsonBody, ApiPayloadTooLargeError } from '@/lib/api/body-limit';
import { getStripeServer } from '@/lib/stripe/server';
import { recordAuditEntry } from '@/lib/audit/audit-entry';
import { announceEndedOutsideStripe, chargingSubscriptions, endInStripe } from '@/lib/services/subscription-end';
import { revokeLicensesForOrder } from '@/lib/license-keys/revoke';

// GET /api/users/[id]/access - Get user's product access
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: userId } = await params;
    const supabase = await createClient();

    // Verify admin access
    try {
      await requireAdminApi(supabase, request);
    } catch {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const adminClient = createAdminClient();

    // Get user's product access using adminClient to access restricted view
    const { data: userAccess, error: accessError } = await adminClient
      .from('user_product_access_detailed')
      .select(`
        id,
        product_id,
        product_name,
        product_description,
        product_price,
        product_currency,
        product_is_active,
        access_created_at,
        access_granted_at,
        access_expires_at,
        access_duration_days,
        product_slug
      `)
      .eq('user_id', userId)
      .order('access_created_at', { ascending: false });

    if (accessError) {
      console.error('Error fetching user access:', accessError);
      return NextResponse.json({ error: 'Failed to fetch user access' }, { status: 500 });
    }

    const ids = (userAccess ?? []).map(access => access.id).filter((id): id is string => id !== null);
    const licenses = ids.length ? await adminClient.from('issued_licenses').select('access_grant_id,email,order_id,claimed_bundle_id').in('access_grant_id', ids).is('revoked_at', null) : { data: [], error: null };
    if (licenses.error) return NextResponse.json({ error: 'Failed to fetch access licenses' }, { status: 500 });
    const pending = ids.length ? await adminClient.from('user_product_access').select('id,license_requested').in('id', ids) : { data: [], error: null };
    if (pending.error) return NextResponse.json({ error: 'Failed to fetch pending licenses' }, { status: 500 });
    const keys = (licenses.data ?? []).flatMap(license => license.email ? [licenseMailKey(license.email, license.order_id)] : []);
    const receipts = keys.length ? await adminClient.from('license_mail_receipts').select('mail_key').in('mail_key', keys) : { data: [], error: null };
    const retries = keys.length ? await adminClient.from('auth_mail_retries').select('license_mail_key').in('license_mail_key', keys) : { data: [], error: null };
    if (receipts.error || retries.error) return NextResponse.json({ error: 'Failed to fetch license email state' }, { status: 500 });
    const delivered = new Set((receipts.data ?? []).map(receipt => receipt.mail_key));
    const awaitingMail = new Set((retries.data ?? []).map(retry => retry.license_mail_key));
    const sent = new Set((licenses.data ?? []).filter(license => {
      if (!license.email) return false;
      // A bundle component's key goes out in the bundle's mail, which has its own delivery queue.
      if (license.claimed_bundle_id) return true;
      const key = licenseMailKey(license.email, license.order_id);
      return delivered.has(key) && !awaitingMail.has(key);
    }).map(license => license.access_grant_id));
    const requested = new Set((pending.data ?? []).filter(access => access.license_requested).map(access => access.id));
    const linked = new Set((licenses.data ?? []).map(license => license.access_grant_id));
    const claimOrders = (userAccess ?? []).flatMap(access => access.product_id ? [freeClaimOrderId(userId, access.product_id)] : []);
    const claims = claimOrders.length ? await adminClient.from('issued_licenses').select('order_id').in('order_id', claimOrders).is('revoked_at', null) : { data: [], error: null };
    if (claims.error) return NextResponse.json({ error: 'Failed to fetch access licenses' }, { status: 500 });
    const claimed = new Set((claims.data ?? []).map(license => license.order_id));
    const productIds = (userAccess ?? []).flatMap(access => access.product_id ? [access.product_id] : []);
    const charging = productIds.length ? await chargingSubscriptions(adminClient, userId, productIds) : { data: [], error: null };
    if (charging.error) return NextResponse.json({ error: 'Failed to fetch subscriptions' }, { status: 500 });
    const charged = new Set((charging.data ?? []).map(subscription => subscription.product_id));
    return NextResponse.json({
      user_id: userId,
      access: (userAccess ?? []).map(access => ({ ...access, charges_subscription: charged.has(access.product_id), has_grant_license: linked.has(access.id) || claimed.has(freeClaimOrderId(userId, access.product_id ?? '')), license_pending: requested.has(access.id ?? '') && !sent.has(access.id) }))
    });
  } catch (error) {
    console.error('Error in GET /api/users/[id]/access:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// POST /api/users/[id]/access - Grant user access to a product
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: userId } = await params;
    const supabase = await createClient();

    // Verify admin access
    let authResult;
    try {
      authResult = await requireAdminApi(supabase, request);
    } catch {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const adminUser = authResult.user;

    if (isDemoMode()) {
      return NextResponse.json(DEMO_MODE_API_ERROR, { status: 403 });
    }

    const body = await readJsonBody<Record<string, unknown>>(request);
    const adminClient = createAdminClient();

    // Sanitize input data
    const options = accessLicenseSchema.safeParse(body);
    if (!options.success) return NextResponse.json({ error: 'Invalid license options' }, { status: 400 });
    const sanitizedData = sanitizeGrantAccessData(body);

    // Validate input data
    const validation = validateGrantAccess(sanitizedData);
    if (!validation.isValid) {
      return NextResponse.json({ 
        error: 'Validation failed', 
        details: validation.errors 
      }, { status: 400 });
    }

    // Validate request body
    const productId = sanitizedData.product_id as string;
    if (!productId) {
      return NextResponse.json({ error: 'Product ID is required' }, { status: 400 });
    }

    // Check if product exists using adminClient
    const { data: product, error: productError } = await adminClient
      .from('products')
      .select('id, name, is_active, is_bundle, issue_license_on_purchase')
      .eq('id', productId)
      .single();

    if (productError || !product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    if (!product.is_active) {
      return NextResponse.json({ error: 'Cannot grant access to inactive product' }, { status: 400 });
    }

    const issueLicense = product.issue_license_on_purchase && options.data.issue_license;

    // Check if user already has access using adminClient
    const { data: existingAccess, error: existingError } = await adminClient
      .from('user_product_access')
      .select('*')
      .eq('user_id', userId)
      .eq('product_id', productId)
      .single();

    if (existingError && existingError.code !== 'PGRST116') {
      console.error('Error checking existing access:', existingError);
      return NextResponse.json({ error: 'Failed to check existing access' }, { status: 500 });
    }

    if (existingAccess && !(issueLicense && existingAccess.license_requested)) {
      return NextResponse.json({ error: 'User already has access to this product' }, { status: 409 });
    }

    // Grant access using adminClient
    const accessData: any = {
      user_id: userId,
      product_id: sanitizedData.product_id as string,
      created_at: new Date().toISOString()
    };

    if (sanitizedData.access_duration_days) {
      accessData.access_duration_days = sanitizedData.access_duration_days as number;
      const expirationDate = new Date();
      expirationDate.setDate(expirationDate.getDate() + (sanitizedData.access_duration_days as number));
      accessData.access_expires_at = expirationDate.toISOString();
    } else if (sanitizedData.access_expires_at) {
      accessData.access_expires_at = sanitizedData.access_expires_at as string;
    }

    // The grant and its audit entry commit together (mutate_access_audited): a refused entry grants
    // nothing, and no entry exists for a grant that did not happen. A retry for a pending license
    // changes no access, so only the license (with its own entry) is issued. After the grant's license
    // was revoked by hand, the repeated grant sets the requested end and issues a new license.
    const audit = { product_id: productId, product_name: product.name, action: 'admin_grant_access' };
    const regrant = existingAccess ? await grantLicenseWasRevoked(adminClient, existingAccess.id) : false;
    const { data: newAccess, error: accessError } = !existingAccess
      ? await mutateAccessAudited(adminClient, 'grant', userId, adminUser.id, audit,
        { access_duration_days: accessData.access_duration_days ?? null, access_expires_at: accessData.access_expires_at ?? null, issue_license: issueLicense }, undefined, productId).single()
      : regrant
        ? await updateGrantAccess(adminClient, { userId, accessId: existingAccess.id, actor: { type: 'user', id: adminUser.id }, audit,
          values: { access_expires_at: accessData.access_expires_at ?? null, access_duration_days: accessData.access_duration_days ?? null } })
        : { data: existingAccess, error: null };

    const conflict = grantAccessConflict(accessError);
    if (conflict) return NextResponse.json({ error: conflict.message, error_code: conflict.code }, { status: 409 });
    if (accessError || !newAccess) {
      console.error('Error granting access:', accessError);
      return NextResponse.json({ error: 'Failed to grant access' }, { status: 500 });
    }

    const failedComponents = existingAccess || !product.is_bundle ? [] : await failedBundleComponents(adminClient, productId, newAccess.id);

    let license = null;
    if (issueLicense) {
      const issued = await issueAccessLicense(adminClient, {
        userId, productId, accessId: newAccess.id, actorUserId: adminUser.id,
        source: 'manual', origin: new URL(request.url).origin, license: options.data.license,
      });
      if (!issued.ok) return NextResponse.json({ error: issued.error, error_code: 'LICENSE_ISSUANCE_FAILED', access: newAccess, fieldErrors: issued.fieldErrors }, { status: issued.status });
      license = { id: issued.license.id, status: 'issued', email_sent: issued.license.emailSent, email_pending: issued.license.emailPending, email_retry_at: issued.license.emailRetryAt, email_pending_reason: issued.license.emailPendingReason };
    }

    return NextResponse.json({
      message: 'Access granted successfully',
      license,
      access: newAccess,
      failed_components: failedComponents
    }, { status: 201 });
  } catch (error) {
    if (error instanceof ApiPayloadTooLargeError) {
      return NextResponse.json({ error: 'Request body too large' }, { status: 413 });
    }
    console.error('Error in POST /api/users/[id]/access:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/** Cancels every charging subscription of this person to this product; returns the refusal, if any. */
async function endCharges(db: ReturnType<typeof createAdminClient>, adminUserId: string, userId: string, productId: string) {
  const { data: subscriptions, error } = await chargingSubscriptions(db, userId, [productId]);
  if (error) return NextResponse.json({ error: 'Failed to fetch subscriptions' }, { status: 500 });
  if (!subscriptions.length) return null;
  const intent = await recordAuditEntry(db, {
    table_name: 'subscriptions', operation: 'UPDATE', performed_by: adminUserId, user_id: userId,
    new_values: { action: 'subscription_cancel_requested', product_id: productId, subscription_ids: subscriptions.map(s => s.stripe_subscription_id) },
  });
  if (!intent.ok) return NextResponse.json({ error: 'Failed to record the request' }, { status: 500 });
  try {
    const stripe = await getStripeServer();
    for (const subscription of subscriptions) {
      if (await endInStripe(stripe, subscription.stripe_subscription_id) !== 'not_in_stripe') continue;
      // No webhook will come for it: end the row here and report it once.
      const ended = await db.from('subscriptions').update({ status: 'canceled', canceled_at: new Date().toISOString() }).eq('id', subscription.id);
      if (ended.error) throw new Error(ended.error.message);
      const { data } = await db.auth.admin.getUserById(userId);
      await announceEndedOutsideStripe(db, subscription.id, data.user?.email);
    }
  } catch (error) {
    console.error('Error ending subscription charges:', error);
    return NextResponse.json({ error: 'Failed to end the subscription charges', error_code: 'SUBSCRIPTION_CANCEL_FAILED' }, { status: 502 });
  }
  return null;
}

// DELETE /api/users/[id]/access - Remove user's access to a product
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: userId } = await params;
    const supabase = await createClient();

    // Verify admin access
    let authResult;
    try {
      authResult = await requireAdminApi(supabase, request);
    } catch {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const adminUser = authResult.user;

    if (isDemoMode()) {
      return NextResponse.json(DEMO_MODE_API_ERROR, { status: 403 });
    }

    const adminClient = createAdminClient();
    const { searchParams } = new URL(request.url);
    const productId = searchParams.get('product_id');

    if (!productId) {
      return NextResponse.json({ error: 'Product ID is required' }, { status: 400 });
    }

    const revokeValue = searchParams.get('revoke_license');
    if (revokeValue !== null && revokeValue !== 'true' && revokeValue !== 'false') {
      return NextResponse.json({ error: 'Invalid revoke_license' }, { status: 400 });
    }
    const endValue = searchParams.get('end_subscription');
    if (endValue !== null && endValue !== 'true' && endValue !== 'false') {
      return NextResponse.json({ error: 'Invalid end_subscription' }, { status: 400 });
    }
    const endSubscription = endValue === 'true';

    // Check if access exists using adminClient
    const { data: existingAccess, error: existingError } = await adminClient
      .from('user_product_access')
      .select('id')
      .eq('user_id', userId)
      .eq('product_id', productId)
      .single();

    // Ending the charges may itself remove the access (the Stripe webhook), also before a retry.
    const noRow = !existingError || existingError.code === 'PGRST116';
    const subscribed = endSubscription && !existingAccess && noRow
      ? await adminClient.from('subscriptions').select('id').eq('user_id', userId).eq('product_id', productId).limit(1) : null;
    // A failed read is not a missing row: nothing is cancelled on it.
    if (endSubscription && (!noRow || subscribed?.error)) {
      console.error('Error removing access:', existingError ?? subscribed?.error);
      return NextResponse.json({ error: 'Failed to remove access' }, { status: 500 });
    }
    if (!subscribed?.data?.length && (existingError || !existingAccess)) {
      return NextResponse.json({ error: 'Access not found' }, { status: 404 });
    }

    // Read before the charges end: the grant's license links go with the access row.
    let licenseOrders: string[] = [];
    if (endSubscription) {
      if (revokeValue !== 'false') {
        const linked = existingAccess
          ? await adminClient.from('issued_licenses').select('order_id').eq('access_grant_id', existingAccess.id) : { data: [], error: null };
        if (linked.error) return NextResponse.json({ error: 'Failed to remove access' }, { status: 500 });
        licenseOrders = [freeClaimOrderId(userId, productId), ...(existingAccess ? [`access_${existingAccess.id}`] : []),
          ...(linked.data ?? []).map(license => license.order_id)];
      }
      const failed = await endCharges(adminClient, adminUser.id, userId, productId);
      if (failed) return failed;
    }

    // The removal and its audit entry commit together (mutate_access_audited): a refused entry
    // removes nothing, and no entry exists for a removal that did not happen.
    const { error: deleteError } = !existingAccess ? { error: null } : await mutateAccessAudited(adminClient, 'revoke', userId, adminUser.id,
      { product_id: productId, action: 'admin_revoke_access' }, { revoke_license: revokeValue !== 'false' }, existingAccess.id);

    if (deleteError) {
      console.error('Error removing access:', deleteError);
      return NextResponse.json({ error: 'Failed to remove access' }, { status: 500 });
    }
    // The webhook may have removed the access first, and the removal above then revoked nothing.
    if (licenseOrders.length) await revokeLicensesForOrder(adminClient, { productId, orderIds: licenseOrders, reason: 'manual' });

    return NextResponse.json({
      message: 'Access removed successfully'
    });
  } catch (error) {
    console.error('Error in DELETE /api/users/[id]/access:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}