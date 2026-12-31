import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const src = join(__dirname, '../../../src');

// Tailwind v4 ignores `bg-opacity-50`, so `bg-black bg-opacity-50` paints solid black. Write `bg-black/50`.
it('no component uses the opacity utilities Tailwind v4 removed', () => {
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => /\.(tsx?|css)$/.test(file));
  expect(files.length).toBeGreaterThan(100);
  expect(files.filter((file) => /\b(bg|text|border|ring|divide|placeholder)-opacity-\d/.test(readFileSync(join(src, file), 'utf8')))).toEqual([]);
});
