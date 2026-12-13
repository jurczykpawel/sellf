// @vitest-environment happy-dom
/**
 * Buyer pages keep their text readable at every moment (WCAG 1.4.3):
 * - W344: the "unsupported video link" message sits on the always-black player box, so its colour
 *   cannot follow the light theme's dark body text (about 2.6:1 there).
 * - W344r: entrance animations of alerts and the access instructions move and scale only; fading the
 *   text in from opacity 0 measured 2.15–2.55:1 halfway through.
 * @see src/components/DigitalContentRenderer.tsx
 * @see src/app/globals.css
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DigitalContentRenderer from '@/components/DigitalContentRenderer';
import { contrastRatio } from '@/lib/themes/contrast';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key, useLocale: () => 'pl' }));
vi.mock('@/components/providers/config-provider', () => ({ useConfig: () => ({ trustedDownloadDomains: [] }) }));
vi.mock('@/components/player/PlayerstackEmbed', () => ({ default: () => null }));
afterEach(() => cleanup());

const src = (path: string) => readFileSync(join(__dirname, '../../src', path), 'utf8');
const css = src('app/globals.css');
const blocks = { dark: css.slice(css.indexOf(':root {'), css.indexOf(':root:not(.dark)')), light: css.slice(css.indexOf(':root:not(.dark)')) };
const token = (block: string, name: string) => block.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim() ?? '';
const themeColor = (mode: 'dark' | 'light', name: string) => token(blocks[mode], name) || token(blocks.dark, name);
/** Text colour of a Tailwind class in a theme: fixed white or a --sf-text-* token. */
function textColor(className: string, mode: 'dark' | 'light'): string {
  const cls = className.split(/\s+/).find(c => /^text-(white|sf-[a-z-]+)$/.test(c));
  if (cls === 'text-white') return '#ffffff';
  const name = cls?.replace(/^text-sf-/, '') ?? '';
  return themeColor(mode, `--sf-text-${name}`) || themeColor(mode, `--sf-${name}`);
}

describe('W344 unsupported video link message', () => {
  it.each(['dark', 'light'] as const)('reads at 4.5:1 on the black player box (%s)', mode => {
    render(createElement(DigitalContentRenderer, { contentItems: [{
      id: 'v1', type: 'video_embed', title: 'Lesson', order: 0, is_active: true, config: { embed_url: 'https://example.com/not-a-video' },
    }] }));
    const message = screen.getByText(/trustedPlatformsOnly|unableToParseUrl/);
    expect(message.closest('.bg-black')).toBeTruthy();
    expect(contrastRatio(textColor(message.className, mode), '#000000'), mode).toBeGreaterThanOrEqual(4.5);
  });
});

describe('W344r entrance animations keep text opaque', () => {
  const keyframes = (name: string) => css.match(new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}`))?.[1];

  it.each(['fadeInShake', 'fadeInPulse', 'slideInLeft'])('%s is defined once, in globals.css, without opacity', name => {
    const body = keyframes(name);
    expect(body, name).toBeTruthy();
    expect(body).not.toMatch(/opacity/);
    for (const file of ['components/LoginPage.tsx', 'app/[locale]/p/[slug]/payment-status/components/PaymentStatusLayout.tsx']) {
      expect(src(file), file).not.toContain(`@keyframes ${name}`);
    }
  });

  it('the animated classes start visible and stop for reduced motion', () => {
    for (const cls of ['animate-fade-in-shake', 'animate-fadeInPulse', 'animate-slideInLeft']) {
      const rule = css.match(new RegExp(`\\.${cls} \\{([^}]*)\\}`))?.[1] ?? '';
      expect(rule, cls).toContain('animation:');
      expect(rule, cls).not.toMatch(/opacity/);
    }
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    for (const cls of ['animate-fade-in-shake', 'animate-fadeInPulse', 'animate-slideInLeft']) expect(reduced).toContain(`.${cls}`);
  });
});
