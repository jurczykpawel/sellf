// @vitest-environment happy-dom
/** The theme editor takes a colour into the theme only once it can be read. */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import BrandingSettings from '@/components/settings/BrandingSettings';
import { THEME_PRESETS } from '@/lib/themes';

vi.mock('@/lib/actions/theme', () => ({
  getActiveTheme: async () => null, getThemePresets: async () => THEME_PRESETS, checkThemeLicense: async () => ({ success: true, data: true }),
  saveActiveTheme: vi.fn(), removeActiveTheme: vi.fn(),
}));
vi.mock('@/components/providers/config-provider', () => ({ useConfig: () => ({ demoMode: false }) }));
vi.mock('next-intl', async (importOriginal) => {
  const { createNextIntlMock } = await import('@/../tests/mocks/next-intl');
  return createNextIntlMock(await importOriginal<typeof import('next-intl')>());
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(cleanup);

/** The dark-mode text field of a colour (the light-mode one shares the label and comes later). */
async function field(label: string): Promise<HTMLInputElement> {
  render(React.createElement(BrandingSettings));
  await waitFor(() => expect(screen.getByText('darkModeColors')).toBeTruthy());
  return screen.getAllByLabelText(label, { selector: 'input[type="text"]' })[0] as HTMLInputElement;
}
const type = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });
const preview = () => (document.querySelector('[data-a11y-preview="branding"]') as HTMLElement).innerHTML;

describe('theme editor colour field', () => {
  it.each(['Accent', 'Background Base', 'Background Raised', 'Text Heading', 'Text Body', 'Text Muted', 'Danger'])(
    'keeps the screen while %s holds an unfinished colour', async (label) => {
      const input = await field(label);
      for (const text of ['#1A1A2', '#', 're', 'rgb(1, 2', '']) {
        type(input, text);
        expect(input.value).toBe(text);
      }
    });

  it('takes the colour once a deleted character is replaced, rgb() included', async () => {
    const input = await field('Accent');
    type(input, '#1A1A2E');
    type(input, '#1A1A2');
    type(input, '#1A1A2F');
    expect(input.value).toBe('#1A1A2F');
    expect(preview()).toContain('#1A1A2F');
    type(input, 'rgb(10, 20, 30)');
    expect(preview()).toContain('rgb(10, 20, 30)');
  });

  it('restores the last readable colour on leaving the field', async () => {
    const input = await field('Accent');
    type(input, '#1A1A2E');
    type(input, 're');
    fireEvent.blur(input);
    expect(input.value).toBe('#1A1A2E');
  });

  it('shows the preset colour after a preset is picked over unfinished text', async () => {
    const input = await field('Accent');
    type(input, 're');
    fireEvent.blur(input);
    fireEvent.click(screen.getByText(THEME_PRESETS[1].theme.name));
    expect(input.value).toBe(THEME_PRESETS[1].theme.colors.accent);
  });
});
