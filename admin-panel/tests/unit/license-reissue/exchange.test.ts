/** POST /api/licenses/exchange: an application holding a replaced key gets the current one. */
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { licenseShop, session, sql } from './shop';
import { POST } from '@/app/api/licenses/exchange/route';
import { parseLicenseClaims, signLicense } from '@/lib/license-keys/format';
import { generateSellerKeypair } from '@/lib/license-keys/keys';
import { runLicenseReissue } from '@/lib/license-keys/reissue';
import { revokeSellerLicenseKey } from '@/lib/actions/license-config';
import { fulfillPaidOrder } from '@/lib/services/fulfill-paid-order';

const shop = await licenseShop();

async function exchange(body: unknown, ip = '203.0.113.7') {
  session.headers = { 'x-forwarded-for': ip };
  const response = await POST(new NextRequest('http://localhost/api/licenses/exchange',
    { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }));
  return { status: response.status, body: await response.json(), cache: response.headers.get('cache-control') };
}
const ask = (token: string) => exchange({ license_key: token });
async function replaceKey() {
  const leaked = await shop.ownKey();
  return async () => {
    await shop.ownKey();
    await revokeSellerLicenseKey(leaked.kid, true);
    await runLicenseReissue(shop.client);
    return leaked;
  };
}

describe('exchanging a replaced license key', () => {
  it('runs the whole way from a purchase to the new key', async () => {
    const leak = await replaceKey();
    const email = shop.buyer();
    const { data: order, error } = await shop.client.from('payment_transactions').insert({
      pricing_snapshot_version: 1, product_id: shop.first.id, customer_email: email, amount: 20, currency: 'USD',
      status: 'completed', payment_provider: 'bank_transfer', fulfillment_pending: true,
    } as never).select('id').single();
    expect(error?.message).toBeUndefined();
    try {
      await fulfillPaidOrder({ supabase: shop.client, transactionId: order!.id, productId: shop.first.id, customerEmail: email, amount: 2000, currency: 'USD', provider: { kind: 'offline' } });
      const bought = (await shop.client.from('issued_licenses').select('id, license_key').eq('email', email).single()).data!;
      expect(await shop.verifies(bought.license_key)).toBe(true);
      await leak();

      const current = (await shop.row(bought.id)).license_key;
      expect(await shop.verifies(bought.license_key)).toBe(false);
      expect(await shop.verifies(current)).toBe(true);
      expect(await ask(bought.license_key)).toEqual({ status: 200, body: { license_key: current }, cache: 'no-store' });
    } finally {
      sql(`DELETE FROM public.issued_licenses WHERE email='${email}'; DELETE FROM public.payment_transactions WHERE id='${order!.id}';`);
    }
  });

  it('gives the current key to an application two revocations behind', async () => {
    const first = await replaceKey();
    const old = await shop.issue();
    await first();
    const second = await (async () => {
      const kid = (await shop.row(old.id)).kid;
      await shop.ownKey();
      await revokeSellerLicenseKey(kid, true);
      await runLicenseReissue(shop.client);
      return (await shop.row(old.id)).license_key;
    })();
    expect((await ask(old.token)).body).toEqual({ license_key: second });
  });

  it('answers the same 404 for every refusal', async () => {
    const leak = await replaceKey();
    const [refunded, expired, forged, working] = [await shop.issue(), await shop.issue(), await shop.issue(), await shop.issue()];
    sql(`UPDATE public.issued_licenses SET expires_at=now()+interval '1 day' WHERE id='${expired.id}';`);
    const leaked = await leak();
    sql(`UPDATE public.issued_licenses SET revoked_at=now() WHERE id='${refunded.id}';
      UPDATE public.issued_licenses SET expires_at=now()-interval '1 day' WHERE id='${expired.id}';`);
    // The thief holds the signing key and knows the order and the address, not the token the buyer got.
    const forgery = signLicense({ ...parseLicenseClaims(forged.token)!, tier: 'enterprise' }, leaked.privateKeyPem);
    const other = signLicense(parseLicenseClaims(forged.token)!, generateSellerKeypair().privateKeyPem);
    const stillWorking = (await shop.row(working.id)).license_key;
    const answers = [];
    for (const token of [refunded.token, expired.token, forgery, other, stillWorking, 'unknown.token']) answers.push(await ask(token));
    expect(answers).toEqual(Array(6).fill(answers[0]));
    expect(answers[0]).toMatchObject({ status: 404, cache: 'no-store' });
  });

  it('refuses a body over 8 KB or without a key', async () => {
    expect((await exchange({ license_key: 'a'.repeat(9000) })).status).toBe(413);
    expect((await exchange('{')).status).toBe(400);
    expect((await exchange({})).status).toBe(400);
  });

  it('takes 10 requests a minute from one network', async () => {
    vi.stubEnv('RATE_LIMIT_TEST_MODE', 'true');
    vi.stubEnv('TRUSTED_PROXY', 'true');
    const network = `198.51.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    try {
      const statuses = [];
      for (let i = 0; i < 11; i++) statuses.push((await exchange({ license_key: 'unknown.token' }, network)).status);
      // A window boundary inside the loop lets one more through.
      expect(statuses.slice(0, 10)).toEqual(Array(10).fill(404));
      expect(statuses[10]).toBe(429);
    } finally {
      sql(`DELETE FROM public.application_rate_limits WHERE action_type='licenses_exchange';`);
      vi.unstubAllEnvs();
    }
  });
});
