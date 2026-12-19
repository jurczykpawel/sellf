/**
 * crlUrl in license responses and webhooks is a URL the consumer can call as given, like jwksUrl:
 * it carries the revocation-list bucket (prefix) of that license's order.
 *
 * @see src/lib/license-keys/crl-url.ts @see src/app/api/licenses/revoked/route.ts
 */
import { createHash } from 'node:crypto';
import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc }) }));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true }));

import { GET } from '@/app/api/licenses/revoked/route';
import { toLicenseApiView } from '@/lib/license-keys/api-view';
import { buildLicenseRevokeWebhookData } from '@/lib/services/license-revoke-webhook-payload';

const seller = '6b0f9c1e-3c55-4a43-9b8e-0f6a2d1e4c11';
const order = 'pi_3QexampleOrder';
const hash = createHash('sha256').update(order).digest('hex');
const row = { id: 'lic-1', product_id: 'prod-1', email: 'buyer@example.com', order_id: order, kid: 'k1', license_key: '', license_domain: null,
  issuance_source: 'purchase', issued_at: null, expires_at: null, revoked_at: null, revoked_by_dispute_id: null, original_seller_id: seller,
  products: { name: 'Plugin', slug: 'plugin', license_tier: null } };

it.each([
  ['GET /api/v1/licenses/{id}', () => toLicenseApiView(row as never, 'https://shop.example').crlUrl],
  ['license.revoked webhook', () => buildLicenseRevokeWebhookData(row as never, 'https://shop.example').crlUrl],
])('%s gives a crlUrl that answers with the bucket holding this license', async (_where, crlUrl) => {
  const url = crlUrl();
  expect(url).toBe(`https://shop.example/api/licenses/revoked?seller=${seller}&prefix=${hash.slice(0, 4)}`);
  rpc.mockResolvedValue({ data: [{ order_hash: hash }], error: null });
  const response = await GET(new NextRequest(url));
  expect(response.status).toBe(200);
  expect((await response.json()).order_hashes).toContain(hash);
});
