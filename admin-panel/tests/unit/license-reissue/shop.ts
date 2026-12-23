/**
 * License reissue tests on the real database: own seller, keys, products and buyers.
 * Import this file first. REQUIRES: Supabase running locally.
 */
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { cleanup, db, makeProduct, signedInAdmin, sql, tag } from '../integration-secrets/shop';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import { issueLicense, type IssueLicenseInput } from '@/lib/license-keys/issue';
import { verifySellfLicense, type SellfPublicKey } from '@/lib/license-keys/sdk';
import { GET as jwks } from '@/app/api/licenses/jwks/route';

export * from '../integration-secrets/shop';

/** A seller with a product that issues licenses, and helpers narrowed to that seller. */
export async function licenseShop() {
  const admin = await signedInAdmin();
  const client = await db();
  const run = tag();
  const emails: string[] = [];
  const buyer = () => {
    const email = `reissue-${run}-${emails.length}@example.com`;
    emails.push(email);
    return email;
  };
  const product = async (fields: Record<string, unknown> = {}) =>
    makeProduct({ seller_id: admin.userId, issue_license_on_purchase: true, license_tier: 'pro', ...fields });
  const first = await product();
  cleanup(async () => {
    sql(`DELETE FROM public.issued_licenses WHERE original_seller_id='${admin.userId}';
      DELETE FROM public.seller_license_keys WHERE original_seller_id='${admin.userId}';
      DELETE FROM public.audit_log WHERE table_name='seller_license_keys' AND performed_by='${admin.userId}';
      DELETE FROM public.auth_mail_retries WHERE email LIKE 'reissue-${run}-%';
      DELETE FROM auth.users WHERE email LIKE 'reissue-${run}-%';`);
  });

  return {
    admin,
    client,
    buyer,
    product,
    first,
    async ownKey() {
      const pair = generateSellerKeypair();
      await storeSellerKey(client, { sellerId: admin.userId, ...pair, custody: 'byok' });
      return pair;
    },
    async issue(input: Partial<IssueLicenseInput> = {}) {
      const result = await issueLicense(client, { productId: first.id, email: buyer(), orderId: `order_${randomUUID()}`, source: 'manual', ...input });
      return { id: result!.id!, token: result!.token };
    },
    async row(id: string) {
      const { data, error } = await client.from('issued_licenses').select('*').eq('id', id).single();
      if (error) throw error;
      return data;
    },
    async published() {
      const response = await jwks(new NextRequest(`http://localhost/api/licenses/jwks?seller=${admin.userId}`));
      return (await response.json()).keys as SellfPublicKey[];
    },
    async verifies(token: string) {
      return verifySellfLicense(token, { keys: await this.published() }).valid;
    },
  };
}
