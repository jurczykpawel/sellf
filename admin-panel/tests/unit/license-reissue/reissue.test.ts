/** Which licenses get a key from the current signing key after a revocation, and how they are signed. */
import { describe, expect, it } from 'vitest';
import { licenseShop, sql } from './shop';
import { parseLicenseClaims, signLicense } from '@/lib/license-keys/format';
import { runLicenseReissue } from '@/lib/license-keys/reissue';
import { revokeSellerLicenseKey } from '@/lib/actions/license-config';
import { createHash } from 'node:crypto';

const shop = await licenseShop();
const reissues = (ids: string[]) => sql(`SELECT count(*) FROM public.license_reissues WHERE license_id IN ('${ids.join("','")}');`);
const events = (id: string) => sql(`SELECT count(*) FROM public.business_events WHERE event_type='license.reissued' AND payload->'licenseRow'->>'id'='${id}';`);

describe('licenses that get a new key', () => {
  it('a planned key change alone leaves every license as it was', async () => {
    await shop.ownKey();
    const old = await shop.issue();
    await shop.ownKey();
    await runLicenseReissue(shop.client);
    expect((await shop.row(old.id)).license_key).toBe(old.token);
    expect(await shop.verifies(old.token)).toBe(true);
    expect(reissues([old.id])).toBe('0');
  });

  it('a revocation without sending new licenses leaves them as they were', async () => {
    const leaked = await shop.ownKey();
    const old = await shop.issue();
    await shop.ownKey();
    await revokeSellerLicenseKey(leaked.kid);
    await runLicenseReissue(shop.client);
    expect((await shop.row(old.id)).license_key).toBe(old.token);
  });

  it('keeps every claim of the old license and changes the key only', async () => {
    const leaked = await shop.ownKey();
    const exp = new Date(Date.now() + 200 * 86400_000);
    const old = await shop.issue({ domain: 'example.com', accessExpiresAt: exp.toISOString() });
    const custom = signLicense({ ...parseLicenseClaims(old.token)!, custom_seats: '5' }, leaked.privateKeyPem);
    sql(`UPDATE public.issued_licenses SET license_key='${custom}' WHERE id='${old.id}';`);
    const before = await shop.row(old.id);
    const current = await shop.ownKey();
    expect(await revokeSellerLicenseKey(leaked.kid, true)).toMatchObject({ success: true });

    await runLicenseReissue(shop.client);

    const after = await shop.row(old.id);
    expect(parseLicenseClaims(after.license_key)).toEqual({ ...parseLicenseClaims(custom)!, kid: current.kid });
    expect(after).toMatchObject({ kid: current.kid, order_id: before.order_id, expires_at: before.expires_at, license_domain: 'example.com', revoked_at: null });
    expect(await shop.verifies(custom)).toBe(false);
    expect(await shop.verifies(after.license_key)).toBe(true);
    expect(sql(`SELECT previous_kid || ' ' || old_token_sha256 FROM public.license_reissues WHERE license_id='${old.id}';`))
      .toBe(`${leaked.kid} ${createHash('sha256').update(custom).digest('hex')}`);
  });

  it('skips revoked and expired licenses, and takes one restored later', async () => {
    const leaked = await shop.ownKey();
    const revoked = await shop.issue();
    const expired = await shop.issue();
    sql(`UPDATE public.issued_licenses SET revoked_at=now() WHERE id='${revoked.id}';
      UPDATE public.issued_licenses SET expires_at=now()-interval '1 day' WHERE id='${expired.id}';`);
    await shop.ownKey();
    await revokeSellerLicenseKey(leaked.kid, true);

    await runLicenseReissue(shop.client);
    expect((await shop.row(revoked.id)).license_key).toBe(revoked.token);
    expect((await shop.row(expired.id)).license_key).toBe(expired.token);
    expect(reissues([revoked.id, expired.id])).toBe('0');

    sql(`UPDATE public.issued_licenses SET revoked_at=NULL WHERE id='${revoked.id}';`);
    await runLicenseReissue(shop.client);
    expect((await shop.row(revoked.id)).license_key).not.toBe(revoked.token);
  });
});

describe('signing in the background', () => {
  it('two processes at once change a license once', async () => {
    const leaked = await shop.ownKey();
    const old = await shop.issue();
    await shop.ownKey();
    await revokeSellerLicenseKey(leaked.kid, true);
    await Promise.all([runLicenseReissue(shop.client), runLicenseReissue(shop.client)]);
    expect([reissues([old.id]), events(old.id)]).toEqual(['1', '1']);
  });

  it('finishes 60 licenses over several runs', async () => {
    const leaked = await shop.ownKey();
    const old = [];
    for (let i = 0; i < 60; i++) old.push(await shop.issue());
    await shop.ownKey();
    await revokeSellerLicenseKey(leaked.kid, true);
    const ids = old.map(license => license.id);

    await runLicenseReissue(shop.client);
    expect(Number(reissues(ids))).toBeLessThanOrEqual(25);
    for (let i = 0; i < 4; i++) await runLicenseReissue(shop.client);
    expect(reissues(ids)).toBe('60');
  }, 180_000);

  it('a license revoked while it is signed stays revoked without a new key', async () => {
    const leaked = await shop.ownKey();
    const old = await shop.issue();
    await shop.ownKey();
    await revokeSellerLicenseKey(leaked.kid, true);
    const client = Object.create(shop.client) as typeof shop.client;
    client.rpc = ((name: string, args: never) => {
      if (name === 'reissue_license') sql(`UPDATE public.issued_licenses SET revoked_at=now() WHERE id='${old.id}';`);
      return shop.client.rpc(name as never, args);
    }) as typeof client.rpc;
    await runLicenseReissue(client);
    const after = await shop.row(old.id);
    expect(after.license_key).toBe(old.token);
    expect(after.revoked_at).not.toBeNull();
    expect(reissues([old.id])).toBe('0');
  });

  it('without an active key the license waits for the next run; no Pro license is needed', async () => {
    const leaked = await shop.ownKey();
    const old = await shop.issue();
    await shop.ownKey();
    await revokeSellerLicenseKey(leaked.kid, true);
    sql(`UPDATE public.seller_license_keys SET is_active=false WHERE original_seller_id='${shop.admin.userId}';`);
    await runLicenseReissue(shop.client);
    expect((await shop.row(old.id)).license_key).toBe(old.token);

    const current = await shop.ownKey();
    const { license } = await import('./shop');
    license.licensed = false;
    try {
      await runLicenseReissue(shop.client);
    } finally {
      license.licensed = true;
    }
    expect((await shop.row(old.id)).kid).toBe(current.kid);
  });

  it('is closed to buyers and visitors', async () => {
    expect(sql(`SELECT count(*) FROM information_schema.role_table_grants WHERE table_name='license_reissues' AND grantee IN ('anon','authenticated','PUBLIC');`)).toBe('0');
    for (const fn of ['reissue_license', 'licenses_due_reissue', 'request_license_reissue']) {
      expect(sql(`SELECT bool_or(has_function_privilege(r, p.oid, 'EXECUTE')) FROM pg_proc p, unnest(ARRAY['anon','authenticated']) r WHERE p.proname='${fn}';`)).toBe('f');
    }
  });
});
