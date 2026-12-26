/**
 * Muted text (`text-sf-muted`) is used on every surface of the panel and the buyer pages, so the token
 * itself must read at 4.5:1 (WCAG 1.4.3) on every background token of its theme and on the 10% status
 * and accent tints laid over them. The default theme preset carries the same values as globals.css.
 * @see src/app/globals.css
 * @see src/lib/themes/default.json
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compositeOver, contrastRatio, parseColor, resolveOpaque } from '@/lib/themes/contrast';
import defaultTheme from '@/lib/themes/default.json';

const css = readFileSync(join(__dirname, '../../src/app/globals.css'), 'utf8');
const blocks = {
  dark: css.slice(css.indexOf(':root {'), css.indexOf(':root:not(.dark)')),
  light: css.slice(css.indexOf(':root:not(.dark)'), css.indexOf('}', css.indexOf(':root:not(.dark)'))),
};
const token = (block: string, name: string) => block.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim() ?? '';
const value = (mode: 'dark' | 'light', name: string) => token(blocks[mode], name) || token(blocks.dark, name);

const BACKGROUNDS = ['--sf-bg-deep', '--sf-bg-base', '--sf-bg-raised', '--sf-bg-float', '--sf-bg-hover', '--sf-bg-row-alt'];
const SOFT_TINTS = ['--sf-accent-soft', '--sf-success-soft', '--sf-warning-soft', '--sf-danger-soft', '--sf-info-soft'];

describe.each(['dark', 'light'] as const)('%s theme muted text', (mode) => {
  const muted = value(mode, '--sf-text-muted');

  it.each(BACKGROUNDS)('reads at 4.5:1 on %s', (bg) => {
    expect(contrastRatio(muted, value(mode, bg))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(SOFT_TINTS)('reads at 4.5:1 on %s over every background', (tint) => {
    for (const bg of BACKGROUNDS) {
      const surface = compositeOver(parseColor(value(mode, tint)), resolveOpaque(value(mode, bg)));
      expect(contrastRatio(muted, surface), bg).toBeGreaterThanOrEqual(4.5);
    }
  });
});

it('the light Tailwind override paints muted text with the light token', () => {
  expect(token(blocks.light, '--color-sf-muted').toLowerCase()).toBe(value('light', '--sf-text-muted').toLowerCase());
});

it('the default theme preset uses the muted colors from globals.css', () => {
  expect(defaultTheme.colors['text-muted'].toLowerCase()).toBe(value('dark', '--sf-text-muted').toLowerCase());
  expect(defaultTheme['colors-light']['text-muted'].toLowerCase()).toBe(value('light', '--sf-text-muted').toLowerCase());
});

describe.each(['dark', 'light'] as const)('%s status badges', mode => {
  it.each(['info', 'success', 'warning', 'danger'])('%s on soft tint', status => {
    const name = `--sf-${status}`;
    const ink = value(mode, name);
    if (mode === 'light') expect(token(blocks.light, '--color-sf-' + status)).toBe(ink);
    for (const bg of ['--sf-bg-base', '--sf-bg-raised']) {
      const surface = compositeOver(parseColor(value(mode, name + '-soft')), resolveOpaque(value(mode, bg)));
      expect(contrastRatio(ink, surface), bg).toBeGreaterThanOrEqual(4.5);
      if (status === 'danger') {
        expect(contrastRatio(ink, value(mode, bg))).toBeGreaterThanOrEqual(4.5);
        expect(value(mode, '--sf-danger-bg')).toBe('var(--sf-danger)');
        expect(contrastRatio(value(mode, '--sf-danger-fg'), ink)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
