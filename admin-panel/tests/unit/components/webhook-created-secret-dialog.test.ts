// @vitest-environment happy-dom
/**
 * After an endpoint is created, the webhooks page shows its full signing secret once in a
 * dialog; closing the dialog discards the value.
 * @see src/components/WebhooksPageContent.tsx
 */
import React, { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import WebhooksPageContent from '@/components/WebhooksPageContent';

const mocks = vi.hoisted(() => ({ createdSecret: null as string | null, clearCreatedSecret: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useWebhooks', () => ({
  useWebhooks: () => ({ endpoints: [], loading: false, submitting: false, fetchEndpoints: vi.fn(), createEndpoint: vi.fn(),
    updateEndpoint: vi.fn(), deleteEndpoint: vi.fn(), setEndpointActive: vi.fn(), testEndpoint: vi.fn(), clearFormError: vi.fn(),
    formError: null, createdSecret: mocks.createdSecret, clearCreatedSecret: mocks.clearCreatedSecret }),
}));
vi.mock('@/components/webhooks/AbandonedEventsPanel', () => ({ default: () => null }));
vi.mock('@/components/WebhookFailuresPanel', () => ({ default: () => null }));
vi.mock('@/components/WebhookLogsDrawer', () => ({ default: () => null }));
vi.mock('@/lib/supabase/client', () => ({ createClient: vi.fn() }));

const full = `whsec_${'0'.repeat(28)}a1b2`;
const messages = { en, pl } as const;
const show = (locale: 'en' | 'pl') => render(createElement(NextIntlClientProvider, { locale, messages: messages[locale] as never, onError: () => {} },
  createElement(WebhooksPageContent)));

beforeEach(() => { vi.stubGlobal('React', React); mocks.createdSecret = null; });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

it('shows no secret dialog before an endpoint is created', () => {
  show('en');
  expect(screen.queryByDisplayValue(full)).toBeNull();
});

it.each(['en', 'pl'] as const)('shows the created secret once and discards it on close (%s)', (locale) => {
  mocks.createdSecret = full;
  show(locale);
  const w = messages[locale].admin.webhooks;
  expect(screen.getByRole('dialog', { name: w.createdSecretTitle })).toBeTruthy();
  expect(screen.getByDisplayValue(full)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: w.createdSecretDone }));
  expect(mocks.clearCreatedSecret).toHaveBeenCalledOnce();
});
