// @vitest-environment happy-dom
/**
 * The panel shows a webhook signing secret in full only right after it is created or
 * rotated, with a copy button and a note that later it appears only in short form;
 * the list and the edit form show the masked value the API returns.
 *
 * @see src/components/webhooks/WebhookSecretOnce.tsx
 * @see src/components/webhooks/WebhookListTable.tsx
 * @see src/hooks/useWebhooks.ts
 */
import React, { createElement } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import type { WebhookEndpoint } from '@/types/webhooks';

const h = vi.hoisted(() => ({ create: vi.fn(), listAll: vi.fn(async () => ({ data: [], truncated: false })), success: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => ({ ...(await importOriginal<object>()), api: { create: h.create, listAll: h.listAll } }));
vi.mock('sonner', () => ({ toast: { success: h.success, error: h.error } }));

import { useWebhooks } from '@/hooks/useWebhooks';
import WebhookSecretOnce from '@/components/webhooks/WebhookSecretOnce';
import WebhookListTable from '@/components/webhooks/WebhookListTable';

const full = `whsec_${'0'.repeat(28)}a1b2`;
const messages = { en, pl } as const;
const inLocale = (locale: 'en' | 'pl', element: React.ReactElement) =>
  render(createElement(NextIntlClientProvider, { locale, messages: messages[locale] as never, onError: () => {} }, element));

beforeEach(() => { vi.stubGlobal('React', React); });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe('created webhook secret', () => {
  it('keeps the secret from the create response until it is dismissed', async () => {
    h.create.mockResolvedValueOnce({ id: 'w1', secret: full });
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      createElement(NextIntlClientProvider, { locale: 'en', messages: en as never, onError: () => {} }, children);
    const { result } = renderHook(() => useWebhooks(), { wrapper });
    await act(async () => { expect(await result.current.createEndpoint({ url: 'https://example.com/hook' })).toBe(true); });
    expect(result.current.createdSecret).toBe(full);
    act(() => result.current.clearCreatedSecret());
    expect(result.current.createdSecret).toBeNull();
  });

  it.each([
    ['en', 'only in short form'],
    ['pl', 'tylko w skrócie'],
  ] as const)('shows the full secret once with a copy button and the short-form note (%s)', async (locale, note) => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    inLocale(locale, createElement(WebhookSecretOnce, { secret: full }));
    expect(screen.getByDisplayValue(full)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain(note);
    fireEvent.click(screen.getByRole('button', { name: messages[locale].admin.webhooks.copy }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(full));
  });
});

describe('webhook list', () => {
  it('shows the masked secret without a reveal or copy control', () => {
    const endpoint = { id: 'w1', url: 'https://crm.example/hook', description: 'CRM', events: ['purchase.completed'],
      is_active: true, secret: 'whsec_…a1b2', created_at: '2026-12-01T00:00:00Z' } as unknown as WebhookEndpoint;
    inLocale('en', createElement(WebhookListTable, {
      endpoints: [endpoint], onEdit: vi.fn(), onDelete: vi.fn(), onTest: vi.fn(), onLogs: vi.fn(), onToggleStatus: vi.fn(),
    }));
    expect(screen.getByText('whsec_…a1b2')).toBeTruthy();
    expect(screen.queryByTitle('Reveal Secret')).toBeNull();
    expect(screen.queryByTitle('Copy Secret')).toBeNull();
  });
});

describe('webhook row button names', () => {
  it.each(['en', 'pl'] as const)('name a webhook without a description by its host, not its full address (%s)', locale => {
    const endpoint = { id: 'w2', url: 'https://hooks.crm.example/api/v2/incoming/very-long-token-path?source=sellf', description: '', events: ['purchase.completed'],
      is_active: true, secret: 'whsec_…a1b2', created_at: '2026-12-01T00:00:00Z' } as unknown as WebhookEndpoint;
    inLocale(locale, createElement(WebhookListTable, {
      endpoints: [endpoint], onEdit: vi.fn(), onDelete: vi.fn(), onTest: vi.fn(), onLogs: vi.fn(), onToggleStatus: vi.fn(),
    }));
    const edit = messages[locale].admin.webhooks.editLabel.replace('{name}', 'hooks.crm.example');
    expect(screen.getByRole('button', { name: edit })).toBeTruthy();
  });
});
