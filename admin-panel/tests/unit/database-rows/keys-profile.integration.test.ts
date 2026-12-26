/** Only the server writes API keys (X-61ea5f3d2f); a profile changes in the form's fields only (DB-05). */
import { randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { account, db, sql, type Account } from './db';

let admin: Account, buyer: Account, keyId: string;
const key = (ownerId: string) => ({ name: 'rows key', key_prefix: `sk_live_${randomBytes(2).toString('hex')}`,
  key_hash: randomBytes(32).toString('hex'), admin_user_id: ownerId, scopes: ['*'] });
beforeAll(async () => {
  [admin, buyer] = [await account({ admin: true }), await account()];
  const owner = sql(`SELECT id FROM public.admin_users WHERE user_id='${admin.id}';`);
  const made = await db.from('api_keys').insert(key(owner)).select('id').single();
  if (made.error) throw made.error;
  keyId = made.data.id;
});

describe('API keys', () => {
  it('the panel’s routes create and change them with the server client', async () => {
    expect((await db.from('api_keys').update({ name: 'renamed' }).eq('id', keyId).select('name').single()).data).toEqual({ name: 'renamed' });
  });
  it('an administrator still lists their own keys without the hash', async () => {
    const found = await admin.client.from('api_keys').select('id, name, key_prefix, scopes').eq('id', keyId);
    expect(found.data).toHaveLength(1);
  });
  it('nobody signed in reads a key hash', async () => {
    expect((await admin.client.from('api_keys').select('key_hash').eq('id', keyId)).error?.code).toBe('42501');
  });
  it('an administrator’s session cannot create, change or delete a key directly', async () => {
    const owner = sql(`SELECT id FROM public.admin_users WHERE user_id='${admin.id}';`);
    expect((await admin.client.from('api_keys').insert(key(owner))).error?.code).toBe('42501');
    expect((await admin.client.from('api_keys').update({ revoked_at: null, is_active: true }).eq('id', keyId)).error?.code).toBe('42501');
    expect((await admin.client.from('api_keys').delete().eq('id', keyId)).error?.code).toBe('42501');
  });
});

describe('profile', () => {
  it('saves every field of the form and the time of the change', async () => {
    const values = { first_name: 'Ann', last_name: 'Buyer', full_name: 'Ann Buyer', display_name: 'ann', tax_id: '123', company_name: 'Co',
      address_line1: 'Street 1', address_line2: '2', city: 'City', state: 'ST', zip_code: '00-001', country: 'PL',
      preferred_language: 'pl', timezone: 'Europe/Warsaw', updated_at: new Date().toISOString() };
    const saved = await buyer.client.from('profiles').update(values).eq('id', buyer.id).select('first_name');
    expect(saved.error).toBeNull();
    expect(saved.data).toEqual([{ first_name: 'Ann' }]);
  });
  it.each([['created_at', '2001-01-01T00:00:00Z'], ['avatar_url', 'https://example.com/a.png'], ['id', '00000000-0000-4000-8000-000000000001']])
  ('%s is not the account’s to change', async (column, value) => {
    expect((await buyer.client.from('profiles').update({ [column]: value }).eq('id', buyer.id)).error?.code).toBe('42501');
  });
});
