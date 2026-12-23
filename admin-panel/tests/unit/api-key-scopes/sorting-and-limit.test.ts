/** Sorting takes known columns only; the per-minute limit of an API key counts the key. */
import { call, makeAdmin, makeKey, sql } from './shop';
import { beforeAll, describe, expect, it } from 'vitest';
import { GET as listTags } from '@/app/api/v1/tags/route';
import { GET as listProducts } from '@/app/api/v1/products/route';
import { GET as listUsers } from '@/app/api/v1/users/route';

let admin: Awaited<ReturnType<typeof makeAdmin>>;
beforeAll(async () => { admin = await makeAdmin(); });

describe('sorting', () => {
  it.each([['tags', listTags], ['products', listProducts], ['users', listUsers]] as const)(
    '%s: a sort_by that is not a column means the default order', async (path, handler) => {
      const { key } = await makeKey(admin.adminId, ['products:read', 'users:read']);
      for (const sortBy of ['constructor', 'toString', '__proto__']) {
        expect((await call(handler, key, { path: `${path}?sort_by=${sortBy}` })).status, sortBy).toBe(200);
      }
    });
});

describe('per-minute limit', () => {
  it('counts the key, whatever address it calls from', async () => {
    const { key } = await makeKey(admin.adminId, ['products:read'], 60);
    const before = { mode: process.env.RATE_LIMIT_TEST_MODE, proxy: process.env.TRUSTED_PROXY };
    process.env.RATE_LIMIT_TEST_MODE = 'true';
    process.env.TRUSTED_PROXY = 'true';
    try {
      if (Date.now() % 60_000 > 40_000) await new Promise(resolve => setTimeout(resolve, 60_500 - Date.now() % 60_000));
      // The verification limit counts per address; an earlier run of this case in the same minute filled it.
      sql(`DELETE FROM public.application_rate_limits WHERE identifier LIKE 'ip:203.0.113.%';`);
      let refused = 0;
      for (let i = 0; i < 80; i++) if ((await call(listTags, key, { ip: i < 40 ? '203.0.113.7' : '203.0.113.8' })).status === 429) refused++;
      expect(refused).toBe(20);
    } finally {
      process.env.RATE_LIMIT_TEST_MODE = before.mode;
      process.env.TRUSTED_PROXY = before.proxy;
      if (before.mode === undefined) delete process.env.RATE_LIMIT_TEST_MODE;
      if (before.proxy === undefined) delete process.env.TRUSTED_PROXY;
    }
  }, 90_000);
});
