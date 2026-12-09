/**
 * REG-C BUG-C2 (dark theme, WCAG 1.4.3): the buyer's "Resume subscription" button was white on the
 * text-brightened accent #2C98CC (3.24:1) and "Access since …" was muted #7A8DA3 on the hovered card
 * #1a2740 (4.37:1). Both now use token pairs that reach 4.5:1 in dark and light themes.
 * @see src/components/MySubscriptions.tsx
 * @see src/app/[locale]/my-products/page.tsx
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { contrastRatio } from '@/lib/themes/contrast';

const src = (path: string) => readFileSync(join(__dirname, '../../src', path), 'utf8');
const css = src('app/globals.css');
const blocks = { dark: css.slice(css.indexOf(':root {'), css.indexOf(':root:not(.dark)')), light: css.slice(css.indexOf(':root:not(.dark)')) };
const token = (block: string, name: string) => block.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim() ?? '';
const value = (mode: 'dark' | 'light', name: string) => token(blocks[mode], name) || token(blocks.dark, name);

it('the resume button uses the solid accent, whose rule sets the readable foreground', () => {
  const button = src('components/MySubscriptions.tsx').match(/onClick=\{\(\) => callAction\(row\.id, 'resume'\)\}[\s\S]*?className="([^"]+)"/)![1];
  expect(button.split(' ')).toContain('bg-sf-accent-bg');
  expect(button.split(' ')).not.toContain('bg-sf-accent');
  expect(css).toMatch(/\.bg-sf-accent-bg \{\s*color: var\(--sf-accent-fg\);/);
  for (const mode of ['dark', 'light'] as const) expect(contrastRatio(value(mode, '--sf-accent-fg'), value(mode, '--sf-accent')), mode).toBeGreaterThanOrEqual(4.5);
});

it('purchase dates on a hovered product card read at 4.5:1', () => {
  const details = src('app/[locale]/my-products/page.tsx').match(/<div className="(space-y-1 text-sm [^"]+)">\s*\{expiresAt/)![1];
  expect(details).toContain('text-sf-body');
  for (const mode of ['dark', 'light'] as const) expect(contrastRatio(value(mode, '--sf-text-body'), value(mode, '--sf-bg-hover')), mode).toBeGreaterThanOrEqual(4.5);
});
