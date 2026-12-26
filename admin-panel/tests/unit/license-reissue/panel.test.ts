/** The panel: progress of a revoked key, sending the new licenses later, and demo mode. */
import { describe, expect, it, vi } from 'vitest';
import { licenseShop, license, sql } from './shop';
import { runLicenseReissue } from '@/lib/license-keys/reissue';
import { getRetiredLicenseKeys, requestLicenseReissue, revokeSellerLicenseKey } from '@/lib/actions/license-config';

const shop = await licenseShop();
const listed = async (kid: string) => (await getRetiredLicenseKeys()).data!.find(key => key.kid === kid);
const audit = (kid: string) => sql(`SELECT new_values->>'action' FROM public.audit_log WHERE table_name='seller_license_keys' AND new_values->>'kid'='${kid}' ORDER BY performed_at;`).split('\n');

describe('a revoked key in the panel', () => {
  it('counts the new licenses sent so far', async () => {
    const leaked = await shop.ownKey();
    await shop.issue();
    await shop.issue();
    await shop.ownKey();
    expect(await listed(leaked.kid)).toMatchObject({ revoked: false, validLicenses: 2, reissue: null });
    await revokeSellerLicenseKey(leaked.kid, true);
    expect(await listed(leaked.kid)).toMatchObject({ revoked: true, validLicenses: 2, reissue: { done: 0, total: 2 } });
    await runLicenseReissue(shop.client);
    expect(await listed(leaked.kid)).toMatchObject({ revoked: true, validLicenses: 0, reissue: { done: 2, total: 2 } });
  });

  it('sends the new licenses later, with its own audit entry and without a Pro license', async () => {
    const leaked = await shop.ownKey();
    const old = await shop.issue();
    await shop.ownKey();
    await revokeSellerLicenseKey(leaked.kid);
    expect(await listed(leaked.kid)).toMatchObject({ revoked: true, validLicenses: 1, reissue: null });
    license.licensed = false;
    try {
      vi.stubEnv('DEMO_MODE', 'true');
      expect(await requestLicenseReissue(leaked.kid)).toMatchObject({ success: false, errorCode: 'DEMO_MODE' });
      vi.stubEnv('DEMO_MODE', '');
      expect(await requestLicenseReissue(leaked.kid)).toMatchObject({ success: true });
      expect(await requestLicenseReissue(leaked.kid)).toMatchObject({ success: false, errorCode: 'NOT_FOUND' });
    } finally {
      license.licensed = true;
      vi.unstubAllEnvs();
    }
    expect(audit(leaked.kid)).toEqual(['license_key.revoked', 'license_key.reissue_requested']);
    await runLicenseReissue(shop.client);
    expect((await shop.row(old.id)).license_key).not.toBe(old.token);
  });

  it('refuses a key that is not revoked', async () => {
    const retired = await shop.ownKey();
    await shop.ownKey();
    expect(await requestLicenseReissue(retired.kid)).toMatchObject({ success: false, errorCode: 'NOT_FOUND' });
  });
});
