/**
 * Users API v1 - User Access Management
 *
 * GET /api/v1/users/:id/access - List user's product access
 * POST /api/v1/users/:id/access - Grant user access to a product
 */

import { NextRequest } from 'next/server';
import { revokeUserAccess } from '@/lib/license-keys/revoke-access';
import { accessLicenseSchema, canManageAccessLicense, grantAccessConflict, grantLicenseWasRevoked, issueAccessLicense, updateGrantAccess } from '@/lib/license-keys/access';
import { accessActor, mutateAccess } from '@/lib/services/business-events';
import { failedBundleComponents } from '@/lib/services/bundle-access';
import {
  handleCorsPreFlight,
  jsonResponse,
  apiError,
  authenticate,
  handleApiError,
  parseJsonBody,
  ApiValidationError,
  successResponse,
  parseLimit,
  createPaginationResponse,
  applyCursorToQuery,
  validateCursor,
  API_SCOPES,
} from '@/lib/api';
import { validateUUID } from '@/lib/validations/product';
import { accessTerm, validateGrantAccess, sanitizeGrantAccessData } from '@/lib/validations/access';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreFlight(request);
}

/**
 * GET /api/v1/users/:id/access
 *
 * List product access for a user with cursor-based pagination.
 *
 * Query parameters:
 * - cursor: Pagination cursor (optional)
 * - limit: Items per page, max 100 (default: 20)
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authenticate(request, [API_SCOPES.USERS_READ]);
    const { id: userId } = await params;

    // Validate user ID format
    const idValidation = validateUUID(userId);
    if (!idValidation.isValid) {
      return apiError(request, 'INVALID_INPUT', 'Invalid user ID format');
    }

    const searchParams = request.nextUrl.searchParams;
    const cursor = searchParams.get('cursor');
    const limit = parseLimit(searchParams.get('limit'));

    const cursorError = validateCursor(cursor);
    if (cursorError) {
      return apiError(request, 'INVALID_INPUT', cursorError);
    }

    const adminClient = auth.supabase;

    // Build paginated query
    let query = adminClient
      .from('user_product_access_detailed')
      .select('*')
      .eq('user_id', userId);

    query = applyCursorToQuery(query, cursor, 'access_created_at', 'desc');
    query = query.order('access_created_at', { ascending: false });
    query = query.order('id', { ascending: false });
    query = query.limit(limit + 1);

    const { data: accessData, error: accessError } = await query;

    if (accessError) {
      console.error('Error fetching user access:', accessError);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch user access');
    }

    const { items: paginatedItems, pagination } = createPaginationResponse(
      (accessData || []) as Record<string, unknown>[],
      limit,
      'access_created_at',
      'desc',
      cursor
    );

    const access = paginatedItems.map(a => ({
      id: a.id,
      product_id: a.product_id,
      product_slug: a.product_slug,
      product_name: a.product_name,
      product_price: a.product_price,
      product_currency: a.product_currency,
      product_icon: a.product_icon,
      product_is_active: a.product_is_active,
      granted_at: a.access_created_at,
      expires_at: a.access_expires_at,
      duration_days: a.access_duration_days,
    }));

    return jsonResponse(successResponse(access, pagination), request);
  } catch (error) {
    return handleApiError(error, request);
  }
}

/**
 * POST /api/v1/users/:id/access
 *
 * Grant user access to a product.
 *
 * Request body:
 * - product_id: string (required) - Product ID to grant access to
 * - access_duration_days: number (optional) - Duration in days
 * - access_expires_at: string ISO date (optional) - Specific expiration date
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authenticate(request, [API_SCOPES.USERS_WRITE]);
    const { id: userId } = await params;

    // Validate user ID format
    const idValidation = validateUUID(userId);
    if (!idValidation.isValid) {
      return apiError(request, 'INVALID_INPUT', 'Invalid user ID format');
    }

    // Parse and validate request body
    const body = await parseJsonBody<Record<string, unknown>>(request);
    const options = accessLicenseSchema.safeParse(body);
    if (!options.success) return apiError(request, 'VALIDATION_ERROR', 'Invalid license options');
    const sanitizedData = sanitizeGrantAccessData(body);

    const validation = validateGrantAccess(sanitizedData);
    if (!validation.isValid) {
      throw new ApiValidationError('Validation failed', {
        _errors: validation.errors,
      });
    }

    const productId = sanitizedData.product_id as string;
    const adminClient = auth.supabase;

    // Check if product exists and is active
    const { data: product, error: productError } = await adminClient
      .from('products')
      .select('id, name, is_active, is_bundle, issue_license_on_purchase')
      .eq('id', productId)
      .single();

    if (productError || !product) {
      return apiError(request, 'NOT_FOUND', 'Product not found');
    }

    if (!product.is_active) {
      return apiError(request, 'VALIDATION_ERROR', 'Cannot grant access to inactive product');
    }

    const licenseAllowed = canManageAccessLicense(auth.scopes);
    const issueLicense = product.issue_license_on_purchase && options.data.issue_license && licenseAllowed;
    const licenseWarning = product.issue_license_on_purchase && options.data.issue_license && !licenseAllowed
      ? 'License not issued: licenses:write scope required' : null;

    // Check if user already has access
    const { data: existingAccess, error: existingError } = await adminClient
      .from('user_product_access')
      .select('*')
      .eq('user_id', userId)
      .eq('product_id', productId)
      .maybeSingle();

    if (existingError && existingError.code !== 'PGRST116') {
      console.error('Error checking existing access:', existingError);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to check existing access');
    }

    if (existingAccess && !(issueLicense && existingAccess.license_requested)) {
      return apiError(request, 'ALREADY_EXISTS', 'User already has access to this product');
    }

    // Build access data
    const accessData: {
      user_id: string;
      product_id: string;
      created_at: string;
      access_duration_days?: number;
      access_expires_at?: string;
    } = {
      user_id: userId,
      product_id: productId,
      created_at: new Date().toISOString(),
    };

    // Handle duration/expiration: the same term rules as changing an access end.
    const requested = sanitizedData.access_duration_days
      ? { durationDays: sanitizedData.access_duration_days as number }
      : sanitizedData.access_expires_at ? { end: sanitizedData.access_expires_at as string } : null;
    if (requested) {
      const term = accessTerm({ ...requested, grantedAt: existingAccess?.access_granted_at });
      if (!term.ok) return apiError(request, 'VALIDATION_ERROR', term.error);
      accessData.access_expires_at = term.expires;
      if (term.duration !== null) accessData.access_duration_days = term.duration;
    }

    // Grant access. A repeated grant only retries a pending license, except after its license was revoked
    // by hand: then it sets the requested end and issues a new license (the revoked one stays revoked).
    const regrant = existingAccess ? await grantLicenseWasRevoked(adminClient, existingAccess.id) : false;
    const { data: newAccess, error: accessError } = !existingAccess
      ? await mutateAccess(adminClient, 'grant', userId, accessActor(auth),
        { access_duration_days: accessData.access_duration_days ?? null, access_expires_at: accessData.access_expires_at ?? null, issue_license: issueLicense }, undefined, productId).single()
      : regrant
        ? await updateGrantAccess(adminClient, { userId, accessId: existingAccess.id, actor: accessActor(auth),
          values: { access_expires_at: accessData.access_expires_at ?? null, access_duration_days: accessData.access_duration_days ?? null } })
        : { data: existingAccess, error: null };

    const conflict = grantAccessConflict(accessError);
    if (conflict) return jsonResponse({ error: conflict }, request, 409);
    if (accessError) {
      // Check for foreign key violation (user doesn't exist)
      if (accessError.code === '23503') {
        return apiError(request, 'NOT_FOUND', 'User not found');
      }
      console.error('Error granting access:', accessError);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to grant access');
    }

    const failedComponents = existingAccess || !product.is_bundle ? [] : await failedBundleComponents(adminClient, productId, newAccess.id);

    let license = null;
    if (issueLicense) {
      const issued = await issueAccessLicense(adminClient, {
        userId, productId, accessId: newAccess.id, actorUserId: auth.admin.userId,
        source: 'api', origin: new URL(request.url).origin, license: options.data.license,
      });
      if (!issued.ok) return jsonResponse({ error: { code: 'LICENSE_ISSUANCE_FAILED', message: issued.error }, access: newAccess, fieldErrors: issued.fieldErrors }, request, issued.status);
      license = { id: issued.license.id, status: 'issued', email_sent: issued.license.emailSent, email_pending: issued.license.emailPending, email_retry_at: issued.license.emailRetryAt, email_pending_reason: issued.license.emailPendingReason };
    }

    return jsonResponse(
      successResponse({
        license,
        license_warning: licenseWarning,
        id: newAccess.id,
        user_id: userId,
        product_id: newAccess.product_id,
        product_name: product.name,
        granted_at: newAccess.created_at,
        expires_at: newAccess.access_expires_at,
        duration_days: newAccess.access_duration_days,
        failed_components: failedComponents,
      }),
      request,
      201
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  return revokeUserAccess(request, (await params).id);
}
