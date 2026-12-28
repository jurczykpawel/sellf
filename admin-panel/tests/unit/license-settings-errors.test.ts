// @vitest-environment happy-dom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

const m = vi.hoisted(() => ({ translate: (key: string) => key, save: vi.fn(), toast: vi.fn() }));
vi.mock('next-intl', () => ({ useTranslations: () => m.translate }));
vi.mock('sonner', () => ({ toast: { error: m.toast, success: vi.fn() } }));
vi.mock('@/lib/actions/integrations', () => ({ getIntegrationsConfig: async () => ({ success: true, data: {} }), updateIntegrationsConfig: m.save }));
import LicenseSettings from '@/components/settings/LicenseSettings';
afterEach(cleanup);

it.each([
  ['pl', 'invalid', 'Ten klucz licencji nie jest prawidłowy dla tego sklepu.'],
  ['pl', 'revoked', 'Ta licencja została cofnięta.'],
  ['en', 'invalid', 'This license key is not valid for this store.'],
  ['en', 'revoked', 'This license has been revoked.'],
])('%s: an %s licence is explained beside the field and in the notice', async (locale, licenseError, text) => {
  const copy: Record<string, string> = (locale === 'pl' ? pl : en).settings.license;
  m.translate = key => copy[key] ?? key;
  m.save.mockResolvedValue({ success: false, error: 'Invalid fields', licenseError, details: { sellf_license: ['License validation failed'] } });
  render(createElement(LicenseSettings));
  await act(async () => {});
  await act(async () => fireEvent.click(screen.getByRole('button', { name: copy.saveLicense })));
  expect(screen.getByText(text)).toBeTruthy();
  expect(m.toast).toHaveBeenLastCalledWith(text);
});

it('explains text that is not a licence key at all in the panel language', async () => {
  const copy: Record<string, string> = pl.settings.license;
  m.translate = key => copy[key] ?? key;
  m.save.mockResolvedValue({ success: false, error: 'Invalid fields', details: { sellf_license: ['Invalid license token format'] } });
  render(createElement(LicenseSettings));
  await act(async () => {});
  await act(async () => fireEvent.click(screen.getByRole('button', { name: copy.saveLicense })));
  expect(screen.getByText(copy.errorInvalid)).toBeTruthy();
  expect(m.toast).toHaveBeenLastCalledWith(copy.errorInvalid);
});
