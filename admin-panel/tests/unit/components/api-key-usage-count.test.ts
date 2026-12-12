// @vitest-environment happy-dom
/** The API key list declines the request count by number in both locales (W368, E3-B8: "(1 żądań)"). */
import React from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ApiKeysPageContent from '@/components/ApiKeysPageContent';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

vi.mock('@/components/ApiKeyFormModal', () => ({ default: () => null }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each([
  ['pl', 1, '(1 żądanie)'], ['pl', 3, '(3 żądania)'], ['pl', 5, '(5 żądań)'], ['pl', 22, '(22 żądania)'],
  ['en', 1, '(1 request)'], ['en', 7, '(7 requests)'],
] as const)('%s: %i requests', async (locale, count, text) => {
  const messages = locale === 'pl' ? pl : en;
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [{
    id: 'key', name: 'Key', key_prefix: 'sf_test_example', scopes: [], is_active: true, revoked_at: null,
    expires_at: null, rotation_grace_until: null, created_at: '2026-01-01T00:00:00Z',
    last_used_at: '2026-01-02T00:00:00Z', usage_count: count,
  }] }) }));
  await act(async () => {
    render(React.createElement(NextIntlClientProvider, { locale, messages, timeZone: 'UTC' }, React.createElement(ApiKeysPageContent)));
  });
  expect(screen.getByText(text)).toBeDefined();
});
