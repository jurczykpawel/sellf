/** Which licenses a revocation with "send new licenses" puts on the list of licenses to sign again. */
import { describe, expect, it } from 'vitest';
import { licenseShop, sql } from './shop';
import { revokeSellerLicenseKey } from '@/lib/actions/license-config';

const shop = await licenseShop();
async function due() {
  const { data, error } = await shop.client.rpc('licenses_due_reissue', { p_limit: 1000 });
  if (error) throw error;
  return data.map(row => row.id);
}

describe('the licenses to sign again', () => {
  it('lists the valid licenses of a revoked key only when new ones are to be sent', async () => {
    const leaked = await shop.ownKey();
    const valid = await shop.issue();
    const revoked = await shop.issue();
    const expired = await shop.issue();
    sql(`UPDATE public.issued_licenses SET revoked_at=now() WHERE id='${revoked.id}';
      UPDATE public.issued_licenses SET expires_at=now()-interval '1 day' WHERE id='${expired.id}';`);
    await shop.ownKey();
    const own = async () => (await due()).filter(id => [valid.id, revoked.id, expired.id].includes(id));
    expect(await own()).toEqual([]);

    expect(await revokeSellerLicenseKey(leaked.kid, true)).toMatchObject({ success: true, data: { licenses: 1 } });
    expect(await own()).toEqual([valid.id]);
    expect(JSON.parse(sql(`SELECT new_values FROM public.audit_log WHERE table_name='seller_license_keys' AND new_values->>'kid'='${leaked.kid}';`)))
      .toMatchObject({ action: 'license_key.revoked', reissue: true });
  });

  it('leaves a revocation without sending new licenses off the list', async () => {
    const leaked = await shop.ownKey();
    const old = await shop.issue();
    await shop.ownKey();
    await revokeSellerLicenseKey(leaked.kid);
    expect(await due()).not.toContain(old.id);
    expect(sql(`SELECT reissue_requested_at IS NULL FROM public.seller_license_keys WHERE kid='${leaked.kid}';`)).toBe('t');
  });
});
