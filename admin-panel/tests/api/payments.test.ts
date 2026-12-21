/**
 * API Integration Tests: Payments
 *
 * Migrated from api-v1-payments.spec.ts (Playwright → Vitest)
 * Tests list payments, single payment, filters, and refund endpoints.
 *
 * Run: npm run test:api (requires dev server running)
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { get, post, patch, createTestApiKey, deleteTestApiKey, API_URL, supabase } from './setup';

interface CustomFieldDef {
  id: string;
  type: 'text' | 'textarea' | 'email';
  required: boolean;
  label: string | { pl?: string; en?: string };
}

interface Payment {
  id: string;
  customer_email: string;
  amount: number;
  currency: string;
  status: string;
  stripe_payment_intent_id: string;
  product: {
    id: string;
    name: string;
    slug: string;
    custom_checkout_fields?: CustomFieldDef[] | null;
  };
  custom_field_values?: Record<string, unknown> | null;
  user?: {
    id: string;
    email: string;
  };
  refund?: {
    id: string;
    amount: number;
    reason: string;
  } | null;
  created_at: string;
  updated_at: string;
}

interface PaymentStats {
  total_revenue: number;
  total_transactions: number;
  avg_transaction_value: number;
  refund_rate: number;
}

interface ApiResponse<T> {
  data?: T;
  error?: { code: string; message: string };
  pagination?: { cursor: string | null; next_cursor: string | null; has_more: boolean; limit: number };
}

describe('Payments API v1', () => {
  let testProductId: string;
  let testTransactionId: string;

  beforeAll(async () => {
    const randomStr = Math.random().toString(36).substring(7);

    // Create a test product
    const { data: product, error: productError } = await supabase
      .from('products')
      .insert({
        name: `Test Payment Product ${randomStr}`,
        slug: `test-payment-product-${randomStr}`,
        description: 'Product for payment testing',
        price: 9900,
        currency: 'PLN',
        is_active: true,
      })
      .select('id')
      .single();

    if (productError) throw productError;
    testProductId = product.id;

    // Create a test transaction
    const { data: transaction, error: txError } = await supabase
      .from('payment_transactions')
      .insert({
        customer_email: `customer-${randomStr}@example.com`,
        amount: 9900,
        currency: 'PLN',
        status: 'completed',
        stripe_payment_intent_id: `pi_test_${randomStr}`,
        product_id: testProductId,
        session_id: `cs_test_${randomStr}`,
        metadata: { test: true },
      })
      .select('id')
      .single();

    if (txError) throw txError;
    testTransactionId = transaction.id;
  });

  afterAll(async () => {
    // Cleanup
    if (testTransactionId) {
      await supabase.from('payment_transactions').delete().eq('id', testTransactionId);
    }
    if (testProductId) {
      await supabase.from('products').delete().eq('id', testProductId);
    }
    await deleteTestApiKey();
  });

  describe('Authentication', () => {
    it('should return 401 for unauthenticated requests to list payments', async () => {
      const response = await fetch(`${API_URL}/api/v1/payments`);
      const body = await response.json();

      expect(response.status).toBe(401);
      expect(body.error.code).toBe('UNAUTHORIZED');
    });

    it('should return 401 for unauthenticated requests to single payment', async () => {
      const response = await fetch(`${API_URL}/api/v1/payments/${testTransactionId}`);
      const body = await response.json();

      expect(response.status).toBe(401);
      expect(body.error.code).toBe('UNAUTHORIZED');
    });

    it('should return 401 for unauthenticated refund requests', async () => {
      const response = await fetch(`${API_URL}/api/v1/payments/${testTransactionId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const body = await response.json();

      expect(response.status).toBe(401);
      expect(body.error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('GET /api/v1/payments', () => {
    it('should return paginated list of payments', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>('/api/v1/payments');

      expect(status).toBe(200);
      expect(data).toHaveProperty('data');
      expect(Array.isArray(data.data)).toBe(true);
      expect(data).toHaveProperty('pagination');
      expect(data.pagination).toHaveProperty('has_more');
      expect(data.pagination).toHaveProperty('next_cursor');
    });

    it('should include test transaction in list', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>('/api/v1/payments');

      expect(status).toBe(200);
      const testTx = data.data!.find((p) => p.id === testTransactionId);
      expect(testTx).toBeDefined();
      expect(testTx!.amount).toBe(9900);
      expect(testTx!.currency).toBe('PLN');
      expect(testTx!.status).toBe('completed');
    });

    it('should support status filter', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>('/api/v1/payments?status=completed');

      expect(status).toBe(200);
      expect(data.data!.length).toBeGreaterThan(0);
      for (const p of data.data!) {
        expect(p.status).toBe('completed');
      }
    });

    it('should support product_id filter', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>(
        `/api/v1/payments?product_id=${testProductId}`
      );

      expect(status).toBe(200);
      expect(data.data!.length).toBeGreaterThan(0);
      for (const p of data.data!) {
        expect(p.product.id).toBe(testProductId);
      }
    });

    it('should support email filter', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>('/api/v1/payments?email=customer');

      expect(status).toBe(200);
      expect(data.data!.length).toBeGreaterThan(0);
      for (const p of data.data!) {
        expect(p.customer_email.toLowerCase()).toContain('customer');
      }
    });

    it('should support limit parameter', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>('/api/v1/payments?limit=5');

      expect(status).toBe(200);
      expect(data.data!.length).toBeLessThanOrEqual(5);
    });

    it('should support sorting', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>('/api/v1/payments?sort=-amount');

      expect(status).toBe(200);
      expect(data.data!.length).toBeGreaterThan(1);
      for (let i = 0; i < data.data!.length - 1; i++) {
        expect(data.data![i].amount).toBeGreaterThanOrEqual(data.data![i + 1].amount);
      }
    });

    it('should reject invalid sort field', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>('/api/v1/payments?sort=invalid');

      expect(status).toBe(400);
      expect(data.error!.code).toBe('INVALID_INPUT');
    });

    it('should support date range filters', async () => {
      const today = new Date().toISOString().split('T')[0];
      const { status, data } = await get<ApiResponse<Payment[]>>(`/api/v1/payments?date_from=${today}`);

      expect(status).toBe(200);
      expect(data.data!.length).toBeGreaterThan(0);
      for (const p of data.data!) {
        const txDate = new Date(p.created_at).toISOString().split('T')[0];
        expect(txDate >= today).toBe(true);
      }
    });

    it('should include a payment exactly at date_from and exclude one just before it', async () => {
      const r = Math.random().toString(36).substring(7);
      const boundary = new Date();
      // 1 second before the boundary — must be excluded by `gte`.
      const beforeBoundary = new Date(boundary.getTime() - 1000);

      const { data: rows, error } = await supabase
        .from('payment_transactions')
        .insert([
          {
            customer_email: `boundary-in-${r}@example.com`,
            amount: 1000,
            currency: 'USD',
            status: 'completed',
            stripe_payment_intent_id: `pi_boundary_in_${r}`,
            product_id: testProductId,
            session_id: `cs_boundary_in_${r}`,
            created_at: boundary.toISOString(),
          },
          {
            customer_email: `boundary-out-${r}@example.com`,
            amount: 1000,
            currency: 'USD',
            status: 'completed',
            stripe_payment_intent_id: `pi_boundary_out_${r}`,
            product_id: testProductId,
            session_id: `cs_boundary_out_${r}`,
            created_at: beforeBoundary.toISOString(),
          },
        ])
        .select('id, customer_email');
      if (error) throw error;
      const insideId = rows!.find((row) => row.customer_email.startsWith('boundary-in-'))!.id;
      const outsideId = rows!.find((row) => row.customer_email.startsWith('boundary-out-'))!.id;

      try {
        const { status, data } = await get<ApiResponse<Payment[]>>(
          `/api/v1/payments?date_from=${encodeURIComponent(boundary.toISOString())}&product_id=${testProductId}&limit=100`
        );
        expect(status).toBe(200);
        const ids = data.data!.map((p) => p.id);
        expect(ids).toContain(insideId);
        expect(ids).not.toContain(outsideId);
      } finally {
        await supabase.from('payment_transactions').delete().in('id', [insideId, outsideId]);
      }
    });

    it('should accept every status value the database can actually hold', async () => {
      for (const value of ['pending', 'completed', 'refunded', 'partially_refunded', 'disputed', 'abandoned']) {
        const { status } = await get<ApiResponse<Payment[]>>(`/api/v1/payments?status=${value}`);
        expect(status).toBe(200);
      }
    });

    it('should reject a status value that can never exist in the database', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>('/api/v1/payments?status=failed');

      expect(status).toBe(400);
      expect(data.error!.code).toBe('INVALID_INPUT');
    });
  });

  describe('GET /api/v1/payments search', () => {
    let searchProductId: string;
    const searchTxIds: string[] = [];
    const r = Math.random().toString(36).substring(7);
    const needleEmail = `search-needle-${r}@example.com`;
    const needleSessionId = `cs_needle_${r}`;
    const needlePaymentIntentId = `pi_needle_${r}`;
    const searchProductName = `Search Needle Product ${r}`;
    let needleOrderNumber: number;

    beforeAll(async () => {
      const { data: product, error: productError } = await supabase
        .from('products')
        .insert({
          name: searchProductName,
          slug: `search-needle-product-${r}`,
          description: 'Product for payments search testing',
          price: 4900,
          currency: 'USD',
          is_active: true,
        })
        .select('id')
        .single();
      if (productError) throw productError;
      searchProductId = product.id;

      const { data: tx, error: txError } = await supabase
        .from('payment_transactions')
        .insert({
          customer_email: needleEmail,
          amount: 4900,
          currency: 'USD',
          status: 'completed',
          stripe_payment_intent_id: needlePaymentIntentId,
          product_id: searchProductId,
          session_id: needleSessionId,
        })
        .select('id, order_number')
        .single();
      if (txError) throw txError;
      searchTxIds.push(tx.id);
      needleOrderNumber = tx.order_number;

      // A second own payment the order number search must not return.
      const { data: decoy, error: decoyError } = await supabase
        .from('payment_transactions')
        .insert({ customer_email: `search-decoy-${r}@example.com`, amount: 4900, currency: 'USD', status: 'completed', product_id: searchProductId, session_id: `cs_decoy_${r}` })
        .select('id')
        .single();
      if (decoyError) throw decoyError;
      searchTxIds.push(decoy.id);
    });

    afterAll(async () => {
      if (searchTxIds.length) {
        await supabase.from('payment_transactions').delete().in('id', searchTxIds);
      }
      if (searchProductId) {
        await supabase.from('products').delete().eq('id', searchProductId);
      }
    });

    it('finds a payment by its order number, with or without # @J191', async () => {
      for (const query of [String(needleOrderNumber), `#${needleOrderNumber}`]) {
        const { status, data } = await get<ApiResponse<Payment[]>>(`/api/v1/payments?search=${encodeURIComponent(query)}`);
        expect(status).toBe(200);
        // Other tests' rows can contain the same digits in another searched field: judge this test's payments only.
        expect(data.data!.map((p) => p.id).filter((id) => searchTxIds.includes(id))).toEqual([searchTxIds[0]]);
      }
    });

    it('finds a payment by customer email substring', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>(
        `/api/v1/payments?search=${encodeURIComponent('search-needle-' + r)}`
      );
      expect(status).toBe(200);
      expect(data.data!.some((p) => p.id === searchTxIds[0])).toBe(true);
    });

    it('ignores spaces around a pasted search phrase', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>(
        `/api/v1/payments?search=${encodeURIComponent(`  search-needle-${r} `)}`
      );
      expect(status).toBe(200);
      expect(data.data!.map((p) => p.id)).toContain(searchTxIds[0]);
    });

    it('finds a payment by Stripe session id', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>(
        `/api/v1/payments?search=${encodeURIComponent(needleSessionId)}`
      );
      expect(status).toBe(200);
      const ids = data.data!.map((p) => p.id);
      expect(ids).toContain(searchTxIds[0]);
    });

    it('finds a payment by Stripe payment intent id', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>(
        `/api/v1/payments?search=${encodeURIComponent(needlePaymentIntentId)}`
      );
      expect(status).toBe(200);
      const ids = data.data!.map((p) => p.id);
      expect(ids).toContain(searchTxIds[0]);
    });

    it('finds a payment by product name', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>(
        `/api/v1/payments?search=${encodeURIComponent(searchProductName)}`
      );
      expect(status).toBe(200);
      const ids = data.data!.map((p) => p.id);
      expect(ids).toContain(searchTxIds[0]);
    });

    it('treats % as a literal character, not a wildcard', async () => {
      // Stripe session/payment intent ids are constrained to [a-zA-Z0-9_] at
      // the database level, so a literal `%` can only come through a
      // realistic free-text field like the product name (e.g. "50% Off").
      const literalR = Math.random().toString(36).substring(7);
      const literalName = `Pct Deal 50%_${literalR}`;
      const decoyName = `Pct Deal 50XXXXXXXXXX_${literalR}`; // would match `%` as a wildcard if unescaped

      const { data: products, error: productsError } = await supabase
        .from('products')
        .insert([
          { name: literalName, slug: `pct-literal-${literalR}`, description: 'd', price: 1000, currency: 'USD', is_active: true },
          { name: decoyName, slug: `pct-decoy-${literalR}`, description: 'd', price: 1000, currency: 'USD', is_active: true },
        ])
        .select('id, name');
      if (productsError) throw productsError;
      const literalProductId = products!.find((p) => p.name === literalName)!.id;
      const decoyProductId = products!.find((p) => p.name === decoyName)!.id;

      const { data: rows, error } = await supabase
        .from('payment_transactions')
        .insert([
          { customer_email: `pct1-${literalR}@example.com`, amount: 1000, currency: 'USD', status: 'completed', stripe_payment_intent_id: `pi_pct1_${literalR}`, product_id: literalProductId, session_id: `cs_pct1_${literalR}` },
          { customer_email: `pct2-${literalR}@example.com`, amount: 1000, currency: 'USD', status: 'completed', stripe_payment_intent_id: `pi_pct2_${literalR}`, product_id: decoyProductId, session_id: `cs_pct2_${literalR}` },
        ])
        .select('id, product_id');
      if (error) throw error;
      searchTxIds.push(...rows!.map((row) => row.id));
      const literalTxId = rows!.find((row) => row.product_id === literalProductId)!.id;
      const decoyTxId = rows!.find((row) => row.product_id === decoyProductId)!.id;

      try {
        const { status, data } = await get<ApiResponse<Payment[]>>(
          `/api/v1/payments?search=${encodeURIComponent(literalName)}`
        );
        expect(status).toBe(200);
        const foundIds = data.data!.map((p) => p.id);
        expect(foundIds).toContain(literalTxId);
        expect(foundIds).not.toContain(decoyTxId);
      } finally {
        await supabase.from('products').delete().in('id', [literalProductId, decoyProductId]);
      }
    });

    it('treats _ as a literal character, not a single-character wildcard', async () => {
      const underscoreR = Math.random().toString(36).substring(7);
      const literalSessionId = `cs_us_${underscoreR}`;
      const decoySessionId = `cs_usX${underscoreR}`; // would match `_` as a single-char wildcard if unescaped

      const { data: rows, error } = await supabase
        .from('payment_transactions')
        .insert([
          { customer_email: `us1-${underscoreR}@example.com`, amount: 1000, currency: 'USD', status: 'completed', stripe_payment_intent_id: `pi_us1_${underscoreR}`, product_id: searchProductId, session_id: literalSessionId },
          { customer_email: `us2-${underscoreR}@example.com`, amount: 1000, currency: 'USD', status: 'completed', stripe_payment_intent_id: `pi_us2_${underscoreR}`, product_id: searchProductId, session_id: decoySessionId },
        ])
        .select('id, session_id');
      if (error) throw error;
      const ids = rows!.map((row) => row.id);
      searchTxIds.push(...ids);
      const literalId = rows!.find((row) => row.session_id === literalSessionId)!.id;
      const decoyId = rows!.find((row) => row.session_id === decoySessionId)!.id;

      const { status, data } = await get<ApiResponse<Payment[]>>(
        `/api/v1/payments?search=${encodeURIComponent(literalSessionId)}`
      );
      expect(status).toBe(200);
      const foundIds = data.data!.map((p) => p.id);
      expect(foundIds).toContain(literalId);
      expect(foundIds).not.toContain(decoyId);
    });

    it('does not let commas or parentheses in search rewrite the filter', async () => {
      const payload = encodeURIComponent(`${needleEmail},status.eq.refunded`);
      const { status, data } = await get<ApiResponse<Payment[]>>(`/api/v1/payments?search=${payload}`);
      expect(status).toBe(200);
      // The literal (garbage) search term matches nothing — it must not be parsed
      // as filter syntax that returns unrelated rows.
      expect(data.data!.length).toBe(0);
    });

    it('rejects search input over 200 characters', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>(`/api/v1/payments?search=${'a'.repeat(201)}`);
      expect(status).toBe(400);
      expect(data.error!.code).toBe('INVALID_INPUT');
    });

    it('paginates correctly within a filtered (searched) result set', async () => {
      // Two more rows sharing a distinct product so search + limit=1 pagination
      // can be exercised without picking up unrelated data.
      const pageR = Math.random().toString(36).substring(7);
      const { data: pageProduct, error: pageProductError } = await supabase
        .from('products')
        .insert({
          name: `Search Page Product ${pageR}`,
          slug: `search-page-product-${pageR}`,
          description: 'd',
          price: 1000,
          currency: 'USD',
          is_active: true,
        })
        .select('id')
        .single();
      if (pageProductError) throw pageProductError;

      const { data: rows, error } = await supabase
        .from('payment_transactions')
        .insert([
          { customer_email: `page1-${pageR}@example.com`, amount: 1000, currency: 'USD', status: 'completed', stripe_payment_intent_id: `pi_page1_${pageR}`, product_id: pageProduct.id, session_id: `cs_page1_${pageR}` },
          { customer_email: `page2-${pageR}@example.com`, amount: 1000, currency: 'USD', status: 'completed', stripe_payment_intent_id: `pi_page2_${pageR}`, product_id: pageProduct.id, session_id: `cs_page2_${pageR}` },
        ])
        .select('id');
      if (error) throw error;

      try {
        const search = encodeURIComponent(`Search Page Product ${pageR}`);
        const page1 = await get<ApiResponse<Payment[]>>(`/api/v1/payments?search=${search}&limit=1`);
        expect(page1.status).toBe(200);
        expect(page1.data.data!.length).toBe(1);
        expect(page1.data.pagination?.has_more).toBe(true);
        expect(page1.data.pagination?.next_cursor).toBeTruthy();

        const page2 = await get<ApiResponse<Payment[]>>(
          `/api/v1/payments?search=${search}&limit=1&cursor=${page1.data.pagination!.next_cursor}`
        );
        expect(page2.status).toBe(200);
        expect(page2.data.data!.length).toBe(1);
        expect(page2.data.pagination?.has_more).toBe(false);
        expect(page2.data.data![0].id).not.toBe(page1.data.data![0].id);

        const allIds = [page1.data.data![0].id, page2.data.data![0].id].sort();
        expect(allIds).toEqual(rows!.map((row) => row.id).sort());
      } finally {
        await supabase.from('payment_transactions').delete().in('id', rows!.map((row) => row.id));
        await supabase.from('products').delete().eq('id', pageProduct.id);
      }
    });
  });

  describe('GET /api/v1/payments/:id', () => {
    it('should return payment details', async () => {
      const { status, data } = await get<ApiResponse<Payment>>(`/api/v1/payments/${testTransactionId}`);

      expect(status).toBe(200);
      expect(data).toHaveProperty('data');
      expect(data.data!.id).toBe(testTransactionId);
      expect(data.data!.amount).toBe(9900);
      expect(data.data!.currency).toBe('PLN');
      expect(data.data!.status).toBe('completed');
      expect(data.data!).toHaveProperty('product');
      expect(data.data!.product.id).toBe(testProductId);
      expect(data.data!).toHaveProperty('stripe_payment_intent_id');
      expect(data.data!).toHaveProperty('created_at');
      expect(data.data!).toHaveProperty('updated_at');
    });

    it('names where an imported order came from, and nothing for an order placed in Sellf', async () => {
      const suffix = Math.random().toString(36).substring(2, 10);
      const batchId = crypto.randomUUID();
      const { error: batchError } = await supabase.from('import_batches').insert({ id: batchId, source_system: `paytest${suffix}`, created_by: process.env.TEST_AUTH_USER_ID! });
      if (batchError) throw batchError;
      const { data: imported, error: importError } = await supabase.from('payment_transactions').insert({
        customer_email: `imported-${suffix}@example.com`, amount: 19900, currency: 'PLN', status: 'completed', product_id: testProductId,
        payment_provider: 'import', pricing_snapshot_version: 1, paid_at: '2026-03-12T10:16:40Z', fulfillment_pending: false,
        source_system: `paytest${suffix}`, source_ref: '4512', source_gateway: 'przelewy24', import_batch_id: batchId,
      }).select('id').single();
      try {
        if (importError) throw importError;
        const fromImport = await get<ApiResponse<Record<string, unknown>>>(`/api/v1/payments/${imported.id}`);
        expect(fromImport.status).toBe(200);
        expect(fromImport.data.data).toMatchObject({ payment_provider: 'import', source_system: `paytest${suffix}`, source_ref: '4512', source_gateway: 'przelewy24' });
        const fromSellf = await get<ApiResponse<Record<string, unknown>>>(`/api/v1/payments/${testTransactionId}`);
        expect(fromSellf.data.data).toMatchObject({ source_system: null, source_ref: null, source_gateway: null });
      } finally {
        if (imported) await supabase.from('payment_transactions').delete().eq('id', imported.id);
        await supabase.from('import_batches').delete().eq('id', batchId);
      }
    });

    it('should return 404 for non-existent payment', async () => {
      const { status, data } = await get<ApiResponse<Payment>>(
        '/api/v1/payments/11111111-1111-4111-a111-111111111111'
      );

      expect(status).toBe(404);
      expect(data.error!.code).toBe('NOT_FOUND');
    });

    it('should return 400 for invalid payment ID format', async () => {
      const { status, data } = await get<ApiResponse<Payment>>('/api/v1/payments/invalid-id');

      expect(status).toBe(400);
      expect(data.error!.code).toBe('INVALID_INPUT');
    });

    it('should include refund info if payment was refunded', async () => {
      const randomStr = Math.random().toString(36).substring(7);

      // Create a refunded transaction
      const { data: refundedTx, error: txError } = await supabase
        .from('payment_transactions')
        .insert({
          customer_email: `refunded-${randomStr}@example.com`,
          amount: 5000,
          currency: 'PLN',
          status: 'refunded',
          stripe_payment_intent_id: `pi_refunded_${randomStr}`,
          product_id: testProductId,
          session_id: `cs_refunded_${randomStr}`,
          refund_id: `re_test_${randomStr}`,
          refunded_amount: 5000,
          refunded_at: new Date().toISOString(),
          refund_reason: 'requested_by_customer',
        })
        .select('id')
        .single();

      if (txError) throw txError;

      try {
        const { status, data } = await get<ApiResponse<Payment>>(`/api/v1/payments/${refundedTx.id}`);

        expect(status).toBe(200);
        expect(data.data!.status).toBe('refunded');
        expect(data.data!.refund).not.toBeNull();
        expect(data.data!.refund!.id).toBe(`re_test_${randomStr}`);
        expect(data.data!.refund!.amount).toBe(5000);
        expect(data.data!.refund!.reason).toBe('requested_by_customer');
      } finally {
        await supabase.from('payment_transactions').delete().eq('id', refundedTx.id);
      }
    });
  });

  describe('VAT tax snapshot surfacing (round-trip through the API)', () => {
    it('returns order totals + per-line tax fields on the payments list', async () => {
      const r = Math.random().toString(36).substring(7);
      const email = `tax-${r}@example.com`;
      const { data: tx, error: txErr } = await supabase
        .from('payment_transactions')
        .insert({
          customer_email: email, amount: 12300, currency: 'PLN', status: 'completed',
          stripe_payment_intent_id: `pi_tax_${r}`, product_id: testProductId, session_id: `cs_tax_${r}`,
          net_total: 10000, tax_total: 2300, tax_snapshot_status: 'captured',
        })
        .select('id').single();
      if (txErr) throw txErr;

      const { error: liErr } = await supabase.from('payment_line_items').insert({
        transaction_id: tx.id, product_id: testProductId, item_type: 'main_product',
        product_name: 'Tax LM', quantity: 1, unit_price: 123, total_price: 123, currency: 'PLN',
        net_amount: 10000, tax_amount: 2300, vat_rate: 23, tax_behavior: 'exclusive',
        taxability_reason: 'standard_rated', vat_exempt: false,
        tax_breakdown: [{ amount: 2300, taxableAmount: 10000, rate: 23 }],
      });
      if (liErr) throw liErr;

      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { status, data } = await get<ApiResponse<any[]>>(`/api/v1/payments?email=${encodeURIComponent(email)}`);
        expect(status).toBe(200);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const p = (data.data as any[]).find((x) => x.id === tx.id);
        expect(p).toBeTruthy();
        expect(p.net_total).toBe(10000);
        expect(p.tax_total).toBe(2300);
        expect(p.tax_snapshot_status).toBe('captured');
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const line = (p.line_items as any[]).find((l) => l.product_id === testProductId);
        expect(line).toBeTruthy();
        expect(line.net_amount).toBe(10000);
        expect(line.tax_amount).toBe(2300);
        expect(Number(line.vat_rate)).toBe(23);
        expect(line.tax_behavior).toBe('exclusive');
        expect(line.taxability_reason).toBe('standard_rated');
        expect(Array.isArray(line.tax_breakdown)).toBe(true);
      } finally {
        await supabase.from('payment_line_items').delete().eq('transaction_id', tx.id);
        await supabase.from('payment_transactions').delete().eq('id', tx.id);
      }
    });

    it('returns order-level tax fields on a single payment', async () => {
      const r = Math.random().toString(36).substring(7);
      const { data: tx, error: txErr } = await supabase
        .from('payment_transactions')
        .insert({
          customer_email: `tax1-${r}@example.com`, amount: 12300, currency: 'PLN', status: 'completed',
          stripe_payment_intent_id: `pi_tax1_${r}`, product_id: testProductId, session_id: `cs_tax1_${r}`,
          net_total: 10000, tax_total: 2300, tax_snapshot_status: 'captured',
        })
        .select('id').single();
      if (txErr) throw txErr;
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { status, data } = await get<ApiResponse<any>>(`/api/v1/payments/${tx.id}`);
        expect(status).toBe(200);
        expect(data.data.net_total).toBe(10000);
        expect(data.data.tax_total).toBe(2300);
        expect(data.data.tax_snapshot_status).toBe('captured');
      } finally {
        await supabase.from('payment_transactions').delete().eq('id', tx.id);
      }
    });
  });

  describe('Custom checkout fields surfacing', () => {
    let cfProductId: string;
    let cfTransactionId: string;
    const fieldId = 'fld_msg';
    const fieldValue = 'Dzieki za napiwek!';

    beforeAll(async () => {
      const randomStr = Math.random().toString(36).substring(7);
      const { data: product, error: productError } = await supabase
        .from('products')
        .insert({
          name: `CF Product ${randomStr}`,
          slug: `cf-product-${randomStr}`,
          description: 'Product with custom checkout fields',
          price: 5000,
          currency: 'PLN',
          is_active: true,
          custom_checkout_fields: [
            { id: fieldId, type: 'text', required: false, label: { pl: 'Wiadomość', en: 'Message' } },
          ],
        })
        .select('id')
        .single();
      if (productError) throw productError;
      cfProductId = product.id;

      const { data: tx, error: txError } = await supabase
        .from('payment_transactions')
        .insert({
          customer_email: `cf-${randomStr}@example.com`,
          amount: 5000,
          currency: 'PLN',
          status: 'completed',
          stripe_payment_intent_id: `pi_cf_${randomStr}`,
          product_id: cfProductId,
          session_id: `cs_cf_${randomStr}`,
          custom_field_values: { [fieldId]: fieldValue },
        })
        .select('id')
        .single();
      if (txError) throw txError;
      cfTransactionId = tx.id;
    });

    afterAll(async () => {
      if (cfTransactionId) await supabase.from('payment_transactions').delete().eq('id', cfTransactionId);
      if (cfProductId) await supabase.from('products').delete().eq('id', cfProductId);
    });

    it('list endpoint surfaces custom_field_values + product.custom_checkout_fields', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>(`/api/v1/payments?product_id=${cfProductId}`);
      expect(status).toBe(200);
      const item = data.data!.find((p) => p.id === cfTransactionId);
      expect(item).toBeDefined();
      expect(item!.custom_field_values).toEqual({ [fieldId]: fieldValue });
      expect(item!.product.custom_checkout_fields).toHaveLength(1);
      expect(item!.product.custom_checkout_fields![0].id).toBe(fieldId);
    });

    it('detail endpoint surfaces custom_field_values + product.custom_checkout_fields', async () => {
      const { status, data } = await get<ApiResponse<Payment>>(`/api/v1/payments/${cfTransactionId}`);
      expect(status).toBe(200);
      expect(data.data!.custom_field_values).toEqual({ [fieldId]: fieldValue });
      expect(data.data!.product.custom_checkout_fields).toHaveLength(1);
      expect(data.data!.product.custom_checkout_fields![0].id).toBe(fieldId);
    });
  });

  describe('GET /api/v1/payments/stats', () => {
    it('should return payment statistics', async () => {
      const { status, data } = await get<ApiResponse<PaymentStats>>('/api/v1/payments/stats');

      expect(status).toBe(200);
      expect(data.data).toBeDefined();
      expect(typeof data.data!.total_revenue).toBe('number');
      expect(typeof data.data!.total_transactions).toBe('number');
    });

    it('should support period filter', async () => {
      const { status, data } = await get<ApiResponse<PaymentStats>>('/api/v1/payments/stats?period=30d');

      expect(status).toBe(200);
      expect(data.data).toBeDefined();
    });
  });

  describe('POST /api/v1/payments/:id/refund', () => {
    it('should return 404 for non-existent payment', async () => {
      const { status, data } = await post<ApiResponse<Payment>>(
        '/api/v1/payments/11111111-1111-4111-a111-111111111111/refund',
        {}
      );

      expect(status).toBe(404);
      expect(data.error!.code).toBe('NOT_FOUND');
    });

    it('should return 400 for invalid payment ID format', async () => {
      const { status, data } = await post<ApiResponse<Payment>>('/api/v1/payments/invalid-id/refund', {});

      expect(status).toBe(400);
      expect(data.error!.code).toBe('INVALID_INPUT');
    });

    it('should return 400 for invalid refund reason', async () => {
      const { status, data } = await post<ApiResponse<Payment>>(
        `/api/v1/payments/${testTransactionId}/refund`,
        { reason: 'invalid_reason' }
      );

      expect(status).toBe(400);
      expect(data.error!.code).toBe('INVALID_INPUT');
      expect(data.error!.message.toLowerCase()).toContain('reason');
    });

    it('should return 400 for negative refund amount', async () => {
      const { status, data } = await post<ApiResponse<Payment>>(
        `/api/v1/payments/${testTransactionId}/refund`,
        { amount: -100 }
      );

      expect(status).toBe(400);
      expect(data.error!.code).toBe('INVALID_INPUT');
    });

    it('should return 400 for refund amount exceeding available', async () => {
      const { status, data } = await post<ApiResponse<Payment>>(
        `/api/v1/payments/${testTransactionId}/refund`,
        { amount: 999999999 }
      );

      expect(status).toBe(400);
      expect(data.error!.code).toBe('INVALID_INPUT');
      expect(data.error!.message.toLowerCase()).toContain('exceed');
    });
  });

  describe('date_to given as a date', () => {
    const email = `date-to-${crypto.randomUUID()}@example.com`;
    let paymentId: string;
    beforeAll(async () => {
      const { data, error } = await supabase.from('payment_transactions').insert({
        customer_email: email, amount: 1000, currency: 'PLN', status: 'completed', product_id: testProductId,
        session_id: `cs_test_${crypto.randomUUID().replaceAll('-', '')}`, created_at: '2026-03-15T15:30:00Z',
      }).select('id').single();
      if (error) throw error;
      paymentId = data.id;
    });
    afterAll(async () => { await supabase.from('payment_transactions').delete().eq('id', paymentId); });

    it('list: includes the whole day named by date_to', async () => {
      const day = await get<ApiResponse<Payment[]>>(`/api/v1/payments?email=${encodeURIComponent(email)}&date_from=2026-03-15&date_to=2026-03-15`);
      expect(day.status).toBe(200);
      expect(day.data.data!.map((payment) => payment.id)).toEqual([paymentId]);
      const before = await get<ApiResponse<Payment[]>>(`/api/v1/payments?email=${encodeURIComponent(email)}&date_to=2026-03-14`);
      expect(before.data.data).toEqual([]);
      const instant = await get<ApiResponse<Payment[]>>(`/api/v1/payments?email=${encodeURIComponent(email)}&date_to=2026-03-15T15:00:00Z`);
      expect(instant.data.data).toEqual([]);
    });

    it('CSV export: includes the whole day named by date_to', async () => {
      const response = await fetch(`${API_URL}/api/v1/payments/export`, {
        method: 'POST', headers: { 'X-API-Key': await createTestApiKey(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ search: email, date_from: '2026-03-15', date_to: '2026-03-15' }),
      });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain(paymentId);
    });
  });

  describe('POST /api/v1/payments/export', () => {
    it('initiates payment export', async () => {
      const { status, data } = await post<ApiResponse<{ export_id: string; status: string }>>(
        '/api/v1/payments/export',
        {
          date_from: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
          date_to: new Date().toISOString().split('T')[0],
          format: 'csv',
        }
      );

      if (status === 200 || status === 201) {
        // Export started successfully — response should be CSV or contain export data
        expect(data).toBeDefined();
      } else if (status === 400) {
        expect(data.error).toBeDefined();
      } else {
        expect.fail(`Expected status 200, 201, or 400 but got ${status}`);
      }
    });
  });

  describe('Cursor Pagination', () => {
    it('should support cursor-based pagination', async () => {
      const response1 = await get<ApiResponse<Payment[]>>('/api/v1/payments?limit=1');
      expect(response1.status).toBe(200);
      expect(response1.data.pagination?.has_more).toBe(true);
      expect(response1.data.pagination?.next_cursor).toBeTruthy();

      const response2 = await get<ApiResponse<Payment[]>>(
        `/api/v1/payments?limit=1&cursor=${response1.data.pagination!.next_cursor}`
      );
      expect(response2.status).toBe(200);
      expect(response2.data.data!.length).toBeGreaterThan(0);
      expect(response2.data.data![0].id).not.toBe(response1.data.data![0].id);
    });

    it('should return 400 for invalid cursor format', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>('/api/v1/payments?cursor=invalid-cursor');

      expect(status).toBe(400);
      expect(data.error!.code).toBe('INVALID_INPUT');
    });
  });

  describe('Response Format', () => {
    it('should use standardized success response format', async () => {
      const { status, data } = await get<ApiResponse<Payment>>(`/api/v1/payments/${testTransactionId}`);

      expect(status).toBe(200);
      expect(data).toHaveProperty('data');
      expect(data.data).toHaveProperty('id');
      expect(data.data).toHaveProperty('amount');
      expect(data.data).toHaveProperty('currency');
      expect(data.data).toHaveProperty('status');
      expect(data.data).toHaveProperty('created_at');
    });

    it('should use standardized error response format', async () => {
      const { status, data } = await get<ApiResponse<Payment>>('/api/v1/payments/invalid-id');

      expect(status).toBe(400);
      expect(data).toHaveProperty('error');
      expect(data.error).toHaveProperty('code');
      expect(data.error).toHaveProperty('message');
      expect(typeof data.error!.code).toBe('string');
      expect(typeof data.error!.message).toBe('string');
    });

    it('should include pagination in list responses', async () => {
      const { status, data } = await get<ApiResponse<Payment[]>>('/api/v1/payments');

      expect(status).toBe(200);
      expect(data).toHaveProperty('pagination');
      expect(data.pagination).toHaveProperty('next_cursor');
      expect(data.pagination).toHaveProperty('has_more');
      expect(typeof data.pagination!.has_more).toBe('boolean');
    });
  });

  // ===== PATCH /api/v1/payments/:id (metadata update) =====

  describe('PATCH /api/v1/payments/:id — metadata update', () => {
    it('should merge metadata with existing data', async () => {
      const { status, data } = await patch<ApiResponse<{ id: string; metadata: Record<string, unknown> }>>(
        `/api/v1/payments/${testTransactionId}`,
        { metadata: { license: { key: 'payload.signature', domain: 'test.com' } } }
      );

      expect(status).toBe(200);
      expect(data.data?.metadata).toHaveProperty('test', true); // original preserved
      expect(data.data?.metadata).toHaveProperty('license');
      expect((data.data?.metadata as any).license.domain).toBe('test.com');
    });

    it('should preserve existing metadata on subsequent merges', async () => {
      const { status, data } = await patch<ApiResponse<{ id: string; metadata: Record<string, unknown> }>>(
        `/api/v1/payments/${testTransactionId}`,
        { metadata: { notes: 'VIP customer' } }
      );

      expect(status).toBe(200);
      // Both previous fields preserved
      expect(data.data?.metadata).toHaveProperty('test', true);
      expect(data.data?.metadata).toHaveProperty('license');
      expect(data.data?.metadata).toHaveProperty('notes', 'VIP customer');
    });

    it('should reject request without metadata field', async () => {
      const { status } = await patch(`/api/v1/payments/${testTransactionId}`, {});
      expect(status).toBe(400);
    });

    it('should reject non-object metadata', async () => {
      const { status } = await patch(`/api/v1/payments/${testTransactionId}`, { metadata: 'string' });
      expect(status).toBe(400);
    });

    it('should reject array metadata', async () => {
      const { status } = await patch(`/api/v1/payments/${testTransactionId}`, { metadata: [1, 2, 3] });
      expect(status).toBe(400);
    });

    it('should reject extra fields beyond metadata', async () => {
      const { status, data } = await patch<ApiResponse<never>>(
        `/api/v1/payments/${testTransactionId}`,
        { metadata: { ok: true }, status: 'refunded', amount: 0 }
      );

      expect(status).toBe(400);
      expect((data as any).error?.message).toMatch(/Only metadata/);
    });

    it('should reject PATCH on non-existent payment', async () => {
      const { status } = await patch(
        '/api/v1/payments/00000000-0000-0000-0000-000000000000',
        { metadata: { test: true } }
      );
      expect(status).toBe(404);
    });

    it('should reject PATCH with invalid UUID', async () => {
      const { status } = await patch(
        '/api/v1/payments/not-a-uuid',
        { metadata: { test: true } }
      );
      expect(status).toBe(400);
    });

    it('should not modify amount, status, or other fields via metadata', async () => {
      // First patch metadata
      await patch(`/api/v1/payments/${testTransactionId}`, {
        metadata: { attempted_status_change: 'refunded' }
      });

      // Verify actual status unchanged
      const { data } = await get<ApiResponse<Payment>>(`/api/v1/payments/${testTransactionId}`);
      expect(data.data?.status).toBe('completed');
      expect(data.data?.amount).toBe(9900);
    });
  });
});
