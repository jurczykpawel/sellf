/**
 * Users API v1 - Individual Access Management
 *
 * GET /api/v1/users/:id/access/:accessId - Get access details
 * PATCH /api/v1/users/:id/access/:accessId - Extend/modify access
 * DELETE /api/v1/users/:id/access/:accessId - Revoke access
 */

import { NextRequest } from 'next/server';
import { revokeUserAccess } from '@/lib/license-keys/revoke-access';
import { grantAccessConflict, updateGrantAccess } from '@/lib/license-keys/access';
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
import { grantTermDays, validateAccessExpiry } from '@/lib/validations/access';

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
      .select('id, access_expires_at, created_at')
      .eq('id', accessId)
      .eq('user_id', userId)
      .single();

    if (checkError || !existingAccess) {
      return apiError(request, 'NOT_FOUND', 'Access entry not found');
    }

    // Parse request body
    const body = await parseJsonBody<Record<string, unknown>>(request);

    // Build update data
    const updateData: Record<string, string | number | null> = {};

    if (body.extend_days !== undefined) {
      if (typeof body.extend_days !== 'number' || !Number.isInteger(body.extend_days)) {
        return apiError(request, 'VALIDATION_ERROR', 'extend_days must be an integer');
      }
      const extendDays = body.extend_days as number;
      if (extendDays < 1 || extendDays > 3650) {
        return apiError(request, 'VALIDATION_ERROR', 'extend_days must be between 1 and 3650');
      }

      // Extend from current expiration or from now
      const baseDate = existingAccess.access_expires_at
        ? new Date(existingAccess.access_expires_at)
        : new Date();

      // If already expired, extend from now
      if (baseDate < new Date()) {
        baseDate.setTime(Date.now());
      }

      baseDate.setDate(baseDate.getDate() + extendDays);
      const tooFar = validateAccessExpiry(baseDate.toISOString()).errors[0];
      if (tooFar) return apiError(request, 'VALIDATION_ERROR', `extend_days: ${tooFar}`);
      updateData.access_expires_at = baseDate.toISOString();
      updateData.access_duration_days = grantTermDays(existingAccess.created_at, updateData.access_expires_at);
    } else if (body.access_expires_at !== undefined) {
      if (typeof body.access_expires_at !== 'string') {
        return apiError(request, 'VALIDATION_ERROR', 'access_expires_at must be an ISO date string');
      }
      const expiresAt = new Date(body.access_expires_at);
      if (isNaN(expiresAt.getTime())) {
        return apiError(request, 'VALIDATION_ERROR', 'Invalid access_expires_at format');
      }
      const dateError = validateAccessExpiry(expiresAt.toISOString()).errors[0];
      if (dateError) return apiError(request, 'VALIDATION_ERROR', `access_expires_at: ${dateError}`);
      updateData.access_expires_at = expiresAt.toISOString();
      updateData.access_duration_days = grantTermDays(existingAccess.created_at, updateData.access_expires_at);
    } else if (body.access_duration_days !== undefined) {
      if (typeof body.access_duration_days !== 'number' || !Number.isInteger(body.access_duration_days)) {
        return apiError(request, 'VALIDATION_ERROR', 'access_duration_days must be an integer');
      }
      const durationDays = body.access_duration_days as number;
      if (durationDays < 1 || durationDays > 3650) {
        return apiError(request, 'VALIDATION_ERROR', 'access_duration_days must be between 1 and 3650');
      }
      updateData.access_duration_days = durationDays;
      const expirationDate = new Date();
      expirationDate.setDate(expirationDate.getDate() + durationDays);
      updateData.access_expires_at = expirationDate.toISOString();
    }

    if (Object.keys(updateData).length === 0) {
      return apiError(request, 'VALIDATION_ERROR', 'No valid update fields provided');
    }

    // Update access; the license the grant carries follows the new end in the same transaction.
    const { error: updateError } = await updateGrantAccess(adminClient, {
      userId, accessId, actor: accessActor(auth),
      values: { access_expires_at: updateData.access_expires_at as string, ...('access_duration_days' in updateData ? { access_duration_days: updateData.access_duration_days as number } : {}) },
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
