/** A message with a literal tag shows it through plain `t()`, in every language. @see src/messages */
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

function tagged(node: unknown, path: string[] = []): Array<[string, string]> {
  if (typeof node === 'string') return /<\/?[a-zA-Z]/.test(node) ? [[path.join('.'), node]] : [];
  return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) => tagged(value, [...path, key]));
}

describe.each([['en', en], ['pl', pl]] as const)('messages with tags (%s)', (locale, messages) => {
  it('all format with plain t() and keep their tags', () => {
    const t = createTranslator({ locale, messages: messages as never, onError: () => {} }) as unknown as
      (key: string, values: Record<string, string>) => string;
    const broken = tagged(messages).filter(([key, source]) => {
      const values = Object.fromEntries([...source.matchAll(/\{(\w+)\}/g)].map((m) => [m[1], m[1]]));
      const tag = source.match(/<\/?[a-zA-Z]+/)![0];
      return !t(key, values).includes(tag);
    }).map(([key]) => key);
    expect(broken).toEqual([]);
  });

  it('the about page promises no saved card for the offer after purchase', () => {
    const demo = messages.landing.conversionStack;
    for (const text of [demo.otoOfferDesc, demo.demoNote, demo.bumpDesc]) {
      expect(text).not.toMatch(/saved card|card re-entry|re-typing card|one-click|zapisan\S* kart|wpisuj\S* (jej|karty) ponownie|wpisywania jej|jeden klik — /i);
    }
  });
});
