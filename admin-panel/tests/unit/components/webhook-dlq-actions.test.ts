// @vitest-environment happy-dom
/**
 * Delivery actions match what the server accepts: a delivery closed by an endpoint address change
 * shows that reason instead of Replay, a delivery without a measured time shows no "nullms", and
 * the endpoint's Delivery Logs window offers Replay for a dead-letter delivery.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import WebhookLogsTable from '@/components/webhooks/WebhookLogsTable';
import WebhookLogsDrawer from '@/components/WebhookLogsDrawer';
import { computeEligibility } from '@/lib/webhooks/selection-eligibility';
import en from '@/messages/en.json';
import type { WebhookEndpoint, WebhookLog } from '@/types/webhooks';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const wrapper = ({ children }: { children: React.ReactNode }) => React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, children);
const dead = (id: string, extra: Partial<WebhookLog> = {}) => ({ id, endpoint_id: 'endpoint', event_type: 'purchase.completed', status: 'permanently_failed', http_status: 0,
  duration_ms: null, created_at: '2026-12-12T10:00:00Z', ...extra }) as unknown as WebhookLog;

describe('dead-letter delivery actions', () => {
  it('names an address change instead of offering Replay, and shows no "nullms"', () => {
    render(React.createElement(WebhookLogsTable, { logs: [dead('moved', { endpoint_url_changed: true })], onRetry: vi.fn(), retryingId: null, onReplay: vi.fn(), replayingId: null }), { wrapper });
    expect(screen.queryByRole('button', { name: en.admin.webhooks.logs.replay })).toBeNull();
    expect(screen.getByText(en.admin.webhooks.logs.destinationChangedBadge)).toBeTruthy();
    expect(document.body.textContent).not.toContain('nullms');
  });

  it('leaves an address-change delivery out of batch Replay', () => {
    const logs = [dead('moved', { endpoint_url_changed: true }), dead('kept')];
    expect(computeEligibility(logs, new Set(['moved', 'kept'])).replayIds).toEqual(['kept']);
  });

  it('offers Replay in the endpoint Delivery Logs window', async () => {
    const fetch = vi.fn(async (input: string) => new Response(JSON.stringify(input.includes('/replay')
      ? { data: { status: 'enqueued' } }
      : { data: [dead('kept')], pagination: { has_more: false, next_cursor: null } })));
    vi.stubGlobal('fetch', fetch);
    render(React.createElement(WebhookLogsDrawer, { endpoint: { id: 'endpoint', url: 'https://hooks.example.com/a', is_active: true } as WebhookEndpoint, isOpen: true, onClose: vi.fn() }), { wrapper });
    fireEvent.click(await screen.findByRole('button', { name: en.admin.webhooks.logs.replay }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/webhooks/logs/kept/replay'), expect.anything()));
  });
});
