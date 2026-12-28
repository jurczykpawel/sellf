/**
 * Course of a product
 *
 * GET   /api/v1/products/:id/course - version, sections and short materials
 * PATCH /api/v1/products/:id/course - course operations, saved at once with a version check
 */
import type { NextRequest } from 'next/server';
import {
  API_SCOPES, ApiValidationError, apiError, authenticate, handleApiError, handleCorsPreFlight,
  jsonResponse, parseJsonBody, successResponse,
} from '@/lib/api';
import { productVersionError, staleProductResponse } from '@/lib/api/product-version';
import { courseCounts, courseView, courseWriteSchema } from '@/lib/course/api';
import { applyCourseOps } from '@/lib/course/apply';
import { addIssues, hasCourseLayout, type CourseErrors } from '@/lib/course/schema';
import { accessActor } from '@/lib/services/business-events';
import { invalidatePublicProducts } from '@/lib/storefront-templates/invalidation';
import { validateProductId } from '@/lib/validations/product';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreFlight(request);
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { supabase } = await authenticate(request, [API_SCOPES.PRODUCTS_READ]);
    const { id } = await params;
    if (!validateProductId(id).isValid) return apiError(request, 'INVALID_INPUT', 'Invalid product ID format');

    const { data: product, error } = await supabase.from('products').select('updated_at, content_config').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!product) return apiError(request, 'NOT_FOUND', 'Product not found');
    return jsonResponse(successResponse(courseView(product)), request);
  } catch (error) {
    return handleApiError(error, request);
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authenticate(request, [API_SCOPES.PRODUCTS_WRITE, API_SCOPES.PRODUCTS_READ]);
    const { supabase, admin } = auth;
    const { id } = await params;
    if (!validateProductId(id).isValid) return apiError(request, 'INVALID_INPUT', 'Invalid product ID format');

    const body = courseWriteSchema.safeParse(await parseJsonBody(request));
    if (!body.success) {
      const errors: CourseErrors = {};
      addIssues(errors, body.error.issues);
      throw new ApiValidationError('Invalid course', errors);
    }
    const { expected_updated_at, ops } = body.data;

    const { data: product, error } = await supabase.from('products')
      .select('slug, updated_at, content_config, content_delivery_type').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!product) return apiError(request, 'NOT_FOUND', 'Product not found');

    const result = applyCourseOps(product.content_config, ops);
    if (!result.success) {
      // Operations refused on a newer product (also a resent save) report the conflict, not their own field.
      if (product.updated_at !== expected_updated_at) return staleProductResponse(request, supabase, id);
      throw new ApiValidationError('Invalid course', result.errors);
    }
    if (product.content_delivery_type !== 'content' && hasCourseLayout(result.config)) {
      return apiError(request, 'CONFLICT', 'A course needs content delivery', { reason: ['not_content_delivery'] });
    }

    // The database compares the version under the row lock.
    const { data: saved, error: saveError } = await supabase.rpc('mutate_product_as', {
      event_actor: { ...accessActor(auth) },
      operation_param: 'UPDATE',
      product_data: { content_config: result.config, expected_updated_at },
      product_id: id,
      actor_id: admin.userId,
    }).select('updated_at').single();
    if (saveError) {
      const refused = await productVersionError(request, supabase, id, saveError);
      if (refused) return refused;
      if (saveError.code === 'P0002') return apiError(request, 'NOT_FOUND', 'Product not found');
      throw saveError;
    }

    invalidatePublicProducts(id, product.slug, true);
    return jsonResponse(successResponse({ updated_at: (saved as { updated_at: string }).updated_at, ...courseCounts(result.config) }), request);
  } catch (error) {
    return handleApiError(error, request);
  }
}
