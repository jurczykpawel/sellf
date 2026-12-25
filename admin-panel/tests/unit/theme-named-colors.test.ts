/** A theme file saved earlier may hold colour words; reading and importing it must not fail. */
import { expect, it } from 'vitest';
import { getPresetById, themeToCSS } from '@/lib/themes';
import ocean from '@/lib/themes/ocean.json';
import { convertLegacyTheme } from '@/lib/storefront-templates/legacy-theme';

it('renders and imports a theme with a named colour', () => {
  const theme = structuredClone(getPresetById('ocean') ?? ocean) as Parameters<typeof themeToCSS>[0];
  for (const colors of [theme.colors, (theme as { light?: typeof theme.colors }).light]) if (colors) colors.accent = 'red';
  expect(() => themeToCSS(theme, false)).not.toThrow();
  expect(() => themeToCSS(theme, true)).not.toThrow();
  expect(() => convertLegacyTheme(theme)).not.toThrow();
  expect(convertLegacyTheme(theme).unsupported.some(path => path.endsWith('accent'))).toBe(true);
});
