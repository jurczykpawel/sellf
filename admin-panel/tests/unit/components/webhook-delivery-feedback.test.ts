// @vitest-environment happy-dom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useWebhooks } from '@/hooks/useWebhooks';
import { useWebhookDeliveries } from '@/hooks/useWebhookDeliveries';
import WebhookDeliveriesPageContent from '@/components/WebhookDeliveriesPageContent';
import WebhookLogsDrawer from '@/components/WebhookLogsDrawer';
import WebhookFailuresPanel from '@/components/WebhookFailuresPanel';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import type { WebhookEndpoint } from '@/types/webhooks';

const mocks = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: mocks }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
const wrapper = ({ children }: { children: React.ReactNode }) => React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, children);

describe('webhook delivery feedback', () => {
  it('displays the HTTP status returned by the test endpoint', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: { success: true, http_status: 202 } }))));
    const { result } = renderHook(useWebhooks, { wrapper });
    await act(async () => { expect(await result.current.testEndpoint('endpoint', 'purchase.completed')).toBe(true); });
    expect(mocks.success).toHaveBeenCalledWith(expect.stringContaining('HTTP 202'));
  });

  it('reports a rejected delivery rather than treating the API response as delivery success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: { success: false, http_status: 503, error: 'HTTP 503' } }))));
    const { result } = renderHook(useWebhooks, { wrapper });
    await act(async () => { expect(await result.current.testEndpoint('endpoint', 'purchase.completed')).toBe(false); });
    expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining('HTTP 503'));
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it('opens delivery history with successful test and purchase rows visible', async () => {
    const fetch = vi.fn(async (input: string) => new Response(JSON.stringify({
      data: new URL(input, 'http://localhost').searchParams.get('status') === 'all'
        ? ['test', 'purchase'].map(id => ({ id, event_type: 'purchase.completed', status: 'success', http_status: 200, created_at: '2026-10-17T15:32:00Z', duration_ms: 20 })) : [],
      pagination: { has_more: false, next_cursor: null },
    })));
    vi.stubGlobal('fetch', fetch);
    render(React.createElement(WebhookLogsDrawer, { endpoint: { id: 'endpoint', url: 'https://example.com/hook' } as WebhookEndpoint, isOpen: true, onClose: vi.fn() }), { wrapper });
    await waitFor(() => expect(screen.getAllByText('HTTP 200')).toHaveLength(2));
    expect(screen.queryByRole('button', { name: 'Resend', exact: true })).toBeNull();
    expect(new URL(fetch.mock.calls[0][0], 'http://localhost').searchParams.get('endpoint_id')).toBe('endpoint');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'failed' } });
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining('status=all_failed'), expect.anything()));
  });

  it('requests the next page of deliveries and resets the cursor on a filter change', async () => {
    const fetch = vi.fn(async (input: string) => {
      const url = new URL(input, 'http://localhost');
      const firstPage = url.pathname.endsWith('/logs') && !url.searchParams.has('cursor')
        && url.searchParams.get('status') === 'permanently_failed';
      return new Response(JSON.stringify({
        data: [],
        pagination: { next_cursor: firstPage ? 'earlier-deliveries' : null, has_more: firstPage },
      }));
    });
    vi.stubGlobal('fetch', fetch);

    render(React.createElement(WebhookDeliveriesPageContent), { wrapper });
    fireEvent.click(await screen.findByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/status=permanently_failed.*cursor=earlier-deliveries/),
      expect.anything(),
    ));

    fireEvent.click(screen.getByRole('button', { name: 'Success Only' }));
    await waitFor(() => expect(fetch).toHaveBeenLastCalledWith(
      '/api/v1/webhooks/logs?status=success&limit=50',
      expect.anything(),
    ));    // The chosen filter is announced as pressed; the others are not.
    expect(screen.getByRole('button', { name: 'Success Only' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'DLQ (permanently failed)' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('includes scheduled and exhausted deliveries in the failures panel', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ data: [], pagination: { has_more: false, next_cursor: null } })));
    vi.stubGlobal('fetch', fetch);
    render(React.createElement(WebhookFailuresPanel, { refreshTrigger: 0 }), { wrapper });
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining('status=all_failed'), expect.anything()));
  });
});


it.each(['pl', 'en'] as const)('explains delivery conflicts accurately in %s', async locale => {
  const messages = locale === 'pl' ? pl : en;
  const localized = ({ children }: { children: React.ReactNode }) => React.createElement(NextIntlClientProvider, { locale, messages }, children);
  const logError = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    for (const operation of ['replay', 'forceRetry'] as const) {
      for (const changed of [true, false]) {
        vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => new Response(JSON.stringify(init?.method === 'POST'
          ? { error: { code: 'CONFLICT', message: changed ? 'Endpoint URL changed; this delivery cannot be retried' : 'Delivery status changed' } }
          : { data: [] }), { status: init?.method === 'POST' ? 409 : 200 })));
        const { result, unmount } = renderHook(useWebhookDeliveries, { wrapper: localized });
        await act(async () => { await result.current[operation]('delivery'); });
        expect(mocks.error).toHaveBeenLastCalledWith(changed ? messages.admin.webhooks.logs.destinationChanged
          : operation === 'replay' ? messages.admin.webhooks.logs.replayError : messages.common.error);
        unmount();
      }
    }
  } finally { logError.mockRestore(); }
});
