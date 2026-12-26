/** A supporter without a public name gets a stand-in name in the buyer's language. */
import { createTranslator } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import TipJarSidebar from '@/components/checkout-templates/TipJarSidebar';
import { anonymizeSupporterName, anonymousAlias, supporterFirstName } from '@/lib/checkout-templates/anonymize-supporter';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import type { Product } from '@/types';

const state = vi.hoisted(() => ({ locale: 'en' }));
const entry = { amount: 20, currency: 'USD', when: '2026-01-01', actionKey: 'supporterActions.coffee', isRecurring: false };
vi.mock('next-intl/server', () => ({ getLocale: async () => state.locale,
  getTranslations: async (namespace: string) => createTranslator({ locale: state.locale, messages: state.locale === 'pl' ? pl : en, namespace } as never) }));
vi.mock('@/lib/checkout-templates/recent-supporters', () => ({ getRecentSupporters: async () => ({ totalCount: 2, supporters: [
  { ...entry, displayName: 'Anna', alias: null }, { ...entry, displayName: 'Tajemniczy patron', alias: 2 }] }) }));

const html = async (locale: string) => {
  state.locale = locale;
  return renderToStaticMarkup(await TipJarSidebar({ product: { slug: 'jar', name: 'Jar' } as Product }));
};

it('shows the stand-in name in the language of the page', async () => {
  const english = await html('en');
  expect(english).toContain('Anna');
  expect(english).toContain('Mystery patron');
  expect(english).not.toContain('Tajemniczy');
  expect(await html('pl')).toContain('Tajemniczy patron');
});

it('has a Polish text equal to the public API name for every stand-in, and an English one', () => {
  const seeds = Array.from({ length: 200 }, (_, i) => `seed-${i}`);
  const aliases = new Set(seeds.map(anonymousAlias));
  expect(aliases.size).toBe(Object.keys(pl.tipJar.anonymous).length);
  for (const seed of seeds) {
    const key = `n${anonymousAlias(seed)}` as keyof typeof pl.tipJar.anonymous;
    expect(pl.tipJar.anonymous[key]).toBe(anonymizeSupporterName(null, seed));
    expect(en.tipJar.anonymous[key]).toBeTruthy();
  }
  expect(supporterFirstName('Jan Kowalski')).toBe('Jan');
  expect(supporterFirstName('user@example.com')).toBeNull();
});
