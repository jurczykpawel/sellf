// @vitest-environment happy-dom
/**
 * Generating a new signing key replaces the one that signs new licenses, so with a key in place
 * the seller confirms it first. The first key is generated without asking.
 * @see src/components/settings/LicenseKeysSettings.tsx
 */
import React, { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextIntlClientProvider } from 'next-intl';
import pl from '@/messages/pl.json';
import LicenseKeysSettings from '@/components/settings/LicenseKeysSettings';

const m = vi.hoisted(() => ({ info: vi.fn(), generate: vi.fn(), upload: vi.fn() }));
vi.mock('@/lib/actions/license-config', () => ({ getSellerLicenseInfo: m.info, generateSellerLicenseKey: m.generate, uploadSellerLicenseKey: m.upload, getRetiredLicenseKeys: async () => ({ success: true, data: [] }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const show = async () => {
  render(createElement(NextIntlClientProvider, { locale: 'pl', messages: pl as never, onError: () => {} }, createElement(LicenseKeysSettings)));
  await act(async () => {});
};
const generate = () => screen.getByRole('button', { name: pl.settings.licenseKeys.generate });

beforeEach(() => {
  vi.stubGlobal('React', React);
  m.generate.mockResolvedValue({ success: true });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('asks before replacing an existing key and keeps it when the seller declines', async () => {
  m.info.mockResolvedValue({ success: true, data: { kid: 'kid-1', publicKeyPem: 'PEM', jwksUrl: 'https://shop.example/jwks.json' } });
  const confirm = vi.fn().mockReturnValue(false);
  vi.stubGlobal('confirm', confirm);
  await show();
  await act(async () => { fireEvent.click(generate()); });
  expect(confirm).toHaveBeenCalledWith(pl.settings.licenseKeys.confirmGenerate);
  expect(m.generate).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  await act(async () => { fireEvent.click(generate()); });
  expect(m.generate).toHaveBeenCalledTimes(1);
});

it('generates the first key without asking', async () => {
  m.info.mockResolvedValue({ success: true, data: null });
  const confirm = vi.fn();
  vi.stubGlobal('confirm', confirm);
  await show();
  await act(async () => { fireEvent.click(generate()); });
  expect(confirm).not.toHaveBeenCalled();
  expect(m.generate).toHaveBeenCalledTimes(1);
});
