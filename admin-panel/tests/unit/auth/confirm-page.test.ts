import { describe, expect, it } from 'vitest';
import { renderConfirmPage } from '@/lib/auth/magic-link/confirm-page';

const FIELDS = { token_hash: 'abc', type: 'magiclink' };
const html = (locale: 'en' | 'pl', nonce?: string) => renderConfirmPage(locale, FIELDS, nonce).text();

function luminance(hex: string): number {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const vars = (css: string, scope: string) =>
  Object.fromEntries([...new RegExp(`${scope}\\{([^}]*)\\}`).exec(css)![1].matchAll(/--([\w-]+):(#[0-9a-f]{6})/gi)].map(m => [m[1], m[2]]));

describe('confirm page', () => {
  it('emits no script without a nonce (CSP would block it)', async () => {
    expect(await html('pl')).not.toMatch(/<script/i);
  });

  it('with a nonce, ships one script that only listens to submit and disables the button', async () => {
    const page = await html('pl', 'N0NCE');
    const scripts = [...page.matchAll(/<script nonce="N0NCE">([\s\S]*?)<\/script>/g)];
    expect(scripts).toHaveLength(1);
    expect((page.match(/<script/g) ?? [])).toHaveLength(1);
    const code = scripts[0][1];
    expect(code).toContain("addEventListener('submit'");
    expect(code).toContain('disabled');
    expect(code).toContain('Loguję…');
    expect(code).not.toMatch(/\.submit\(|requestSubmit|\.click\(|setTimeout|setInterval|location|onload|http-equiv/i);
    expect(page).not.toMatch(/http-equiv="refresh"|onload=/i);
  });

  it('shows the pending text in English and has a CSS-only waiting hint', async () => {
    const page = await html('en', 'N');
    expect(page).toContain('Signing in…');
    expect(page).toMatch(/button:active/);
  });

  it('follows the system theme with a visible focus style of at least 7:1 in both themes', async () => {
    const page = await html('en');
    expect(page).toContain('color-scheme:light dark');
    expect(page).toMatch(/@media \(prefers-color-scheme:dark\)/);
    expect(page).toMatch(/button:focus-visible\{[^}]*outline:3px solid[^}]*outline-offset:3px/);
    const css = /<style>([\s\S]*?)<\/style>/.exec(page)![1];
    const light = vars(css, ':root');
    const dark = vars(css.slice(css.indexOf('prefers-color-scheme:dark')), ':root');
    for (const t of [light, dark]) {
      expect(contrast(t.fg, t.bg)).toBeGreaterThanOrEqual(7);
      expect(contrast(t.muted, t.bg)).toBeGreaterThanOrEqual(7);
      expect(contrast(t.focus, t.bg)).toBeGreaterThanOrEqual(7);
      expect(contrast(t.btntext, t.btn)).toBeGreaterThanOrEqual(7);
    }
  });
});
