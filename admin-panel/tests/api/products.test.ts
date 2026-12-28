/**
 * API Integration Tests: Products
 *
 * Migrated from api-v1-products.spec.ts (Playwright → Vitest)
 * Tests cursor-based pagination, CRUD operations, and error handling.
 *
 * Run: npm run test:api (requires dev server running)
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { makeLegacySubscriptionComponent } from '../helpers/legacy-bundle';
import { get, post, patch, del, testData, cleanup, deleteTestApiKey, API_URL, supabaseAdmin } from './setup';

interface Product {
  id: string;
  name: string;
  slug: string;
  price: number;
  currency: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
}

interface ApiResponse<T> {
  data?: T;
  error?: { code: string; message: string };
  pagination?: { cursor: string | null; next_cursor: string | null; has_more: boolean; limit: number };
}

// Helper to create unique slug
const uniqueSlug = () => `test-product-${Date.now()}-${Math.random().toString(36).substring(7)}`;

describe('Products API v1', () => {
  const createdProductIds: string[] = [];

  afterAll(async () => {
    await cleanup({ products: createdProductIds });
    await deleteTestApiKey();
  });

  describe('Authentication', () => {
    it('should return 401 for unauthenticated requests', async () => {
      const response = await fetch(`${API_URL}/api/v1/products`);
      const body = await response.json();

      expect(response.status).toBe(401);
      expect(body.error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('GET /api/v1/products', () => {
    it('should return products list with pagination', async () => {
      const { status, data } = await get<ApiResponse<Product[]>>('/api/v1/products');

      expect(status).toBe(200);
      expect(data).toHaveProperty('data');
      expect(data).toHaveProperty('pagination');
      expect(Array.isArray(data.data)).toBe(true);
      expect(data.pagination).toHaveProperty('next_cursor');
      expect(data.pagination).toHaveProperty('has_more');
      expect(data.pagination).toHaveProperty('limit');
    });

    it('should respect limit parameter', async () => {
      const { status, data } = await get<ApiResponse<Product[]>>('/api/v1/products?limit=5');

      expect(status).toBe(200);
      expect(data.pagination?.limit).toBe(5);
      expect(data.data!.length).toBeLessThanOrEqual(5);
    });

    it('should filter by status=active', async () => {
      const { status, data } = await get<ApiResponse<Product[]>>('/api/v1/products?status=active');

      expect(status).toBe(200);
      for (const product of data.data!) {
        expect(product.is_active).toBe(true);
      }
    });

    it('should filter by status=inactive', async () => {
      const { status, data } = await get<ApiResponse<Product[]>>('/api/v1/products?status=inactive');

      expect(status).toBe(200);
      for (const product of data.data!) {
        expect(product.is_active).toBe(false);
      }
    });

    it('should support search parameter', async () => {
      // Create a product with unique name
      const uniqueName = `SearchTest-${Date.now()}`;
      const createResult = await post<ApiResponse<Product>>('/api/v1/products', {
        name: uniqueName,
        slug: uniqueSlug(),
        description: 'Search test product',
        price: 10.0,
      });

      expect(createResult.status).toBe(201);
      if (createResult.data.data?.id) {
        createdProductIds.push(createResult.data.data.id);
      }

      // Search for it
      const { status, data } = await get<ApiResponse<Product[]>>(`/api/v1/products?search=${uniqueName}`);

      expect(status).toBe(200);
      expect(data.data!.length).toBeGreaterThanOrEqual(1);
      expect(data.data!.some((p) => p.name === uniqueName)).toBe(true);

      // A pasted phrase with surrounding spaces finds the same product.
      const padded = await get<ApiResponse<Product[]>>(`/api/v1/products?search=${encodeURIComponent(`  ${uniqueName} `)}`);
      expect(padded.status).toBe(200);
      expect(padded.data.data!.some((p) => p.name === uniqueName)).toBe(true);
    });

    it('treats a whitespace-only search as no filter', async () => {
      const all = await get<ApiResponse<Product[]>>('/api/v1/products?limit=5');
      const blank = await get<ApiResponse<Product[]>>(`/api/v1/products?limit=5&search=${encodeURIComponent('   ')}`);
      expect(blank.status).toBe(200);
      expect(blank.data.data!.map((p) => p.id)).toEqual(all.data.data!.map((p) => p.id));
    });

    it('should support cursor pagination', async () => {
      // Create a few products to ensure pagination works
      for (let i = 0; i < 3; i++) {
        const createResult = await post<ApiResponse<Product>>('/api/v1/products', {
          name: `Pagination Test ${i}`,
          slug: uniqueSlug(),
          description: 'Pagination test product',
          price: 10.0,
        });
        if (createResult.data.data?.id) {
          createdProductIds.push(createResult.data.data.id);
        }
      }

      // Get first page with limit=1
      const firstPage = await get<ApiResponse<Product[]>>('/api/v1/products?limit=1');
      expect(firstPage.status).toBe(200);

      expect(firstPage.data.pagination?.has_more).toBe(true);
      expect(firstPage.data.pagination?.next_cursor).toBeTruthy();

      // Get second page
      const secondPage = await get<ApiResponse<Product[]>>(
        `/api/v1/products?limit=1&cursor=${firstPage.data.pagination!.next_cursor}`
      );
      expect(secondPage.status).toBe(200);

      // Products should be different
      expect(secondPage.data.data![0]?.id).not.toBe(firstPage.data.data![0]?.id);
    });
  });

  describe('cursor values across database pages', () => {
    const marker = `CursorValues${Date.now()}`;
    const ids: string[] = [];

    beforeAll(async () => {
      const values = ['(', ')', ',', '"', '\\', '.', 'Zażółć', '🐈', 'a),id.gt.(', 'a\\"),id.gt.(', '', 'same'];
      const { data, error } = await supabaseAdmin().from('products').insert(
        Array.from({ length: 36 }, (_, i) => ({
          name: `${marker} ${values[i % values.length]}`,
          slug: `${marker.toLowerCase()}-${i}`,
          price: i % 4 + 1.25,
          is_active: true,
          created_at: '2026-01-01T00:00:00.123Z',
        }))
      ).select('id');
      expect(error).toBeNull();
      ids.push(...data!.map(row => row.id));
      createdProductIds.push(...ids);
    });

    for (const field of ['name', 'price', 'created_at']) {
      it.each(['asc', 'desc'] as const)(`visits every product once ordered by ${field} %s`, async (direction) => {
        const { data: expected, error } = await supabaseAdmin().from('products').select('id')
          .in('id', ids).order(field, { ascending: direction === 'asc' }).order('id', { ascending: direction === 'asc' });
        expect(error).toBeNull();
        const seen: string[] = [];
        let cursor: string | null = null;
        for (let page = 0; page < 37; page++) {
          const params = new URLSearchParams({ status: 'active', search: marker, sort_by: field, sort_order: direction, limit: '1' });
          if (cursor) params.set('cursor', cursor);
          const { status, data } = await get<ApiResponse<Product[]>>(`/api/v1/products?${params}`);
          expect(status, JSON.stringify(data.error)).toBe(200);
          seen.push(...data.data!.map(row => row.id));
          if (!data.pagination!.has_more) break;
          expect(data.pagination!.next_cursor).toBeTruthy();
          cursor = data.pagination!.next_cursor;
        }
        expect(seen).toEqual(expected!.map(row => row.id));
        expect(new Set(seen).size).toBe(36);
      });
    }
  });

  describe('POST /api/v1/products', () => {
    it('should create a product with required fields @J98', async () => {
      const slug = uniqueSlug();
      const { status, data } = await post<ApiResponse<Product>>('/api/v1/products', {
        name: 'Test Product',
        slug: slug,
        description: 'A test product description',
        price: 29.99,
      });

      expect(status).toBe(201);
      expect(data.data).toHaveProperty('id');
      expect(data.data!.name).toBe('Test Product');
      expect(data.data!.slug).toBe(slug);
      expect(data.data!.price).toBe(29.99);
      expect(data.data!.currency).toBe('USD'); // default
      expect(data.data!.is_active).toBe(true); // default

      createdProductIds.push(data.data!.id);
    });

    it('should set seller_id to the authenticated user on creation', async () => {
      const { status, data } = await post<ApiResponse<Product>>('/api/v1/products', {
        name: 'Seller ID Test',
        slug: uniqueSlug(),
        description: 'Tests that seller_id is set',
        price: 0,
      });

      expect(status).toBe(201);
      const productId = data.data!.id;
      createdProductIds.push(productId);

      const { data: row } = await supabaseAdmin()
        .from('products')
        .select('seller_id')
        .eq('id', productId)
        .single();

      expect(row!.seller_id).toBeTruthy();
    });

    it('should create a product with all optional fields @J98', async () => {
      const { status, data } = await post<ApiResponse<Product>>('/api/v1/products', {
        name: 'Full Product',
        slug: uniqueSlug(),
        description: 'Full description',
        price: 99.99,
        currency: 'PLN',
        is_active: false,
      });

      expect(status).toBe(201);
      expect(data.data!.currency).toBe('PLN');
      expect(data.data!.is_active).toBe(false);

      createdProductIds.push(data.data!.id);
    });

    it('should return validation error for missing required fields', async () => {
      const { status, data } = await post<ApiResponse<Product>>('/api/v1/products', {
        name: 'Test Product',
        // missing slug, description, price
      });

      expect(status).toBe(400);
      expect(data.error?.code).toBe('VALIDATION_ERROR');
    });

    it('should return validation error for empty body', async () => {
      const { status, data } = await post<ApiResponse<Product>>('/api/v1/products', {});

      expect(status).toBe(400);
      expect(data.error?.code).toBe('VALIDATION_ERROR');
    });

    it('should return error for duplicate slug', async () => {
      const slug = uniqueSlug();

      // Create first product
      const first = await post<ApiResponse<Product>>('/api/v1/products', {
        name: 'First Product',
        slug: slug,
        description: 'First product',
        price: 10.0,
      });
      expect(first.status).toBe(201);
      createdProductIds.push(first.data.data!.id);

      // Try to create second with same slug
      const { status, data } = await post<ApiResponse<Product>>('/api/v1/products', {
        name: 'Second Product',
        slug: slug,
        description: 'Second product',
        price: 20.0,
      });

      expect(status).toBe(409);
      expect(data.error?.code).toBe('ALREADY_EXISTS');
    });

    it('should validate slug format - reject spaces', async () => {
      const { status, data } = await post<ApiResponse<Product>>('/api/v1/products', {
        name: 'Test Product',
        slug: 'Invalid Slug With Spaces!',
        description: 'Test description',
        price: 10.0,
      });

      expect(status).toBe(400);
      expect(data.error?.code).toBe('VALIDATION_ERROR');
    });

    it('should validate price is positive', async () => {
      const { status, data } = await post<ApiResponse<Product>>('/api/v1/products', {
        name: 'Test Product',
        slug: uniqueSlug(),
        description: 'Test description',
        price: -10,
      });

      expect(status).toBe(400);
      expect(data.error).toBeDefined();
    });

    it('should validate price is not zero', async () => {
      const slug = uniqueSlug();
      const { status, data } = await post<ApiResponse<Product>>('/api/v1/products', {
        name: 'Test Product',
        slug,
        description: 'Test description',
        price: 0,
      });

      if (status === 201) {
        // Zero price allowed for free products — verify it was created correctly
        expect(data.data!.price).toBe(0);
        createdProductIds.push(data.data!.id);
      } else if (status === 400) {
        // Zero price rejected by validation
        expect(data.error).toBeDefined();
      } else {
        expect.fail(`Expected status 201 or 400 but got ${status}`);
      }
    });
  });

  describe('GET /api/v1/products/:id', () => {
    let testProductId: string;

    beforeAll(async () => {
      const { data } = await post<ApiResponse<Product>>('/api/v1/products', {
        name: 'Get By ID Test',
        slug: uniqueSlug(),
        description: 'Test product for GET by ID',
        price: 15.0,
      });
      testProductId = data.data!.id;
      createdProductIds.push(testProductId);
    });

    it('should return a product by ID', async () => {
      const { status, data } = await get<ApiResponse<Product>>(`/api/v1/products/${testProductId}`);

      expect(status).toBe(200);
      expect(data.data!.id).toBe(testProductId);
      expect(data.data!.name).toBe('Get By ID Test');
    });

    it('should return 404 for non-existent product', async () => {
      const fakeId = '11111111-1111-4111-a111-111111111111';
      const { status, data } = await get<ApiResponse<Product>>(`/api/v1/products/${fakeId}`);

      expect(status).toBe(404);
      expect(data.error?.code).toBe('NOT_FOUND');
    });

    it('should return 400 for invalid ID format', async () => {
      const { status, data } = await get<ApiResponse<Product>>('/api/v1/products/invalid-id');

      expect(status).toBe(400);
      expect(data.error?.code).toBe('INVALID_INPUT');
    });
  });

  describe('PATCH /api/v1/products/:id', () => {
    let testProductId: string;
    let testProductSlug: string;

    beforeAll(async () => {
      testProductSlug = uniqueSlug();
      const { data } = await post<ApiResponse<Product>>('/api/v1/products', {
        name: 'Update Test',
        slug: testProductSlug,
        description: 'Original description',
        price: 10.0,
      });
      testProductId = data.data!.id;
      createdProductIds.push(testProductId);
    });

    it('should update product name @J98', async () => {
      const { status, data } = await patch<ApiResponse<Product>>(`/api/v1/products/${testProductId}`, {
        name: 'Updated Name',
      });

      expect(status).toBe(200);
      expect(data.data!.name).toBe('Updated Name');
      expect(data.data!.description).toBe('Original description'); // unchanged
    });

    it('should update product price @J98', async () => {
      const { status, data } = await patch<ApiResponse<Product>>(`/api/v1/products/${testProductId}`, {
        price: 25.0,
      });

      expect(status).toBe(200);
      expect(data.data!.price).toBe(25.0);
    });

    it('should update multiple fields at once', async () => {
      const { status, data } = await patch<ApiResponse<Product>>(`/api/v1/products/${testProductId}`, {
        name: 'Multi Update',
        price: 50.0,
        description: 'Updated description',
      });

      expect(status).toBe(200);
      expect(data.data!.name).toBe('Multi Update');
      expect(data.data!.price).toBe(50.0);
      expect(data.data!.description).toBe('Updated description');
    });

    it('should toggle is_active status', async () => {
      const { status, data } = await patch<ApiResponse<Product>>(`/api/v1/products/${testProductId}`, {
        is_active: false,
      });

      expect(status).toBe(200);
      expect(data.data!.is_active).toBe(false);

      // Toggle back
      const { data: data2 } = await patch<ApiResponse<Product>>(`/api/v1/products/${testProductId}`, {
        is_active: true,
      });
      expect(data2.data!.is_active).toBe(true);
    });

    it('should persist vat_exempt and vat_exempt_note across a PATCH + reopen (regression)', async () => {
      // Reproduces the reported bug: checking "VAT-exempt" in the edit form and
      // saving showed a success toast, but reopening the product had it unchecked
      // again. Root cause: vat_exempt/vat_exempt_note were missing from the DTO's
      // baseShape, so the zod .strip() silently dropped them before the Supabase
      // update. A fresh GET (not just the PATCH response) proves the DB actually
      // persisted it, simulating "reopen the edit form".
      const { status, data } = await patch<ApiResponse<Product>>(`/api/v1/products/${testProductId}`, {
        vat_exempt: true,
        vat_exempt_note: 'art. 113(1)',
      });
      expect(status).toBe(200);
      expect((data.data as unknown as Record<string, unknown>).vat_exempt).toBe(true);

      const reopened = await get<ApiResponse<Product>>(`/api/v1/products/${testProductId}`);
      expect((reopened.data.data as unknown as Record<string, unknown>).vat_exempt).toBe(true);
      expect((reopened.data.data as unknown as Record<string, unknown>).vat_exempt_note).toBe('art. 113(1)');

      // Toggle back off — must also persist
      const { data: data2 } = await patch<ApiResponse<Product>>(`/api/v1/products/${testProductId}`, {
        vat_exempt: false,
      });
      expect((data2.data as unknown as Record<string, unknown>).vat_exempt).toBe(false);

      const reopenedAgain = await get<ApiResponse<Product>>(`/api/v1/products/${testProductId}`);
      expect((reopenedAgain.data.data as unknown as Record<string, unknown>).vat_exempt).toBe(false);
    });

    it('should return 404 for non-existent product', async () => {
      const fakeId = '11111111-1111-4111-a111-111111111111';
      const { status } = await patch<ApiResponse<Product>>(`/api/v1/products/${fakeId}`, {
        name: 'New Name',
      });

      expect(status).toBe(404);
    });

    it('should prevent duplicate slug on update', async () => {
      const slug1 = uniqueSlug();
      const slug2 = uniqueSlug();

      // Create two products
      const first = await post<ApiResponse<Product>>('/api/v1/products', {
        name: 'First',
        slug: slug1,
        description: 'First',
        price: 10.0,
      });
      createdProductIds.push(first.data.data!.id);

      const second = await post<ApiResponse<Product>>('/api/v1/products', {
        name: 'Second',
        slug: slug2,
        description: 'Second',
        price: 20.0,
      });
      createdProductIds.push(second.data.data!.id);

      // Try to update second to have first's slug
      const { status, data } = await patch<ApiResponse<Product>>(`/api/v1/products/${second.data.data!.id}`, {
        slug: slug1,
      });

      expect(status).toBe(409);
      expect(data.error?.code).toBe('ALREADY_EXISTS');
    });
  });

  describe('DELETE /api/v1/products/:id', () => {
    it('should delete a product', async () => {
      // Create a product
      const createResult = await post<ApiResponse<Product>>('/api/v1/products', {
        name: 'Delete Test',
        slug: uniqueSlug(),
        description: 'Will be deleted',
        price: 10.0,
      });
      const productId = createResult.data.data!.id;

      // Delete it
      const { status } = await del<ApiResponse<null>>(`/api/v1/products/${productId}`);
      expect(status).toBe(204);

      // Verify it's gone
      const { status: getStatus } = await get<ApiResponse<Product>>(`/api/v1/products/${productId}`);
      expect(getStatus).toBe(404);
    });

    it('should return 404 for non-existent product', async () => {
      const fakeId = '11111111-1111-4111-a111-111111111111';
      const { status } = await del<ApiResponse<null>>(`/api/v1/products/${fakeId}`);

      expect(status).toBe(404);
    });

    it('should return 400 for invalid ID format', async () => {
      const { status } = await del<ApiResponse<null>>('/api/v1/products/invalid-id');

      expect(status).toBe(400);
    });
  });

  describe('GET /api/v1/products search input handling', () => {
    let inactiveId: string;
    const inactiveSlug = `hidden-${Date.now()}`;

    beforeAll(async () => {
      const r = await post<ApiResponse<{ id: string }>>('/api/v1/products', {
        name: 'Hidden', slug: inactiveSlug, description: 'd', price: 1, is_active: false,
      });
      inactiveId = r.data.data!.id;
      createdProductIds.push(inactiveId);
    });

    it('treats commas in search as literal value, not filter syntax', async () => {
      const payload = encodeURIComponent(`${inactiveSlug},is_active.eq.false`);
      const { status, data } = await get<ApiResponse<Product[]>>(`/api/v1/products?status=active&search=${payload}&limit=100`);
      expect(status).toBe(200);
      const ids = (data.data ?? []).map((p) => p.id);
      expect(ids).not.toContain(inactiveId);
    });

    it('does not crash on parentheses and dots in search', async () => {
      const { status } = await get<ApiResponse<Product[]>>('/api/v1/products?search=foo.bar(baz)&limit=1');
      expect(status).toBe(200);
    });
  });

  describe('GET /api/v1/products embed param', () => {
    it('returns NO categories/tags by default', async () => {
      const { status, data } = await get<ApiResponse<Array<Product & Record<string, unknown>>>>('/api/v1/products?limit=1');
      expect(status).toBe(200);
      if (data.data!.length) {
        expect(data.data![0]).not.toHaveProperty('categories');
        expect(data.data![0]).not.toHaveProperty('tags');
      }
    });
    it('includes categories when ?embed=categories', async () => {
      const { status, data } = await get<ApiResponse<Array<Product & { categories?: unknown[] }>>>('/api/v1/products?limit=1&embed=categories');
      expect(status).toBe(200);
      if (data.data!.length) {
        expect(data.data![0]).toHaveProperty('categories');
        expect(Array.isArray(data.data![0].categories)).toBe(true);
      }
    });
    it('includes both when ?embed=categories,tags', async () => {
      const { data } = await get<ApiResponse<Array<Product & { categories?: unknown; tags?: unknown }>>>('/api/v1/products?limit=1&embed=categories,tags');
      if (data.data!.length) {
        expect(data.data![0]).toHaveProperty('categories');
        expect(data.data![0]).toHaveProperty('tags');
      }
    });
    it('ignores unknown embed keys gracefully', async () => {
      const { status } = await get<ApiResponse<Array<Product>>>('/api/v1/products?limit=1&embed=evil');
      expect(status).toBe(200);
    });
  });

  describe('GET /api/v1/products/[id] embed shape', () => {
    let createdId: string;
    beforeAll(async () => {
      const slug = uniqueSlug();
      const r = await post<ApiResponse<Product & { id: string }>>('/api/v1/products', {
        name: 'Embed shape test', slug, description: 'd', price: 1,
      });
      createdId = r.data.data!.id;
      createdProductIds.push(createdId);
    });
    it('returns categories+tags arrays by default (single endpoint always embeds both)', async () => {
      const { status, data } = await get<ApiResponse<Product & { categories: unknown[]; tags: unknown[] }>>(`/api/v1/products/${createdId}`);
      expect(status).toBe(200);
      expect(Array.isArray(data.data!.categories)).toBe(true);
      expect(Array.isArray(data.data!.tags)).toBe(true);
    });
  });

  describe('GET /api/v1/products ?category= filter', () => {
    let catA: string;
    let catB: string;
    let catASlug: string;
    let prodInA: string;
    let prodInB: string;
    let prodInBoth: string;

    beforeAll(async () => {
      catASlug = `cat-a-${Date.now()}`;
      const catBSlug = `cat-b-${Date.now()}`;
      const { data: ca, error: caErr } = await supabaseAdmin().from('categories').insert({ name: 'A', slug: catASlug }).select('id').single();
      if (caErr) throw caErr;
      const { data: cb, error: cbErr } = await supabaseAdmin().from('categories').insert({ name: 'B', slug: catBSlug }).select('id').single();
      if (cbErr) throw cbErr;
      catA = ca!.id; catB = cb!.id;

      const make = async (cats: string[]) => {
        const { data } = await post<ApiResponse<{ id: string }>>('/api/v1/products', {
          name: 'F', slug: uniqueSlug(), description: 'd', price: 1, categories: cats,
        });
        const id = data.data!.id;
        createdProductIds.push(id);
        return id;
      };
      prodInA = await make([catA]);
      prodInB = await make([catB]);
      prodInBoth = await make([catA, catB]);
    });

    afterAll(async () => {
      await supabaseAdmin().from('categories').delete().in('id', [catA, catB]);
    });

    it('filters by category UUID', async () => {
      const { data } = await get<ApiResponse<Array<{ id: string }>>>(`/api/v1/products?category=${catA}&limit=100`);
      const ids = data.data!.map((p) => p.id);
      expect(ids).toEqual(expect.arrayContaining([prodInA, prodInBoth]));
      expect(ids).not.toContain(prodInB);
    });

    it('filters by category slug (auto-detect)', async () => {
      const { data } = await get<ApiResponse<Array<{ id: string }>>>(`/api/v1/products?category=${catASlug}&limit=100`);
      const ids = data.data!.map((p) => p.id);
      expect(ids).toEqual(expect.arrayContaining([prodInA, prodInBoth]));
      expect(ids).not.toContain(prodInB);
    });

    it('AND-intersects when ?category=a,b (returns only prodInBoth)', async () => {
      const { data } = await get<ApiResponse<Array<{ id: string }>>>(`/api/v1/products?category=${catA},${catB}&limit=100`);
      const ids = data.data!.map((p) => p.id);
      expect(ids).toContain(prodInBoth);
      expect(ids).not.toContain(prodInA);
      expect(ids).not.toContain(prodInB);
    });

    it('returns 400 on invalid filter value', async () => {
      const { status, data } = await get<ApiResponse<unknown>>('/api/v1/products?category=evil%20space');
      expect(status).toBe(400);
      expect(data.error?.code).toBe('INVALID_INPUT');
    });

    it('returns empty when category does not match any product', async () => {
      const { data } = await get<ApiResponse<unknown[]>>('/api/v1/products?category=00000000-0000-0000-0000-000000000000');
      expect(data.data).toEqual([]);
    });
  });

  describe('GET /api/v1/products ?tag= filter', () => {
    let tagA: string;
    let tagB: string;
    let tagASlug: string;
    let pA: string;
    let pB: string;
    let pBoth: string;

    beforeAll(async () => {
      tagASlug = `tag-a-${Date.now()}`;
      const tagBSlug = `tag-b-${Date.now()}`;
      const r1 = await post<ApiResponse<{ id: string }>>('/api/v1/tags', { name: 'A', slug: tagASlug });
      const r2 = await post<ApiResponse<{ id: string }>>('/api/v1/tags', { name: 'B', slug: tagBSlug });
      tagA = r1.data.data!.id;
      tagB = r2.data.data!.id;

      const make = async (tags: string[]) => {
        const { data } = await post<ApiResponse<{ id: string }>>('/api/v1/products', {
          name: 'TF', slug: uniqueSlug(), description: 'd', price: 1,
        });
        const id = data.data!.id;
        createdProductIds.push(id);
        if (tags.length) {
          const rows = tags.map((tag_id) => ({ product_id: id, tag_id }));
          const { error } = await supabaseAdmin().from('product_tags').insert(rows);
          if (error) throw error;
        }
        return id;
      };
      pA = await make([tagA]);
      pB = await make([tagB]);
      pBoth = await make([tagA, tagB]);
    });

    afterAll(async () => {
      await supabaseAdmin().from('tags').delete().in('id', [tagA, tagB]);
    });

    it('filters by tag UUID', async () => {
      const { data } = await get<ApiResponse<Array<{ id: string }>>>(`/api/v1/products?tag=${tagA}&limit=100`);
      const ids = data.data!.map((p) => p.id);
      expect(ids).toEqual(expect.arrayContaining([pA, pBoth]));
      expect(ids).not.toContain(pB);
    });
    it('filters by tag slug', async () => {
      const { data } = await get<ApiResponse<Array<{ id: string }>>>(`/api/v1/products?tag=${tagASlug}&limit=100`);
      const ids = data.data!.map((p) => p.id);
      expect(ids).toContain(pA);
    });
    it('AND-intersects ?tag=a,b', async () => {
      const { data } = await get<ApiResponse<Array<{ id: string }>>>(`/api/v1/products?tag=${tagA},${tagB}&limit=100`);
      const ids = data.data!.map((p) => p.id);
      expect(ids).toContain(pBoth);
      expect(ids).not.toContain(pA);
      expect(ids).not.toContain(pB);
    });
    it('returns 400 on invalid tag value', async () => {
      const { status, data } = await get<ApiResponse<unknown>>('/api/v1/products?tag=evil%20space');
      expect(status).toBe(400);
      expect(data.error?.code).toBe('INVALID_INPUT');
    });
  });

  describe('POST/PATCH /api/v1/products tags array', () => {
    let tagId: string;
    beforeAll(async () => {
      const r = await post<ApiResponse<{ id: string }>>('/api/v1/tags', { name: 'Assign', slug: `assign-${Date.now()}` });
      tagId = r.data.data!.id;
    });
    afterAll(async () => {
      await supabaseAdmin().from('tags').delete().eq('id', tagId);
    });

    it('POST stores tag links and returns them via embed', async () => {
      const slug = uniqueSlug();
      const { status, data } = await post<ApiResponse<{ id: string; tags?: Array<{ id: string }> }>>('/api/v1/products', {
        name: 'WT', slug, description: 'd', price: 1, tags: [tagId],
      });
      expect(status).toBe(201);
      expect(data.data!.tags?.map((t) => t.id)).toContain(tagId);
      createdProductIds.push(data.data!.id);
    });

    it('PATCH replaces existing tags (full replace semantics)', async () => {
      const slug = uniqueSlug();
      const r = await post<ApiResponse<{ id: string }>>('/api/v1/products', {
        name: 'PT', slug, description: 'd', price: 1, tags: [tagId],
      });
      const pid = r.data.data!.id;
      createdProductIds.push(pid);

      await patch<ApiResponse<unknown>>(`/api/v1/products/${pid}`, { tags: [] });
      const after = await get<ApiResponse<{ tags: unknown[] }>>(`/api/v1/products/${pid}`);
      expect(after.data.data!.tags).toEqual([]);
    });

    // Mirrors the admin product wizard edit flow: it loads existing tags via the
    // junction read (getProductTags), then re-submits them on save. PATCH with the
    // same tag set must PRESERVE the tags, not wipe them. Guards the embed-tags gotcha.
    it('PATCH with the same tags preserves them (edit flow)', async () => {
      const slug = uniqueSlug();
      const r = await post<ApiResponse<{ id: string }>>('/api/v1/products', {
        name: 'EditPreserve', slug, description: 'd', price: 1, tags: [tagId],
      });
      const pid = r.data.data!.id;
      createdProductIds.push(pid);

      // Edit something unrelated while re-sending the existing tag set.
      await patch<ApiResponse<unknown>>(`/api/v1/products/${pid}`, { name: 'EditPreserved', tags: [tagId] });
      const after = await get<ApiResponse<{ name: string; tags: Array<{ id: string }> }>>(`/api/v1/products/${pid}`);
      expect(after.data.data!.name).toBe('EditPreserved');
      expect(after.data.data!.tags.map((t) => t.id)).toContain(tagId);
    });

    it('POST rejects >50 tags', async () => {
      const slug = uniqueSlug();
      const bogus = Array.from({ length: 51 }, () => crypto.randomUUID());
      const { status } = await post<ApiResponse<unknown>>('/api/v1/products', {
        name: 'TooMany', slug, description: 'd', price: 1, tags: bogus,
      });
      expect(status).toBe(400);
    });

    it('POST with >50 tags does not orphan a product row', async () => {
      const slug = uniqueSlug();
      const bogus = Array.from({ length: 51 }, () => crypto.randomUUID());
      const { status } = await post<ApiResponse<unknown>>('/api/v1/products', {
        name: 'NoOrphan', slug, description: 'd', price: 1, tags: bogus,
      });
      expect(status).toBe(400);
      const { count } = await supabaseAdmin()
        .from('products')
        .select('id', { count: 'exact', head: true })
        .eq('slug', slug);
      expect(count).toBe(0);
    });

    it('PATCH with an unknown tag id answers 400 with details.tags and keeps the saved tags', async () => {
      const slug = uniqueSlug();
      const r = await post<ApiResponse<{ id: string }>>('/api/v1/products', {
        name: 'UnknownTag', slug, description: 'd', price: 1, tags: [tagId],
      });
      const pid = r.data.data!.id;
      createdProductIds.push(pid);

      const ghostTag = crypto.randomUUID();
      const resp = await patch<{ error: { code: string; details: Record<string, string[]> } }>(
        `/api/v1/products/${pid}`,
        { name: 'UnknownTagRenamed', tags: [tagId, ghostTag] },
      );
      expect(resp.status).toBe(400);
      expect(resp.data.error.code).toBe('VALIDATION_ERROR');
      expect(resp.data.error.details.tags).toEqual([`Unknown tag: ${ghostTag}`]);
      const after = await get<ApiResponse<{ name: string; tags: Array<{ id: string }> }>>(`/api/v1/products/${pid}`);
      expect(after.data.data!.name).toBe('UnknownTag');
      expect(after.data.data!.tags.map((t) => t.id)).toEqual([tagId]);
    });

    it('POST with an unknown category id answers 400 with details.categories and creates nothing', async () => {
      const slug = uniqueSlug();
      const ghostCategory = crypto.randomUUID();
      const resp = await post<{ error: { code: string; details: Record<string, string[]> } }>('/api/v1/products', {
        name: 'UnknownCategory', slug, description: 'd', price: 1, categories: [ghostCategory],
      });
      expect(resp.status).toBe(400);
      expect(resp.data.error.details.categories).toEqual([`Unknown category: ${ghostCategory}`]);
      const { count } = await supabaseAdmin().from('products').select('id', { count: 'exact', head: true }).eq('slug', slug);
      expect(count).toBe(0);
    });

    it('POST with non-UUID tag does not orphan a product row', async () => {
      const slug = uniqueSlug();
      const { status } = await post<ApiResponse<unknown>>('/api/v1/products', {
        name: 'NoOrphan2', slug, description: 'd', price: 1, tags: ['not-a-uuid'],
      });
      expect(status).toBe(400);
      const { count } = await supabaseAdmin()
        .from('products')
        .select('id', { count: 'exact', head: true })
        .eq('slug', slug);
      expect(count).toBe(0);
    });

    it('POST rejects non-UUID in tags array', async () => {
      const slug = uniqueSlug();
      const { status } = await post<ApiResponse<unknown>>('/api/v1/products', {
        name: 'Bad', slug, description: 'd', price: 1, tags: ['not-a-uuid'],
      });
      expect(status).toBe(400);
    });

    it('POST rejects non-UUID in categories array (parity with tags)', async () => {
      const slug = uniqueSlug();
      const { status } = await post<ApiResponse<unknown>>('/api/v1/products', {
        name: 'Bad', slug, description: 'd', price: 1, categories: ['not-a-uuid'],
      });
      expect(status).toBe(400);
      const { count } = await supabaseAdmin()
        .from('products')
        .select('id', { count: 'exact', head: true })
        .eq('slug', slug);
      expect(count).toBe(0);
    });

    it('POST rejects >50 categories without orphaning the product', async () => {
      const slug = uniqueSlug();
      const bogus = Array.from({ length: 51 }, () => crypto.randomUUID());
      const { status } = await post<ApiResponse<unknown>>('/api/v1/products', {
        name: 'Bad', slug, description: 'd', price: 1, categories: bogus,
      });
      expect(status).toBe(400);
      const { count } = await supabaseAdmin()
        .from('products')
        .select('id', { count: 'exact', head: true })
        .eq('slug', slug);
      expect(count).toBe(0);
    });

    it('POST accepts categories+tags together and embeds both in response', async () => {
      const catSlug = `cat-combo-${Date.now()}`;
      const { data: cat } = await supabaseAdmin()
        .from('categories')
        .insert({ name: 'Combo', slug: catSlug })
        .select('id')
        .single();
      const catId = cat!.id as string;

      const slug = uniqueSlug();
      const { status, data } = await post<ApiResponse<{ id: string; categories?: Array<{ id: string }>; tags?: Array<{ id: string }> }>>('/api/v1/products', {
        name: 'Combo', slug, description: 'd', price: 1,
        categories: [catId], tags: [tagId],
      });
      expect(status).toBe(201);
      createdProductIds.push(data.data!.id);
      expect(data.data!.categories?.map((c) => c.id)).toContain(catId);
      expect(data.data!.tags?.map((t) => t.id)).toContain(tagId);

      await supabaseAdmin().from('categories').delete().eq('id', catId);
    });

    it('PATCH categories alone (without tags) replaces existing set', async () => {
      const catSlugA = `cat-pa-${Date.now()}`;
      const catSlugB = `cat-pb-${Date.now()}`;
      const { data: cA } = await supabaseAdmin().from('categories').insert({ name: 'PA', slug: catSlugA }).select('id').single();
      const { data: cB } = await supabaseAdmin().from('categories').insert({ name: 'PB', slug: catSlugB }).select('id').single();
      const idA = cA!.id as string;
      const idB = cB!.id as string;

      const slug = uniqueSlug();
      const created = await post<ApiResponse<{ id: string }>>('/api/v1/products', {
        name: 'PC', slug, description: 'd', price: 1, categories: [idA],
      });
      const pid = created.data.data!.id;
      createdProductIds.push(pid);

      await patch<ApiResponse<unknown>>(`/api/v1/products/${pid}`, { categories: [idB] });
      const after = await get<ApiResponse<{ categories: Array<{ id: string }> }>>(`/api/v1/products/${pid}`);
      const ids = after.data.data!.categories.map((c) => c.id);
      expect(ids).toEqual([idB]);

      await supabaseAdmin().from('categories').delete().in('id', [idA, idB]);
    });
  });

  describe('Response Format', () => {
    it('should use standardized success response format', async () => {
      const { status, data } = await post<ApiResponse<Product>>('/api/v1/products', {
        name: 'Format Test',
        slug: uniqueSlug(),
        description: 'Testing response format',
        price: 10.0,
      });

      expect(status).toBe(201);
      expect(data).toHaveProperty('data');
      expect(data.data).toHaveProperty('id');
      expect(data.data).toHaveProperty('name');
      expect(data.data).toHaveProperty('slug');
      expect(data.data).toHaveProperty('price');
      expect(data.data).toHaveProperty('created_at');

      createdProductIds.push(data.data!.id);
    });

    it('should use standardized error response format', async () => {
      const { status, data } = await post<ApiResponse<Product>>('/api/v1/products', {});

      expect(status).toBe(400);
      expect(data).toHaveProperty('error');
      expect(data.error).toHaveProperty('code');
      expect(data.error).toHaveProperty('message');
      expect(typeof data.error!.code).toBe('string');
      expect(typeof data.error!.message).toBe('string');
    });

    it('should include pagination in list responses', async () => {
      const { status, data } = await get<ApiResponse<Product[]>>('/api/v1/products');

      expect(status).toBe(200);
      expect(data).toHaveProperty('pagination');
      expect(data.pagination).toHaveProperty('next_cursor');
      expect(data.pagination).toHaveProperty('has_more');
      expect(data.pagination).toHaveProperty('limit');
      expect(typeof data.pagination!.has_more).toBe('boolean');
      expect(typeof data.pagination!.limit).toBe('number');
    });
  });

  // M-1: server-side empty-bundle guard. The "bundle needs >= 1 component" rule used to
  // be client-only (PublishChecklist); the v1 API could still publish an empty active
  // bundle. These assert the route now rejects an empty ACTIVE bundle and accepts one
  // with a component, on both create and update.
  describe('Empty active bundle guard', () => {
    async function mkComponent(): Promise<string> {
      const slug = uniqueSlug();
      const { data } = await post<ApiResponse<{ id: string }>>('/api/v1/products', {
        name: 'Comp', slug, description: 'd', price: 5,
      });
      const id = data.data!.id;
      createdProductIds.push(id);
      return id;
    }

    it('POST rejects an active bundle with no components', async () => {
      const slug = uniqueSlug();
      const { status, data } = await post<ApiResponse<{ id: string }>>('/api/v1/products', {
        name: 'EmptyBundle', slug, description: 'd', price: 99,
        is_bundle: true, is_active: true,
      });
      expect(status).toBe(400);
      expect(data.error?.code).toBe('VALIDATION_ERROR');
      // and it must not orphan a product row
      const { count } = await supabaseAdmin()
        .from('products')
        .select('id', { count: 'exact', head: true })
        .eq('slug', slug);
      expect(count).toBe(0);
    });

    it('POST allows an INACTIVE bundle with no components (draft)', async () => {
      const slug = uniqueSlug();
      const { status, data } = await post<ApiResponse<{ id: string }>>('/api/v1/products', {
        name: 'DraftBundle', slug, description: 'd', price: 99,
        is_bundle: true, is_active: false,
      });
      expect(status).toBe(201);
      createdProductIds.push(data.data!.id);
    });

    it('POST allows an active bundle with >= 1 component', async () => {
      const comp = await mkComponent();
      const slug = uniqueSlug();
      const { status, data } = await post<ApiResponse<{ id: string }>>('/api/v1/products', {
        name: 'GoodBundle', slug, description: 'd', price: 99,
        is_bundle: true, is_active: true, bundleItemIds: [comp],
      });
      expect(status).toBe(201);
      createdProductIds.push(data.data!.id);
    });

    it('PATCH rejects emptying the components of an active bundle', async () => {
      const comp = await mkComponent();
      const slug = uniqueSlug();
      const created = await post<ApiResponse<{ id: string }>>('/api/v1/products', {
        name: 'PatchBundle', slug, description: 'd', price: 99,
        is_bundle: true, is_active: true, bundleItemIds: [comp],
      });
      const pid = created.data.data!.id;
      createdProductIds.push(pid);

      const { status, data } = await patch<ApiResponse<{ id: string }>>(`/api/v1/products/${pid}`, {
        bundleItemIds: [],
      });
      expect(status).toBe(400);
      expect(data.error?.code).toBe('VALIDATION_ERROR');

      // existing components are untouched (guard rejected before upsert)
      const { count } = await supabaseAdmin()
        .from('bundle_items')
        .select('id', { count: 'exact', head: true })
        .eq('bundle_product_id', pid);
      expect(count).toBe(1);
    });

    async function productsWithSlug(slug: string): Promise<number | null> {
      const { count } = await supabaseAdmin()
        .from('products')
        .select('id', { count: 'exact', head: true })
        .eq('slug', slug);
      return count;
    }

    it.each([
      ['an unknown component id', async () => [crypto.randomUUID()]],
      ['a repeated component id', async () => { const comp = await mkComponent(); return [comp, comp]; }],
    ])('POST with %s answers 400 and stores nothing, so a corrected retry succeeds', async (_label, components) => {
      const slug = uniqueSlug();
      const body = { name: 'AtomicBundle', slug, description: 'd', price: 10, is_bundle: true, is_active: true };
      const refused = await post<ApiResponse<{ id: string }>>('/api/v1/products', { ...body, bundleItemIds: await components() });
      expect(refused.status).toBe(400);
      expect(refused.data.error?.code).toBe('VALIDATION_ERROR');
      expect(await productsWithSlug(slug)).toBe(0);

      const comp = await mkComponent();
      const retried = await post<ApiResponse<{ id: string }>>('/api/v1/products', { ...body, bundleItemIds: [comp] });
      expect(retried.status).toBe(201);
      createdProductIds.push(retried.data.data!.id);
      const { data: items } = await supabaseAdmin()
        .from('bundle_items')
        .select('component_product_id')
        .eq('bundle_product_id', retried.data.data!.id);
      expect(items?.map((r) => r.component_product_id)).toEqual([comp]);
    });

    it('PATCH with a repeated component id answers 400 and keeps the saved composition', async () => {
      const comp = await mkComponent();
      const created = await post<ApiResponse<{ id: string }>>('/api/v1/products', {
        name: 'PatchDup', slug: uniqueSlug(), description: 'd', price: 10,
        is_bundle: true, is_active: true, bundleItemIds: [comp],
      });
      const pid = created.data.data!.id;
      createdProductIds.push(pid);
      const other = await mkComponent();
      const { status, data } = await patch<ApiResponse<{ id: string }>>(`/api/v1/products/${pid}`, { bundleItemIds: [other, other] });
      expect(status).toBe(400);
      expect(data.error?.code).toBe('VALIDATION_ERROR');
      const { data: items } = await supabaseAdmin().from('bundle_items').select('component_product_id').eq('bundle_product_id', pid);
      expect(items?.map((r) => r.component_product_id)).toEqual([comp]);
    });

    it('PATCH refuses to turn a bundle component into a subscription (or a bundle) and keeps it one-time', async () => {
      const comp = await mkComponent();
      const created = await post<ApiResponse<{ id: string }>>('/api/v1/products', {
        name: 'ComponentGuard', slug: uniqueSlug(), description: 'd', price: 10,
        is_bundle: true, is_active: true, bundleItemIds: [comp],
      });
      createdProductIds.push(created.data.data!.id);

      const toSubscription = await patch<ApiResponse<{ id: string }>>(`/api/v1/products/${comp}`, {
        product_type: 'subscription', price: 0, recurring_price: 20, billing_interval: 'month', billing_interval_count: 1,
      });
      expect(toSubscription.status).toBe(400);
      expect(toSubscription.data.error?.code).toBe('VALIDATION_ERROR');
      const toBundle = await patch<ApiResponse<{ id: string }>>(`/api/v1/products/${comp}`, { is_bundle: true, is_active: false });
      expect(toBundle.status).toBe(400);
      expect(toBundle.data.error?.details).toEqual({ product_type: ['bundle_component'] });

      const { data: stored } = await supabaseAdmin().from('products').select('product_type, is_bundle').eq('id', comp).single();
      expect(stored).toEqual({ product_type: 'one_time', is_bundle: false });
      // an unrelated edit of the component still works
      expect((await patch<ApiResponse<{ id: string }>>(`/api/v1/products/${comp}`, { description: 'changed' })).status).toBe(200);
    });

    it('PATCH of a component an older shop already holds as a subscription saves an unrelated edit, and still refuses a type change @W481b', async () => {
      const comp = await mkComponent();
      const created = await post<ApiResponse<{ id: string }>>('/api/v1/products', {
        name: 'LegacyGuard', slug: uniqueSlug(), description: 'd', price: 10,
        is_bundle: true, is_active: true, bundleItemIds: [comp],
      });
      createdProductIds.push(created.data.data!.id);
      makeLegacySubscriptionComponent(comp);

      // The panel sends product_type with every save: an unchanged type is not a change.
      const edit = await patch<ApiResponse<{ id: string }>>(`/api/v1/products/${comp}`, {
        product_type: 'subscription', recurring_price: 25, billing_interval: 'month', billing_interval_count: 1, description: 'new text',
      });
      expect(edit.status, JSON.stringify(edit.data)).toBe(200);
      const back = await patch<ApiResponse<{ id: string }>>(`/api/v1/products/${comp}`, { product_type: 'one_time', price: 5 });
      expect(back.status).toBe(200);
      const again = await patch<ApiResponse<{ id: string }>>(`/api/v1/products/${comp}`, {
        product_type: 'subscription', price: 0, recurring_price: 20, billing_interval: 'month', billing_interval_count: 1,
      });
      expect(again.status).toBe(400);
      expect(again.data.error?.details).toEqual({ product_type: ['bundle_component'] });
    });

    it('PATCH rejects activating a bundle that has no components', async () => {
      const slug = uniqueSlug();
      const created = await post<ApiResponse<{ id: string }>>('/api/v1/products', {
        name: 'DraftToActive', slug, description: 'd', price: 99,
        is_bundle: true, is_active: false,
      });
      const pid = created.data.data!.id;
      createdProductIds.push(pid);

      const { status, data } = await patch<ApiResponse<{ id: string }>>(`/api/v1/products/${pid}`, {
        is_active: true,
      });
      expect(status).toBe(400);
      expect(data.error?.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('Sale price below the regular price', () => {
    const body = (fields: object) => ({ name: 'Sale rule', slug: uniqueSlug(), description: 'd', price: 100, currency: 'PLN', ...fields });
    const create = async (fields: object) => {
      const res = await post<{ data?: Product; error?: { code: string; details?: Record<string, unknown> } }>('/api/v1/products', body(fields));
      if (res.data.data) createdProductIds.push(res.data.data.id);
      return res;
    };
    const refused = { status: 400, data: { error: { code: 'VALIDATION_ERROR', details: { sale_price: expect.any(Array) } } } };

    it('refuses it on create', async () => {
      for (const sale_price of [100, 120]) expect(await create({ sale_price })).toMatchObject(refused);
      expect((await create({ sale_price: 99 })).status).toBe(201);
      expect((await create({ sale_price: 100, allow_custom_price: true, custom_price_min: 5 })).status).toBe(201);
    });

    it('checks the merged product on PATCH', async () => {
      const { data } = await create({ sale_price: 50 });
      const url = `/api/v1/products/${data.data!.id}`;
      expect(await patch(url, { price: 50 })).toMatchObject(refused);
      expect(await patch(url, { sale_price: 100 })).toMatchObject(refused);
      expect((await patch(url, { price: 60 })).status).toBe(200);
    });

    it('keeps a product saved earlier in a bad state editable', async () => {
      const { data } = await create({ sale_price: 50 });
      const id = data.data!.id, url = `/api/v1/products/${id}`;
      await supabaseAdmin().from('products').update({ price: 40 }).eq('id', id);
      expect((await patch(url, { name: 'Renamed', is_active: false })).status).toBe(200);
      expect(await patch(url, { allow_custom_price: false })).toMatchObject(refused);
      expect((await patch(url, { sale_price: null })).status).toBe(200);
    });
  });
});
