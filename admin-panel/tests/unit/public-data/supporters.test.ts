/** A supporter's name is public only with consent; the day is public, not the hour. */
import { randomUUID } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getRecentSupporters } from '@/lib/checkout-templates/recent-supporters';
import TipJarSidebar from '@/components/checkout-templates/TipJarSidebar';
import type { Product } from '@/types';

const state = vi.hoisted(() => ({ keys: [] as string[][] }));
vi.mock('next/cache', () => ({ unstable_cache: (fn: () => unknown, key: string[]) => { state.keys.push(key); return fn; }, revalidateTag: vi.fn() }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'en', getTranslations: async () => (key: string, values?: Record<string, number>) => values ? `${key}:${Object.values(values)[0]}` : key }));

let jar: { id: string; slug: string };
const tag = () => randomUUID().replaceAll('-', '').slice(0, 12);
afterAll(async () => {
  const service = createAdminClient();
  await service.from('payment_transactions').delete().eq('product_id', jar.id);
  await service.from('products').delete().eq('id', jar.id);
});
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString();

beforeAll(async () => {
  const service = createAdminClient(), slug = `public-data-jar-${tag()}`;
  const { data, error } = await service.from('products').insert({ name: slug, slug, price: 5, currency: 'USD', is_active: true, checkout_template: 'tip-jar', allow_custom_price: true, custom_price_min: 2, show_price_presets: false }).select('id, slug').single();
  if (error) throw error;
  jar = data;
  const rows = [
    { metadata: { full_name: 'Anna Nowak', first_name: 'Anna', show_supporter_name: 'true' } },
    { metadata: { full_name: 'Kowalski Jan', first_name: 'Kowalski' } },
    { metadata: { full_name: 'Ewa Lis', show_supporter_name: 'true' } },
    { metadata: { show_supporter_name: 'true' }, order_details: { buyer: { type: 'person', first_name: 'Ola', last_name: 'Bak' } } },
  ].map((row, i) => ({ ...row, session_id: `cs_test_${tag()}`, product_id: data.id, customer_email: `s-${tag()}@example.com`, amount: 2000, currency: 'USD', status: 'completed', created_at: day(i) }));
  const inserted = await service.from('payment_transactions').insert(rows as never);
  if (inserted.error) throw inserted.error;
});

describe('public supporter list', () => {
  it('names only supporters who asked for it', async () => {
    const list = (await getRecentSupporters(jar.slug))!;
    const names = list.supporters.map(s => s.displayName);
    expect([names[0], names[2], names[3]]).toEqual(['Anna', 'Ewa', 'Ola']);
    expect(names[1]).not.toContain('Kowalski');
    expect(list.totalCount).toBe(4);
    expect(list.supporters[0].amount).toBe(20);
  });
  it('gives the day of a payment, not the time', async () => {
    const list = (await getRecentSupporters(jar.slug))!;
    expect(list.supporters.map(s => s.when)).toEqual([0, 1, 2, 3].map(ago => day(ago).slice(0, 10)));
  });
  it('words the day as today, yesterday and N days ago', async () => {
    const html = renderToStaticMarkup(await TipJarSidebar({ product: { slug: jar.slug, name: 'Jar' } as Product }));
    expect(html).toContain('timeAgo.today');
    expect(html).toContain('timeAgo.yesterday');
    expect(html).toContain('timeAgo.daysAgo:2');
  });
  it('creates no cache entry for an address that is not a tip jar', async () => {
    state.keys.length = 0;
    expect(await getRecentSupporters(`nothing-${tag()}`)).toBeNull();
    expect(state.keys).toEqual([]);
    await getRecentSupporters(jar.slug);
    expect(state.keys).toEqual([['recent-supporters', jar.id]]);
  });
});
