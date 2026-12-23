/** A stored value does not break a page. */
import { expect, it } from 'vitest';
import { getIconEmoji, PRODUCT_ICONS } from '@/utils/themeUtils';
import { THEME_PRESETS, themeConfigSchema, themeToCSS, type ThemeConfig } from '@/lib/themes';

it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'nope'])('shows the default icon for "%s"', id => {
  expect(getIconEmoji(id)).toBe(PRODUCT_ICONS.rocket);
});
const theme = (accent: string) => ({ name: 'T', colors: { accent, 'accent-hover': '#111111', 'accent-soft': 'rgba(0,0,0,0.1)', 'bg-deep': '#000000', 'text-heading': '#ffffff' } });
it.each(['red', 'hsl(0,0%,0%)', 'rgb(0 0 0)', '#12345', 'transparent'])('does not accept %s when a theme is saved', color => {
  expect(themeConfigSchema.safeParse(theme(color)).success).toBe(false);
});
it('accepts the presets', () => { for (const preset of THEME_PRESETS) expect(themeConfigSchema.safeParse(preset.theme).success).toBe(true); });
it.each(['red', 'hsl(0,0%,0%)', '#12345'])('shows a theme saved earlier with %s, without the derived shades', color => {
  const saved = theme(color) as ThemeConfig;
  const vars = themeToCSS({ ...saved, colors: { ...saved.colors, 'accent-soft': color, danger: '#ff0000' } }, true);
  expect(vars['--sf-accent']).toBe(color);
  expect(vars['--color-sf-accent']).toBe(color);
  expect(vars['--sf-accent-fg']).toBeUndefined();
  expect(vars['--sf-danger-fg']).toBeDefined();
});
