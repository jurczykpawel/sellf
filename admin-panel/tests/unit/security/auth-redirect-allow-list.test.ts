/** The shipped Auth redirect allow-list names no domain that someone else can register. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const config = readFileSync(join(__dirname, '../../../../supabase/config.toml'), 'utf8');

it('lists only local addresses and reserved names', () => {
  const list = config.match(/additional_redirect_urls = \[([\s\S]*?)\]/)![1];
  const hosts = [...list.matchAll(/"(https?:\/\/[^"]+)"/g)].map(match => new URL(match[1].replaceAll('*', '')).hostname);
  expect(hosts.length).toBeGreaterThan(2);
  for (const host of hosts) expect(host).toMatch(/^(localhost|127\.0\.0\.1|.+\.invalid)$/);
});
