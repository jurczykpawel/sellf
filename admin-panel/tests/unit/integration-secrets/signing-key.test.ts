/** A seller revokes a retired signing key: it leaves the public key list and cannot come back. */
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { cleanup, db, license, makeProduct, signedInAdmin, sql, tag } from './shop';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import { issueLicense } from '@/lib/license-keys/issue';
import { verifySellfLicense, type SellfPublicKey } from '@/lib/license-keys/sdk';
import { generateSellerLicenseKey, getRetiredLicenseKeys, revokeSellerLicenseKey, uploadSellerLicenseKey } from '@/lib/actions/license-config';
import { GET as jwks } from '@/app/api/licenses/jwks/route';

vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(), checkRateLimit: async () => true }));

const admin = await signedInAdmin();
const client = await db();
const product = await makeProduct({ seller_id: admin.userId, issue_license_on_purchase: true, license_tier: 'pro' });
cleanup(async () => { sql(`DELETE FROM public.issued_licenses WHERE product_id='${product.id}'; DELETE FROM public.seller_license_keys WHERE original_seller_id='${admin.userId}'; DELETE FROM public.audit_log WHERE table_name='seller_license_keys' AND performed_by='${admin.userId}';`); });

const published = async () => (await (await jwks(new NextRequest(`http://localhost/api/licenses/jwks?seller=${admin.userId}`))).json()).keys as SellfPublicKey[];
const sign = async () => (await issueLicense(client, { productId: product.id, email: `key-buyer-${tag()}@example.com`, orderId: `order_${randomUUID()}` }))!.token;
const verifies = async (token: string) => verifySellfLicense(token, { keys: await published() }).valid;
async function ownKey() {
  const pair = generateSellerKeypair();
  await storeSellerKey(client, { sellerId: admin.userId, ...pair, custody: 'byok' });
  return pair;
}

describe('revoking a signing key', () => {
  it('a planned change alone keeps older licenses working', async () => {
    await ownKey();
    const old = await sign();
    await ownKey();
    expect(await verifies(old)).toBe(true);
  });

  it('a retired key with 3 valid licenses leaves the public list; newer licenses keep working', async () => {
    const leaked = await ownKey();
    const old = [await sign(), await sign(), await sign()];
    await ownKey();
    const fresh = await sign();
    const listed = (await getRetiredLicenseKeys()).data!.find(key => key.kid === leaked.kid)!;
    expect(listed).toMatchObject({ validLicenses: 3 });
    expect(Date.parse(listed.createdAt)).toBeGreaterThan(0);

    expect(await revokeSellerLicenseKey(leaked.kid)).toMatchObject({ success: true, data: { licenses: 3 } });

    expect((await published()).map(key => key.kid)).not.toContain(leaked.kid);
    for (const token of old) expect(await verifies(token)).toBe(false);
    expect(await verifies(fresh)).toBe(true);
    expect((await getRetiredLicenseKeys()).data!.find(key => key.kid === leaked.kid)).toMatchObject({ revoked: true, reissue: null });
    const audit = sql(`SELECT new_values FROM public.audit_log WHERE table_name='seller_license_keys' AND performed_by='${admin.userId}' AND new_values->>'kid'='${leaked.kid}';`);
    expect(JSON.parse(audit)).toMatchObject({ kid: leaked.kid, licenses: 3 });
  });

  it('refuses the key that signs now', async () => {
    const active = await ownKey();
    expect(await revokeSellerLicenseKey(active.kid)).toMatchObject({ success: false, errorCode: 'KEY_ACTIVE' });
    expect((await published()).map(key => key.kid)).toContain(active.kid);
  });

  it('refuses a revoked key uploaded again', async () => {
    const leaked = await ownKey();
    const current = await ownKey();
    await revokeSellerLicenseKey(leaked.kid);
    expect(await uploadSellerLicenseKey(leaked.privateKeyPem)).toMatchObject({ success: false, errorCode: 'KEY_REVOKED' });
    expect((await published()).map(key => key.kid)).toEqual(expect.arrayContaining([current.kid]));
    expect((await published()).map(key => key.kid)).not.toContain(leaked.kid);
  });

  it('keeps the key revoked when the upload arrives while the revocation is still open', async () => {
    const leaked = await ownKey();
    await ownKey();
    const other = spawn('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt']);
    let output = '';
    other.stdout.on('data', chunk => { output += chunk; });
    other.stdin.write(`BEGIN; SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);\nSELECT public.revoke_seller_license_key('${admin.userId}','${leaked.kid}');\n\\echo held\n`);
    await vi.waitFor(() => expect(output).toContain('held'), 10_000);
    const upload = uploadSellerLicenseKey(leaked.privateKeyPem);
    await vi.waitFor(() => expect(sql(`SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND NOT granted;`)).not.toBe('0'), 10_000);
    const closed = new Promise(resolve => other.on('close', resolve));
    other.stdin.end('COMMIT;\n');
    await closed;
    expect(await upload).toMatchObject({ success: false, errorCode: 'KEY_REVOKED' });
    expect((await published()).map(key => key.kid)).not.toContain(leaked.kid);
  });

  it('works without a Pro license and is refused in demo mode', async () => {
    const leaked = await ownKey();
    await ownKey();
    license.licensed = false;
    vi.stubEnv('DEMO_MODE', 'true');
    try {
      expect(await revokeSellerLicenseKey(leaked.kid)).toMatchObject({ success: false, errorCode: 'DEMO_MODE' });
      vi.stubEnv('DEMO_MODE', '');
      expect(await generateSellerLicenseKey()).toMatchObject({ success: false, errorCode: 'FORBIDDEN' });
      expect(await revokeSellerLicenseKey(leaked.kid)).toMatchObject({ success: true });
    } finally {
      license.licensed = true;
      vi.unstubAllEnvs();
    }
  });
});
