/**
 * Products API v1 - Single Product Operations
 *
 * GET /api/v1/products/:id - Get product by ID
 * PATCH /api/v1/products/:id - Update product
 * DELETE /api/v1/products/:id - Delete product (archives it when it has orders)
 */

import { NextRequest } from 'next/server';
import { checkoutProfileErrors } from '@/lib/checkout-modules/product-validation';
import { invalidatePublicProducts } from '@/lib/storefront-templates/invalidation';
import {
  handleCorsPreFlight,
  jsonResponse,
  noContentResponse,
  apiError,
  authenticate,
  handleApiError,
  parseJsonBody,
  ApiValidationError,
  successResponse,
  API_SCOPES,
  parseEmbed,
  buildProductSelect,
  transformEmbeddedRelations,
} from '@/lib/api';
import { z } from 'zod';
import {
  validateProductId,
  validateUpdateProduct,
  hasInvalidPricePresets,
  validateWholeAmounts,
  WHOLE_AMOUNT_FIELDS,
  PRODUCT_API_FIELDS,
  salePriceTooHigh,
  SALE_PRICE_TOO_HIGH,
  SALE_PRICE_RULE_FIELDS,
} from '@/lib/validations/product';
import { productVersionError, staleProductResponse } from '@/lib/api/product-version';
import { courseSaveErrors } from '@/lib/course/api';
import { flattenCourse } from '@/lib/course/apply';
import { guardBuyerRedirect } from '@/lib/api/redirect-guard';
import { assertManagedProductSellable, productConstraintMessage } from '@/lib/api/managed-product-guard';
import { mapApiInputToProductRow, mergedRenewal, parseProductRelations, productInputErrors, SLUG_TAKEN_DETAILS } from '@/lib/api/dto/product';
import { ARCHIVED_BUNDLE_DETAILS, ARCHIVED_BUNDLE_MESSAGE, BundleArchivedError, bundleComponentError, upsertBundleItems } from '@/lib/services/bundle-items';
import { assertProductTermsExist } from '@/lib/services/product-term-links';
import { accessActor } from '@/lib/services/business-events';
import { hasProductBeenSold } from '@/lib/validations/product-type-guard';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreFlight(request);
}

/**
 * GET /api/v1/products/:id
 *
 * Retrieve a single product by ID.
 * Includes product categories if any.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { supabase } = await authenticate(request, [API_SCOPES.PRODUCTS_READ]);
    const { id } = await params;

    // Validate ID format
    const idValidation = validateProductId(id);
    if (!idValidation.isValid) {
      return apiError(request, 'INVALID_INPUT', 'Invalid product ID format');
    }

    const embedParam = request.nextUrl.searchParams.get('embed') ?? 'categories,tags';
    const embed = parseEmbed(embedParam);
    const selectFields = buildProductSelect(PRODUCT_API_FIELDS, embed);

    const { data: product, error } = await supabase
      .from('products')
      .select(selectFields)
      .eq('id', id)
      .single();

    if (error) {
      if (error.code === 'PGRST116') return apiError(request, 'NOT_FOUND', 'Product not found');
      console.error('[products.GET]', error);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch product');
    }

    const result = transformEmbeddedRelations(product as unknown as Record<string, unknown>);
    return jsonResponse(successResponse(result), request);
  } catch (error) {
    return handleApiError(error, request);
  }
}

/**
 * PATCH /api/v1/products/:id
 *
 * Update a product. Only provided fields will be updated.
 *
 * Request body:
 * - name: string (optional)
 * - slug: string (optional)
 * - description: string (optional)
 * - price: number (optional)
 * - currency: string (optional)
 * - is_active: boolean (optional)
 * - is_featured: boolean (optional)
 * - icon: string (optional)
 * - content_delivery_type: string (optional)
 * - content_config: object (optional)
 * - available_from: string ISO date (optional)
 * - available_until: string ISO date (optional)
 * - auto_grant_duration_days: number (optional)
 * - categories: string[] (optional, replaces existing categories)
 * - tags: string[] (optional, replace-semantics — replaces all existing tags)
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authenticate(request, [API_SCOPES.PRODUCTS_WRITE]);
    const { supabase, admin } = auth;
    const { id } = await params;

    // Validate ID format
    const idValidation = validateProductId(id);
    if (!idValidation.isValid) {
      return apiError(request, 'INVALID_INPUT', 'Invalid product ID format');
    }

    // Parse request body
    const body = await parseJsonBody<Record<string, unknown>>(request);

    // Archive state has its own operations (they check sales history and bundles); a status
    // field here would otherwise be dropped without effect.
    if ('status' in body) {
      return apiError(request, 'INVALID_INPUT', 'status cannot be changed here: archive with DELETE /api/v1/products/{id}, return with POST /api/v1/products/{id}/restore');
    }

    // Categories, tags and bundle components are stored separately from the product columns.
    const parsedBody = parseProductRelations(body);
    if ('errors' in parsedBody) throw new ApiValidationError('Validation failed', parsedBody.errors);
    const { productData: productDataRaw, relations: { categories, tags } } = parsedBody;
    let { bundleItemIds } = parsedBody.relations;

    let sanitizedData: Record<string, unknown>;
    try {
      sanitizedData = mapApiInputToProductRow(productDataRaw, 'update');
    } catch (err) {
      if (err instanceof z.ZodError) {
        throw new ApiValidationError('Validation failed', productInputErrors(err));
      }
      throw err;
    }

    const validation = validateUpdateProduct(sanitizedData);
    if (!validation.isValid) {
      throw new ApiValidationError('Validation failed', {
        _errors: validation.errors,
      });
    }
    await assertProductTermsExist(supabase, { categories, tags });

    // Zero-decimal currencies (JPY, KRW, VND...) need whole prices. Check the MERGED row, so a
    // price-only PATCH is validated against the stored currency and a currency-only PATCH against
    // the stored prices.
    if (WHOLE_AMOUNT_FIELDS.some((field) => sanitizedData[field] !== undefined) || sanitizedData.currency !== undefined || sanitizedData.sessions !== undefined) {
      const { data: stored, error: storedError } = await supabase
        .from('products')
        .select(['currency', ...WHOLE_AMOUNT_FIELDS, 'sessions:product_sessions(tiers:product_price_tiers(price))'].join(', '))
        .eq('id', id)
        .maybeSingle();
      if (storedError) {
        console.error('[products.PATCH]', storedError);
        return apiError(request, 'INTERNAL_ERROR', 'Failed to validate prices');
      }
      if (stored) {
        const merged = { ...(stored as unknown as Record<string, unknown>), ...sanitizedData };
        const wholeErrors = validateWholeAmounts(merged, merged.currency);
        if (wholeErrors.length > 0) {
          throw new ApiValidationError('Validation failed', { _errors: wholeErrors });
        }
      }
    }

    // If slug is being changed, check uniqueness
    if (sanitizedData.slug) {
      const { data: existingProduct, error: slugCheckError } = await supabase
        .from('products')
        .select('id')
        .eq('slug', sanitizedData.slug)
        .neq('id', id)
        .maybeSingle();

      if (slugCheckError) {
        console.error('[products.PATCH]', slugCheckError);
        return apiError(request, 'INTERNAL_ERROR', 'Failed to validate slug');
      }

      if (existingProduct) {
        return apiError(request, 'ALREADY_EXISTS', 'A product with this slug already exists', SLUG_TAKEN_DETAILS);
      }
    }

    // Check product exists before update
    const { data: existingCheck, error: existsError } = await supabase
      .from('products')
      .select('id, price, embed_enabled, event_mode, product_type, is_bundle, is_active, checkout_profile, checkout_template, allow_custom_price, issue_license_on_purchase, currency, custom_price_min, custom_price_presets, show_price_presets, archived_at, success_redirect_url, pass_params_to_redirect, sales_mode, price_includes_vat, vat_rate, sale_price, sale_price_until, sale_quantity_limit, sale_quantity_sold, auto_grant_duration_days, renewal_enabled, renewal_price, renewal_duration_days, content_config, content_delivery_type, updated_at')
      .eq('id', id)
      .single();

    if (existsError || !existingCheck) {
      return apiError(request, 'NOT_FOUND', 'Product not found');
    }

    guardBuyerRedirect(sanitizedData, existingCheck, auth.scopes);
    const renewal = mergedRenewal.safeParse({ ...existingCheck, ...sanitizedData });
    if (!renewal.success) {
      if (sanitizedData.expected_updated_at && sanitizedData.expected_updated_at !== existingCheck.updated_at) {
        return staleProductResponse(request, supabase, id);
      }
      throw new ApiValidationError('Validation failed', productInputErrors(renewal.error));
    }
    const courseErrors = courseSaveErrors(sanitizedData, existingCheck);
    if (courseErrors) throw new ApiValidationError('Validation failed', courseErrors);
    if (sanitizedData.content_config) sanitizedData.content_config = flattenCourse(sanitizedData.content_config);

    // An archived bundle keeps its composition. Resending the saved set (the panel form
    // always sends it) is a no-op; any change is refused before writing other fields.
    if (bundleItemIds !== undefined && existingCheck.archived_at) {
      const { data: savedItems, error: savedError } = await supabase
        .from('bundle_items')
        .select('component_product_id')
        .eq('bundle_product_id', id)
        .order('display_order');
      if (savedError) {
        console.error('[products.PATCH archived bundle]', savedError);
        return apiError(request, 'INTERNAL_ERROR', 'Failed to validate bundle components');
      }
      const saved = (savedItems ?? []).map((row: { component_product_id: string }) => row.component_product_id);
      const incoming = bundleItemIds;
      const unchanged = saved.length === incoming.length && saved.every((value, index) => value === incoming[index]);
      if (!unchanged) return apiError(request, 'CONFLICT', ARCHIVED_BUNDLE_MESSAGE, ARCHIVED_BUNDLE_DETAILS);
      bundleItemIds = undefined;
    }

    const presetFields = ['allow_custom_price', 'show_price_presets', 'custom_price_min', 'custom_price_presets', 'currency'];
    if (presetFields.some(field => sanitizedData[field] !== undefined)
      && hasInvalidPricePresets({ ...existingCheck, ...sanitizedData })) {
      throw new ApiValidationError('Validation failed', {
        custom_price_presets: ['Each visible preset must meet the product and currency payment minimums'],
      });
    }

    if (SALE_PRICE_RULE_FIELDS.some(field => sanitizedData[field] !== undefined)
      && salePriceTooHigh({ ...existingCheck, ...sanitizedData })) {
      throw new ApiValidationError('Validation failed', { sale_price: [SALE_PRICE_TOO_HIGH] });
    }

    const profileErrors = await checkoutProfileErrors({ ...existingCheck, ...sanitizedData });
    if (profileErrors.length) throw new ApiValidationError('Validation failed', { _errors: profileErrors });

    // Only a PATCH that touches the rule is checked, so a product saved earlier in a bad state
    // can still be renamed or disabled.
    const managedFields = ['sales_mode', 'product_type', 'allow_custom_price', 'event_mode', 'price_includes_vat', 'vat_rate', 'checkout_profile'];
    if (managedFields.some(field => sanitizedData[field] !== undefined)) {
      await assertManagedProductSellable({ ...existingCheck, ...sanitizedData });
    }

    // Server-side empty-bundle guard (mirrors the client PublishChecklist): if the
    // effective post-update state is an ACTIVE bundle, it must have >= 1 component.
    // Effective is_bundle/is_active fall back to the existing row when not in the patch;
    // the component count is the incoming bundleItemIds when provided, else the current
    // number of bundle_items rows.
    {
      const effIsBundle =
        typeof sanitizedData.is_bundle === 'boolean'
          ? sanitizedData.is_bundle
          : existingCheck.is_bundle === true;
      const effIsActive =
        typeof sanitizedData.is_active === 'boolean'
          ? sanitizedData.is_active
          : existingCheck.is_active === true;
      if (effIsBundle && effIsActive) {
        let componentCount: number;
        if (bundleItemIds !== undefined) {
          componentCount = bundleItemIds.length;
        } else {
          const { count, error: countError } = await supabase
            .from('bundle_items')
            .select('id', { count: 'exact', head: true })
            .eq('bundle_product_id', id);
          if (countError) {
            console.error('[products.PATCH bundle guard]', countError);
            return apiError(request, 'INTERNAL_ERROR', 'Failed to validate bundle components');
          }
          componentCount = count ?? 0;
        }
        if (componentCount < 1) {
          throw new ApiValidationError('Validation failed', {
            _errors: ['An active bundle must have at least one component (bundleItemIds)'],
          });
        }
      }
    }

    // forbid product_type changes once a product has any sale, access
    // grant, or subscription. Existing receipts/access rows would silently
    // misrepresent what was delivered to the customer.
    if (
      typeof sanitizedData.product_type === 'string' &&
      sanitizedData.product_type !== existingCheck.product_type
    ) {
      const sold = await hasProductBeenSold(supabase, id);
      if (sold) {
        throw new ApiValidationError('Validation failed', {
          _errors: [
            'product_type cannot be changed after the product has any payment, access, or subscription record',
          ],
        });
      }
    }

    // Bundle components are persisted when the product is (or is being set to) a bundle.
    const effectiveIsBundle =
      typeof sanitizedData.is_bundle === 'boolean'
        ? sanitizedData.is_bundle
        : existingCheck.is_bundle === true;
    // Fields and a new composition are saved in one transaction that re-checks the archive under the
    // row lock, so a refusal (e.g. the bundle was archived meanwhile) leaves nothing written.
    const saveTogether = effectiveIsBundle && bundleItemIds !== undefined && Object.keys(sanitizedData).length > 0;

    // Update product (only if there are fields to update)
    let product = existingCheck;
    if (Object.keys(sanitizedData).length > 0) {
      const { data: updatedProduct, error: updateError } = await (saveTogether
        ? supabase.rpc('mutate_bundle_product_as', {
          event_actor: { ...accessActor(auth) },
          product_data: sanitizedData,
          p_product_id: id,
          actor_id: admin.userId,
          p_component_ids: bundleItemIds,
        })
        : supabase.rpc('mutate_product_as', {
          event_actor: { ...accessActor(auth) },
          operation_param: 'UPDATE',
          product_data: sanitizedData,
          product_id: id,
          actor_id: admin.userId,
        }))
        .select(PRODUCT_API_FIELDS)
        .single();

      if (updateError) {
        const refused = await productVersionError(request, supabase, id, updateError);
        if (refused) return refused;
        const details = (updateError as { details?: string | null }).details;
        if (details === 'bundle_archived') return apiError(request, 'CONFLICT', ARCHIVED_BUNDLE_MESSAGE, ARCHIVED_BUNDLE_DETAILS);
        const componentError = bundleComponentError(updateError);
        if (componentError) throw componentError;
        if (updateError.code === '23503') return apiError(request, 'CONFLICT', 'Cannot remove reserved sessions or tiers', { code: ['sessions_reserved'] });
        if (updateError.code === 'P0002') return apiError(request, 'NOT_FOUND', 'Product not found');
        const code = (updateError as { code?: string }).code;
        if (code === '23505') {
          return apiError(request, 'ALREADY_EXISTS', 'A product with this slug already exists', SLUG_TAKEN_DETAILS);
        }
        if (code === '23514' && updateError.message.includes('products_archived_not_active')) {
          return apiError(request, 'CONFLICT', 'Restore the product from the archive before activating it', { code: ['product_archived'] });
        }
        if (code === '23514') {
          throw new ApiValidationError('Validation failed', {
            _errors: [productConstraintMessage(updateError.message)],
          });
        }
        console.error('[products.PATCH]', updateError);
        return apiError(request, 'INTERNAL_ERROR', 'Failed to update product');
      }
      product = updatedProduct;
    } else {
      // If no fields to update, fetch the current product
      const { data: currentProduct, error: fetchError } = await supabase
        .from('products')
        .select(PRODUCT_API_FIELDS)
        .eq('id', id)
        .single();

      if (fetchError) {
        console.error('[products.PATCH]', fetchError);
        return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch product');
      }
      product = currentProduct;
    }

    // A composition change without other fields: replace_bundle_items is its own transaction, run
    // before categories and tags so a refusal (e.g. an archived bundle) leaves no relation written.
    // The bundle_items trigger validates each component; an invalid one throws and
    // surfaces as a clean validation error (not a 500).
    if (effectiveIsBundle && bundleItemIds !== undefined && !saveTogether) {
      try {
        await upsertBundleItems(supabase, id, bundleItemIds);
      } catch (bundleErr) {
        if (bundleErr instanceof BundleArchivedError) return apiError(request, 'CONFLICT', ARCHIVED_BUNDLE_MESSAGE, ARCHIVED_BUNDLE_DETAILS);
        if (bundleErr instanceof ApiValidationError) throw bundleErr;
        throw new ApiValidationError('Validation failed', {
          _errors: [bundleErr instanceof Error ? bundleErr.message : 'Failed to persist bundle components'],
        });
      }
    }

    const warnings: string[] = [];

    if (categories !== undefined) {
      const { error: deleteError } = await supabase
        .from('product_categories')
        .delete()
        .eq('product_id', id);

      if (deleteError) {
        console.error('[products.PATCH categories]', deleteError);
        warnings.push('failed to clear existing categories');
      } else if (categories.length > 0) {
        const { error: catError } = await supabase
          .from('product_categories')
          .insert(categories.map((category_id) => ({ product_id: id, category_id })));
        if (catError) {
          console.error('[products.PATCH categories]', catError);
          warnings.push('failed to attach one or more categories');
        }
      }
    }

    if (tags !== undefined) {
      const { error: tagDeleteErr } = await supabase.from('product_tags').delete().eq('product_id', id);
      if (tagDeleteErr) {
        console.error('[products.PATCH tags]', tagDeleteErr);
        warnings.push('failed to clear existing tags');
      } else if (tags.length > 0) {
        const { error: linkErr } = await supabase.from('product_tags').insert(
          tags.map((tag_id) => ({ product_id: id, tag_id })),
        );
        if (linkErr) {
          console.error('[products.PATCH tags]', linkErr);
          warnings.push('failed to attach one or more tags');
        }
      }
    }

    // Re-fetch with categories and tags to match GET response shape
    const embed = parseEmbed('categories,tags');
    const { data: productWithRels, error: refetchErr } = await supabase
      .from('products')
      .select(buildProductSelect(PRODUCT_API_FIELDS, embed))
      .eq('id', id)
      .single();

    if (refetchErr) {
      console.error('[products.PATCH refetch]', refetchErr);
    }

    const refreshedSlug =
      (productWithRels as { slug?: string } | null)?.slug ??
      (product as { slug?: string } | null)?.slug ??
      undefined;

    const baseResult = productWithRels
      ? transformEmbeddedRelations(productWithRels as unknown as Record<string, unknown>)
      : product;
    const result = warnings.length > 0
      ? { ...(baseResult as Record<string, unknown>), _warnings: warnings }
      : baseResult;
    invalidatePublicProducts(id, refreshedSlug, true);
    const status = warnings.length > 0 ? 207 : 200;
    return jsonResponse(successResponse(result), request, status);
  } catch (error) {
    return handleApiError(error, request);
  }
}

/**
 * DELETE /api/v1/products/:id
 *
 * A product without orders, licenses, buyer access or subscriptions is deleted (204).
 * A product with such history is moved to the archive instead (200, `status: "archived"`):
 * it leaves the store and lists, and every record stays.
 * DELETE /api/v1/products/:id?permanent=true deletes an archived product (204); orders,
 * invoices, licenses, ended subscriptions and past reservations are kept with the purchase-time
 * product name, buyer access ends. Active subscriptions or upcoming reservations block it (409).
 * Bundle membership blocks both archiving and deletion (409 with containing bundle names).
 */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authenticate(request, [API_SCOPES.PRODUCTS_WRITE]);
    const { supabase, admin } = auth;
    const { id } = await params;
    const permanent = request.nextUrl.searchParams.get('permanent') === 'true';

    const idValidation = validateProductId(id);
    if (!idValidation.isValid) {
      return apiError(request, 'INVALID_INPUT', 'Invalid product ID format');
    }

    // Need the slug to invalidate the public cache below
    const { data: existingProduct, error: checkError } = await supabase
      .from('products')
      .select('id, slug')
      .eq('id', id)
      .single();

    if (checkError || !existingProduct) {
      return apiError(request, 'NOT_FOUND', 'Product not found');
    }

    const { data, error: removeError } = await supabase.rpc('remove_product_as', {
      event_actor: { ...accessActor(auth) },
      p_product_id: id,
      actor_id: admin.userId,
      p_permanent: permanent,
    });

    if (removeError) {
      if (removeError.code === '2BP01') {
        return apiError(request, 'CONFLICT',
          `This product belongs to bundles: ${removeError.details}. Remove it from these bundles before archiving or deleting it.`);
      }
      if (removeError.code === 'P0002') return apiError(request, 'NOT_FOUND', 'Product not found');
      if (removeError.code === '55000') {
        return apiError(request, 'CONFLICT', 'This product has orders. Archive it first (DELETE without permanent=true).');
      }
      if (removeError.code === '55006') {
        return apiError(request, 'CONFLICT',
          'This product still has active subscriptions or upcoming event reservations, or partner commissions. It stays in the archive.');
      }
      if (removeError.code === '23503') {
        return apiError(request, 'CONFLICT', 'This product is still referenced by other records. It stays in the archive.');
      }
      console.error('[products.DELETE]', removeError);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to delete product');
    }

    invalidatePublicProducts(id, existingProduct.slug, true);
    const result = data as { result: 'archived' | 'deleted'; impact: Record<string, unknown> } | null;
    if (result?.result === 'archived') {
      return jsonResponse(successResponse({ id, status: 'archived', impact: result.impact }), request);
    }
    return noContentResponse(request);
  } catch (error) {
    return handleApiError(error, request);
  }
}
