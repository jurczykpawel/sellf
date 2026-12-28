/**
 * Products Hook for v1 API
 *
 * Provides a consistent interface for products operations,
 * translating between the v1 API cursor pagination and the
 * frontend's offset-based pagination UI.
 */

import { useState, useCallback, useRef } from 'react';
import { useLatestRequest } from '@/hooks/useLatestRequest';
import type { Product } from '@/types';
import { api, ApiError, isExpectedApiError } from '@/lib/api/client';

interface UseProductsParams {
  page?: number;
  limit?: number;
  search?: string;
  status?: ProductStatusFilter;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

interface UseProductsResult {
  products: Product[];
  loading: boolean;
  error: string | null;
  pagination: {
    currentPage: number;
    totalPages: number;
    totalItems: number;
    hasMore: boolean;
  };
  fetchProducts: () => Promise<void>;
  createProduct: (data: ProductCreateData) => Promise<SavedProduct>;
  updateProduct: (id: string, data: ProductUpdateData) => Promise<SavedProduct>;
  restoreProduct: (id: string) => Promise<void>;
  toggleStatus: (id: string, currentStatus: boolean) => Promise<void>;
  toggleFeatured: (id: string, currentFeatured: boolean) => Promise<void>;
  toggleListed: (id: string, currentListed: boolean) => Promise<void>;
}

interface ProductCreateData {
  name: string;
  slug?: string;
  description?: string;
  price: number;
  currency?: string;
  is_active?: boolean;
  is_featured?: boolean;
  is_listed?: boolean;
  icon?: string | null;
  content_delivery_type?: string;
  content_config?: Record<string, unknown>;
  email_config?: Record<string, unknown>;
  access_duration_type?: string;
  access_duration_days?: number | null;
  // OTO fields
  oto_enabled?: boolean;
  oto_product_id?: string | null;
  oto_discount_type?: string | null;
  oto_discount_value?: number | null;
  oto_duration_minutes?: number | null;
  // Downsell branch (sibling to OTO; persisted on the same oto_offers row)
  oto_downsell_product_id?: string | null;
  oto_downsell_discount_type?: string | null;
  oto_downsell_discount_value?: number | null;
  oto_downsell_duration_minutes?: number | null;
}

/** A saved product; `_warnings` lists parts that were not written (categories, tags, OTO offer). */
export type SavedProduct = Product & { _warnings?: string[] };

/** Keeps the product saved and reports a failed OTO write next to the API's own warnings. */
function withOtoWarning(product: SavedProduct, failed: boolean): SavedProduct {
  return failed ? { ...product, _warnings: [...(product._warnings ?? []), 'failed to save the one-time offer'] } : product;
}

type OtoFields = Pick<ProductCreateData, 'oto_product_id' | 'oto_discount_type' | 'oto_discount_value' | 'oto_duration_minutes'
  | 'oto_downsell_product_id' | 'oto_downsell_discount_type' | 'oto_downsell_discount_value' | 'oto_downsell_duration_minutes'>;

/** Body of PUT /products/:id/oto; only unset values take the defaults (a zero discount stays zero). */
function otoPayload(fields: OtoFields) {
  return {
    oto_product_id: fields.oto_product_id,
    discount_type: fields.oto_discount_type || 'percentage',
    discount_value: fields.oto_discount_value ?? 20,
    duration_minutes: fields.oto_duration_minutes ?? 15,
    downsell_product_id: fields.oto_downsell_product_id || null,
    downsell_discount_type: fields.oto_downsell_discount_type || null,
    downsell_discount_value: fields.oto_downsell_discount_value ?? null,
    downsell_duration_minutes: fields.oto_downsell_duration_minutes ?? null,
  };
}

/** `expected_updated_at`: the version the editor loaded; the API refuses the save when the product changed since. */
type ProductUpdateData = Partial<ProductCreateData> & { expected_updated_at?: string };

/**
 * Hook for products CRUD operations using v1 API
 */
/** `archived` lists only archived products; the other filters never include them. */
export type ProductStatusFilter = 'all' | 'active' | 'inactive' | 'archived';

export function useProducts(params: UseProductsParams = {}): UseProductsResult {
  const {
    page = 1,
    limit = 10,
    search = '',
    status = 'all',
    sortBy = 'created_at',
    sortOrder = 'desc',
  } = params;

  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pagination, setPagination] = useState({
    currentPage: 1,
    totalPages: 1,
    totalItems: 0,
    hasMore: false,
  });

  // Maps page number → cursor to use when fetching that page.
  // Page 1 always uses no cursor (null). Populated as pages are visited.
  const cursorMapRef = useRef<Map<number, string | null>>(new Map([[1, null]]));
  // Detects filter changes so the cursor map can be reset.
  const prevFilterKeyRef = useRef<string>('');

  /**
   * Fetch products from v1 API with cursor-based pagination.
   *
   * Translates the offset-based page param into the correct cursor by
   * tracking next_cursor values as pages are visited sequentially.
   */
  const beginRequest = useLatestRequest(JSON.stringify([page, limit, search, status, sortBy, sortOrder]));
  const fetchProducts = useCallback(async () => {
    const isCurrent = beginRequest();
    if (!isCurrent()) return;
    setLoading(true);
    setError(null);

    try {
      // Reset cursor map when filters change so stale cursors aren't reused.
      const filterKey = `${search}|${status}|${sortBy}|${sortOrder}|${limit}`;
      if (filterKey !== prevFilterKeyRef.current) {
        cursorMapRef.current = new Map([[1, null]]);
        prevFilterKeyRef.current = filterKey;
      }

      const cursor = cursorMapRef.current.get(page) ?? null;

      const response = await api.list<Product>('products', {
        limit,
        search: search || undefined,
        status: status === 'all' ? undefined : status,
        sort_by: sortBy,
        sort_order: sortOrder,
        cursor: cursor || undefined,
      });

      if (!isCurrent()) return;

      const allProducts = response.data;
      const hasMore = response.pagination?.has_more ?? allProducts.length > limit;
      const pageProducts = allProducts;

      // Store cursor for the next page so forward navigation works.
      const nextCursor = response.pagination?.next_cursor;
      if (nextCursor) {
        cursorMapRef.current.set(page + 1, nextCursor);
      }

      const total = response.pagination?.total;
      const totalPages = total
        ? Math.ceil(total / limit)
        : hasMore ? page + 1 : page;

      setProducts(pageProducts);
      setPagination({
        currentPage: page,
        totalPages,
        totalItems: total ?? 0,
        hasMore,
      });
    } catch (err) {
      if (!isCurrent() || isExpectedApiError(err)) return;
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Failed to load products. Please try again later.');
      }
      setProducts([]);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [page, limit, search, status, sortBy, sortOrder, beginRequest]);

  /**
   * Create a new product
   */
  const createProduct = useCallback(async (data: ProductCreateData): Promise<SavedProduct> => {
    // Extract OTO fields - they're handled separately. ux_product_type is
    // form-only UX state; the API doesn't accept it.
    const {
      oto_enabled, oto_product_id, oto_discount_type, oto_discount_value, oto_duration_minutes,
      oto_downsell_product_id, oto_downsell_discount_type, oto_downsell_discount_value, oto_downsell_duration_minutes,
      ux_product_type: _uxTypeCreate,
      ...productData
    } = data as ProductCreateData & { ux_product_type?: unknown };
    void _uxTypeCreate;

    // Create the product
    const product = await api.create<SavedProduct>('products', productData);

    // If OTO is enabled, save OTO configuration using v1 API
    let otoFailed = false;
    if (oto_enabled && oto_product_id && product.id) {
      try {
        await api.putCustom(`products/${product.id}/oto`, otoPayload({
          oto_product_id, oto_discount_type, oto_discount_value, oto_duration_minutes,
          oto_downsell_product_id, oto_downsell_discount_type, oto_downsell_discount_value, oto_downsell_duration_minutes,
        }));
      } catch (otoErr) {
        console.error('Failed to save OTO configuration:', otoErr);
        // The product was created; the caller reports the offer as not saved.
        otoFailed = true;
      }
    }

    return withOtoWarning(product, otoFailed);
  }, []);

  /**
   * Update an existing product
   */
  const updateProduct = useCallback(async (id: string, data: ProductUpdateData): Promise<SavedProduct> => {
    // Extract OTO fields - they're handled separately. ux_product_type is
    // form-only UX state; the API doesn't accept it.
    const {
      oto_enabled, oto_product_id, oto_discount_type, oto_discount_value, oto_duration_minutes,
      oto_downsell_product_id, oto_downsell_discount_type, oto_downsell_discount_value, oto_downsell_duration_minutes,
      ux_product_type: _uxTypeUpdate,
      ...productData
    } = data as ProductUpdateData & { ux_product_type?: unknown };
    void _uxTypeUpdate;

    // Update the product
    const product = await api.update<SavedProduct>('products', id, productData);

    // Save OTO configuration using v1 API (create/update/delete)
    let otoFailed = false;
    try {
      if (oto_enabled && oto_product_id) {
        // Create or update OTO
        await api.putCustom(`products/${id}/oto`, otoPayload({
          oto_product_id, oto_discount_type, oto_discount_value, oto_duration_minutes,
          oto_downsell_product_id, oto_downsell_discount_type, oto_downsell_discount_value, oto_downsell_duration_minutes,
        }));
      } else {
        // Delete OTO configuration
        await api.deleteCustom(`products/${id}/oto`);
      }
    } catch (otoErr) {
      console.error('Failed to save OTO configuration:', otoErr);
      // The product was updated; the caller reports the offer as not saved.
      otoFailed = true;
    }

    return withOtoWarning(product, otoFailed);
  }, []);

  /**
   * Delete a product
   */
  /**
   * Restore an archived product (it stays inactive)
   */
  const restoreProduct = useCallback(async (id: string): Promise<void> => {
    await api.postCustom(`products/${id}/restore`);
  }, []);

  /**
   * Toggle product active status
   */
  const toggleStatus = useCallback(async (id: string, currentStatus: boolean): Promise<void> => {
    await api.update<Product>('products', id, { is_active: !currentStatus });
  }, []);

  /**
   * Toggle product featured status
   */
  const toggleFeatured = useCallback(async (id: string, currentFeatured: boolean): Promise<void> => {
    await api.update<Product>('products', id, { is_featured: !currentFeatured });
  }, []);

  /**
   * Toggle product listed status (visible on store page)
   */
  const toggleListed = useCallback(async (id: string, currentListed: boolean): Promise<void> => {
    await api.update<Product>('products', id, { is_listed: !currentListed });
  }, []);

  return {
    products,
    loading,
    error,
    pagination,
    fetchProducts,
    createProduct,
    updateProduct,
    restoreProduct,
    toggleStatus,
    toggleFeatured,
    toggleListed,
  };
}

/**
 * Fetches every product for dropdown/picker UIs and flat management tables
 * with no paging of their own (webhook product scoping, variant group
 * membership, order bumps, coupon product restrictions, the OTO/downsell
 * pickers, access-grant pickers), following the v1 API's cursor pagination
 * until it reports no more pages.
 *
 * The API caps each page at `MAX_LIMIT` (100) regardless of the requested
 * `limit`, so a single request silently truncates any catalogue larger than
 * that — a seller with more than ~100 products would see products missing
 * from these pickers with no indication anything was cut off. `api.listAll`
 * follows `next_cursor`/`has_more` until the API reports no more pages,
 * keeping the existing "full list, then filter client-side" UX correct at
 * any catalogue size (up to its own safety ceiling).
 */
export async function fetchAllProductsForDropdown(status: 'all' | 'active'): Promise<Product[]> {
  const { data, truncated } = await api.listAll<Product>('products', {
    status: status === 'all' ? undefined : status,
    sort_by: 'name',
    sort_order: 'asc',
  });

  if (truncated) {
    console.warn('[fetchAllProductsForDropdown] Product list truncated at the safety ceiling; not every product was loaded.');
  }

  return data;
}

/**
 * Hook for fetching products dropdown (simple list for selects)
 */
export function useProductsDropdown(status: 'all' | 'active' = 'active') {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchProducts = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      setProducts(await fetchAllProductsForDropdown(status));
    } catch (err) {
      if (isExpectedApiError(err)) return;
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Failed to load products');
      }
      setProducts([]);
    } finally {
      setLoading(false);
    }
  }, [status]);

  return { products, loading, error, fetchProducts };
}
