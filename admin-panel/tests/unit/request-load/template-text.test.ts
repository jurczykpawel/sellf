/** "No HTML tags" runs in linear time and keeps its meaning. @see lib/storefront-templates/base-schemas.ts */
import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { headingContentSchema } from '@/lib/storefront-templates/base-schemas';

const former = /^(?![\s\S]*<[^>]*>)[\s\S]*$/;
const json = z.toJSONSchema(headingContentSchema) as { properties: { body: { pattern: string } } };
const published = new RegExp(json.properties.body.pattern);
const accepts = (body: string) => headingContentSchema.shape.body.safeParse(body).success;

describe('template text without HTML tags', () => {
  it('accepts prose with a lone bracket and refuses tags', () => {
    for (const text of ['cena < 100 zł', 'a > b', '> <', '']) expect(accepts(text)).toBe(true);
    for (const text of ['<b>tekst</b>', '<\n>', 'a < b > c', '<<>']) expect(accepts(text)).toBe(false);
  });

  it('decides like the former pattern on random strings, and publishes it', () => {
    const alphabet = ['<', '>', '\n', 'a'];
    let seed = 1;
    const next = () => (seed = (seed * 48271) % 2147483647);
    for (let i = 0; i < 5000; i++) {
      const text = Array.from({ length: next() % 12 }, () => alphabet[next() % 4]).join('');
      expect([text, accepts(text)]).toEqual([text, former.test(text)]);
      expect([text, published.test(text)]).toEqual([text, former.test(text)]);
    }
  });

  it('checks 100 KB of opening brackets in under 100 ms', () => {
    const text = '<'.repeat(100_000);
    const start = performance.now();
    headingContentSchema.shape.body.safeParse(text);
    expect(performance.now() - start).toBeLessThan(100);
  });
});
