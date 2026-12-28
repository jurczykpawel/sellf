/** The server optimizes only the application's own images. @see next.config.ts */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../../next.config';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : []);

describe('image optimizer', () => {
  it('allows no external host', () => {
    expect(nextConfig.images?.remotePatterns ?? []).toEqual([]);
    expect(nextConfig.images?.domains ?? []).toEqual([]);
  });

  it('every next/image with an address from outside the app is unoptimized', () => {
    let seen = 0;
    for (const file of files('src')) {
      const source = readFileSync(file, 'utf8');
      const name = source.match(/import (\w+) from 'next\/image'/)?.[1];
      if (!name) continue;
      for (const [tag] of source.matchAll(new RegExp(`<${name}\\s[\\s\\S]*?/>`, 'g'))) {
        seen++;
        if (!/\ssrc="\//.test(tag)) expect([file, tag, /\sunoptimized\b/.test(tag)]).toEqual([file, tag, true]);
      }
    }
    expect(seen).toBeGreaterThan(15);
  });
});
