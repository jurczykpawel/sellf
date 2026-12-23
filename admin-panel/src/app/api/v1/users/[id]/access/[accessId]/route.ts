/**
 * Users API v1 - Individual Access Management
 *
 * GET /api/v1/users/:id/access/:accessId - Get access details
 * PATCH /api/v1/users/:id/access/:accessId - Extend/modify access
 * DELETE /api/v1/users/:id/access/:accessId - Revoke access
 */

import { NextRequest } from 'next/server';
import { revokeUserAccess } from '@/lib/license-keys/revoke-access';
import { canManageAccessLicense, grantAccessConflict, grantLicenseEndsElsewhere, updateGrantAccess } from '@/lib/license-keys/access';
import { accessActor } from '@/lib/services/business-events';
import {
  handleCorsPreFlight,
  jsonResponse,
  apiError,
  authenticate,
  handleApiError,
  parseJsonBody,
  successResponse,
  API_SCOPES,
} from '@/lib/api';
import { validateUUID } from '@/lib/validations/product';
import { accessTerm } from '@/lib/validations/access';

interface RouteParams {
  params: Promise<{ id: string; accessId: string }>;
}

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreFlight(request);
}

/**
 * GET /api/v1/users/:id/access/:accessId
 *
 * Get details of a specific access entry.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authenticate(request, [API_SCOPES.USERS_READ]);
    const { id: userId, accessId } = await params;

    // Validate IDs
    const userIdValidation = validateUUID(userId);
    const accessIdValidation = validateUUID(accessId);

    if (!userIdValidation.isValid) {
      return apiError(request, 'INVALID_INPUT', 'Invalid user ID format');
    }
    if (!accessIdValidation.isValid) {
      return apiError(request, 'INVALID_INPUT', 'Invalid access ID format');
    }

    const adminClient = auth.supabase;

    // Get access details
    const { data: access, error } = await adminClient
      .from('user_product_access_detailed')
      .select('*')
      .eq('id', accessId)
      .eq('user_id', userId)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return apiError(request, 'NOT_FOUND', 'Access entry not found');
      }
      console.error('Error fetching access:', error);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch access');
    }

    return jsonResponse(
      successResponse({
        id: access.id,
        user_id: access.user_id,
        product_id: access.product_id,
        product_slug: access.product_slug,
        product_name: access.product_name,
        product_price: access.product_price,
        product_currency: access.product_currency,
        product_icon: access.product_icon,
        product_is_active: access.product_is_active,
        granted_at: access.access_created_at,
        expires_at: access.access_expires_at,
        duration_days: access.access_duration_days,
      }),
      request
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}

/**
 * PATCH /api/v1/users/:id/access/:accessId
 *
 * Extend or modify access expiration.
 *
 * Request body:
 * - extend_days: number (optional) - Add days to current expiration
 * - access_expires_at: string ISO date (optional) - Set specific expiration
 * - access_duration_days: number (optional) - Set duration from now
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authenticate(request, [API_SCOPES.USERS_WRITE]);
    const { id: userId, accessId } = await params;

    // Validate IDs
    const userIdValidation = validateUUID(userId);
    const accessIdValidation = validateUUID(accessId);

    if (!userIdValidation.isValid) {
      return apiError(request, 'INVALID_INPUT', 'Invalid user ID format');
    }
    if (!accessIdValidation.isValid) {
      return apiError(request, 'INVALID_INPUT', 'Invalid access ID format');
    }

    const adminClient = auth.supabase;

    // Check access exists
    const { data: existingAccess, error: checkError } = await adminClient
      .from('user_product_access')
      .select('id, access_expires_at, access_granted_at')
      .eq('id', accessId)
      .eq('user_id', userId)
      .single();

    if (checkError || !existingAccess) {
      return apiError(request, 'NOT_FOUND', 'Access entry not found');
    }

    // Parse request body
    const body = await parseJsonBody<Record<string, unknown>>(request);

    // One definition of the term (ten-year limit, 3650-day column limit) for every way of changing the end.
    const asInteger = (field: string, value: unknown): number | string =>
      typeof value === 'number' && Number.isInteger(value) ? value : `${field} must be an integer`;
    const grantedAt = existingAccess.access_granted_at;
    let term: ReturnType<typeof accessTerm> | null = null;
    if (body.extend_days !== undefined) {
      const days = asInteger('extend_days', body.extend_days);
      if (typeof days === 'string') return apiError(request, 'VALIDATION_ERROR', days);
      term = accessTerm({ extendDays: days, currentEnd: existingAccess.access_expires_at, grantedAt });
    } else if (body.access_expires_at !== undefined) {
      if (typeof body.access_expires_at !== 'string') {
        return apiError(request, 'VALIDATION_ERROR', 'access_expires_at must be an ISO date string');
      }
      term = accessTerm({ end: body.access_expires_at, grantedAt });
    } else if (body.access_duration_days !== undefined) {
      const days = asInteger('access_duration_days', body.access_duration_days);
      if (typeof days === 'string') return apiError(request, 'VALIDATION_ERROR', days);
      term = accessTerm({ durationDays: days });
    }
    if (term && !term.ok) return apiError(request, 'VALIDATION_ERROR', term.error);
    const updateData: Record<string, string | number | null> = term?.ok
      ? { access_expires_at: term.expires, access_duration_days: term.duration }
      : {};

    if (Object.keys(updateData).length === 0) {
      return apiError(request, 'VALIDATION_ERROR', 'No valid update fields provided');
    }

    // The license follows the access only for a key that may manage licenses.
    const keepLicense = !canManageAccessLicense(auth.scopes);
    const licenseKept = keepLicense && await grantLicenseEndsElsewhere(adminClient, accessId, updateData.access_expires_at as string | null);

    // Update access; the license the grant carries follows the new end in the same transaction.
    const { error: updateError } = await updateGrantAccess(adminClient, {
      userId, accessId, actor: accessActor(auth), keepLicense,
      values: { access_expires_at: updateData.access_expires_at as string, ...('access_duration_days' in updateData ? { access_duration_days: updateData.access_duration_days as number | null } : {}) },
    });

    const conflict = grantAccessConflict(updateError);
    if (conflict) return jsonResponse({ error: conflict }, request, 409);
    if (updateError) {
      console.error('Error updating access:', updateError);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to update access');
    }

    // Fetch enriched response from detailed view (matching GET shape)
    const { data: enrichedAccess, error: fetchError } = await adminClient
      .from('user_product_access_detailed')
      .select('*')
      .eq('id', accessId)
      .eq('user_id', userId)
      .single();

    if (fetchError || !enrichedAccess) {
      console.error('Error fetching updated access:', fetchError);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch updated access');
    }

    return jsonResponse(
      successResponse({
        id: enrichedAccess.id,
        user_id: enrichedAccess.user_id,
        product_id: enrichedAccess.product_id,
        product_slug: enrichedAccess.product_slug,
        product_name: enrichedAccess.product_name,
        product_price: enrichedAccess.product_price,
        product_currency: enrichedAccess.product_currency,
        product_icon: enrichedAccess.product_icon,
        product_is_active: enrichedAccess.product_is_active,
        granted_at: enrichedAccess.access_created_at,
        expires_at: enrichedAccess.access_expires_at,
        duration_days: enrichedAccess.access_duration_days,
        ...(licenseKept ? { license_warning: 'License not changed: licenses:write scope required' } : {}),
      }),
      request
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}

/**
 * DELETE /api/v1/users/:id/access/:accessId
 *
 * Revoke user's access to a product.
 */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const { id, accessId } = await params;
  return revokeUserAccess(request, id, accessId);
}
