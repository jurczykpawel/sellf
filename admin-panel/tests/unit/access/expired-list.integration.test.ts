/** Only the account and locale of this request select expired offers, including past the first batch. */
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { getExpiredAccess } from '@/lib/actions/expired-access';
import { createAdminClient } from '@/lib/supabase/admin';
import type { User } from '@supabase/supabase-js';

const session = vi.hoisted(() => ({ user: null as User | null }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'pl' }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: session }) } }) }));

it('lists only the confirmed buyer’s expired grants by date then id, without materials or seller settings', async () => {
  const db = createAdminClient();
  const accounts: User[] = [];
  const products = Array.from({ length: 22 }, () => randomUUID());
  try {
    for (let i = 0; i < 2; i++) {
      const { data, error } = await db.auth.admin.createUser({ email: randomUUID() + '@example.com', email_confirm: true });
      if (error) throw error;
      accounts.push(data.user!);
    }
    await db.from('products').insert(products.map((id, i) => ({
      id, name: 'Recording ' + i, slug: 'expired-' + id, currency: 'PLN', price: 0, is_active: true,
      available_until: '2021-02-01T10:00:00Z', auto_grant_duration_days: 30,
      renewal_enabled: true, renewal_price: 49, renewal_after_sale: true,
      content_config: { localized: { pl: { name: 'Nagranie ' + i } }, content_items: [] },
    }))).throwOnError();
    const grants = products.map((product_id, i) => ({
      id: randomUUID(), product_id, user_id: accounts[i === 21 ? 1 : 0].id, grant_source: 'manual',
      access_granted_at: '2021-01-01T10:00:00Z', access_expires_at: i ? '2021-01-10T10:00:00Z' : '2021-01-20T10:00:00Z',
    }));
    await db.from('user_product_access').insert(grants).throwOnError();
    expect(await getExpiredAccess()).toEqual([]);
    session.user = { ...accounts[0], email_confirmed_at: undefined };
    expect(await getExpiredAccess()).toEqual([]);
    session.user = accounts[0];
    const rows = await getExpiredAccess();
    const tied = grants.slice(1, 21).sort((a, b) => a.id.localeCompare(b.id));
    expect(rows?.map(row => row.id)).toEqual([products[0], ...tied.map(g => g.product_id)]);
    expect(rows?.[0]).toEqual({
      id: products[0], name: 'Nagranie 0', slug: 'expired-' + products[0], expires: expect.stringContaining('2021-01-20'),
      closed: true, net: expect.any(Boolean), reason: null,
      offer: { shown_unit_price: 49, currency: 'PLN', shown_days: 30, access_version: 1 },
    });
    session.user = accounts[1];
    expect((await getExpiredAccess())?.map(row => row.id)).toEqual([products[21]]);
    await db.from('user_product_access').delete().eq('id', grants[21].id).throwOnError();
    expect(await getExpiredAccess()).toEqual([]);
  } finally {
    session.user = null;
    await db.from('user_product_access').delete().in('product_id', products).throwOnError();
    await db.from('products').delete().in('id', products).throwOnError();
    for (const account of accounts) await db.auth.admin.deleteUser(account.id);
  }
});
