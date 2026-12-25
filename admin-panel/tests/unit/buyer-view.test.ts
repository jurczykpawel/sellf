/** What a buyer reads on the pages before and around payment: price, language, counts. */
import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import ProductShowcase from '@/app/[locale]/checkout/[slug]/components/ProductShowcase';
import { computeBundleAnchor } from '@/lib/services/bundle-pricing';
import { localizedPlaceholder } from '@/lib/checkout-templates/tip-jar-placeholder';
import { getRecentSupporters } from '@/lib/checkout-templates/recent-supporters';
import pl from '@/messages/pl.json';
import type { Product } from '@/types';

const { rows, addressRead } = vi.hoisted(() => ({ addressRead: { fails: false }, rows: [] as { id: string; customer_email: string; amount: number; currency: string }[] }));
vi.mock('next/cache', () => ({ unstable_cache: (fn: () => unknown) => fn }));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => {
      let page = rows;
      const query = {
        select: () => query, eq: () => query, order: () => query,
        range: (from: number, to: number) => { page = rows.slice(from, to + 1); return query; },
        single: async () => ({ data: { id: 'product', icon: '☕', is_active: true, archived_at: null, checkout_template: 'tip-jar', available_from: null, available_until: null } }),
        limit: async () => ({ data: rows.slice(0, 10) }),
        then: (resolve: (value: unknown) => unknown) => resolve(addressRead.fails ? { data: null, error: { code: 'unavailable' } } : { data: page, count: rows.length }),
      };
      return query;
    },
  }),
}));

function showcase(props: Record<string, unknown>, product: Partial<Product> = {}): string {
  return renderToStaticMarkup(createElement(
    NextIntlClientProvider,
    { locale: 'pl', messages: { productView: { free: 'ZA DARMO' }, checkout: {} }, onError: () => {}, getMessageFallback: ({ key }: { key: string }) => key },
    createElement(ProductShowcase, {
      product: { id: 'p', name: 'Kurs', slug: 'kurs', description: '', currency: 'PLN', price: 200, allow_custom_price: false, ...product } as Product,
      taxMode: 'local', ...props,
    }),
  ));
}

describe('100% coupon (#170)', () => {
  it('strikes the price and shows zero in the buyer currency', () => {
    const html = showcase({ freeWithCoupon: true });
    expect(html).toMatch(/<s[^>]*>200,00[^<]*<\/s>/);
    expect(html).toMatch(/0,00\s*zł/);
  });
  it('keeps the price without the coupon', () => {
    const html = showcase({});
    expect(html).not.toMatch(/<s[ >]/);
    expect(html).toContain('200,00');
  });
});

describe('Polish sale counter (#169)', () => {
  const t = createTranslator({ locale: 'pl', messages: pl, namespace: 'checkout' });
  it.each([
    [1, 'Została 1 sztuka w tej cenie!'],
    [3, 'Zostały 3 sztuki w tej cenie!'],
    [5, 'Zostało 5 sztuk w tej cenie!'],
    [22, 'Zostały 22 sztuki w tej cenie!'],
  ])('%i', (count, text) => {
    expect(t('saleQuantityRemaining', { count })).toBe(text);
  });
});

describe('bundle savings (#168)', () => {
  it('counts only components in the bundle currency', () => {
    const anchor = computeBundleAnchor(100, [{ price: 80, currency: 'PLN' }, { price: 60, currency: 'PLN' }, { price: 50, currency: 'EUR' }], 'PLN');
    expect(anchor).toMatchObject({ componentsSum: 140, savings: 40 });
  });
});

describe('tip jar (#173)', () => {
  it('translates the seeded placeholder and keeps a seller text', () => {
    expect(localizedPlaceholder('Dzięki za projekt!', 'en')).toBe('Thanks for the project!');
    expect(localizedPlaceholder('Dzięki za projekt!', 'pl')).toBe('Dzięki za projekt!');
    expect(localizedPlaceholder('Napisz do mnie', 'en')).toBe('Napisz do mnie');
  });
  it('counts people, not payments', async () => {
    rows.push(...['a@example.com', 'A@example.com', 'a@example.com'].map((customer_email, i) => ({ id: `t${i}`, customer_email, amount: 500, currency: 'PLN' })));
    expect((await getRecentSupporters('coffee'))!.totalCount).toBe(1);
  });
  it('shows no supporters instead of failing the payment page when the count cannot be read', async () => {
    addressRead.fails = true;
    expect(await getRecentSupporters('coffee')).toEqual({ supporters: [], totalCount: 0 });
    addressRead.fails = false;
  });
});
