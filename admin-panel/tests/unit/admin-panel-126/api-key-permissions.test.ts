// @vitest-environment happy-dom
/** A key is created only with chosen permissions; a rotation says when the old key still works. */
import React, { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ApiKeyFormModal from '@/components/ApiKeyFormModal';
import ApiKeysPageContent from '@/components/ApiKeysPageContent';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));
const messages = { en, pl } as const;
const show = (locale: 'en' | 'pl', element: React.ReactElement) =>
  render(createElement(NextIntlClientProvider, { locale, messages: messages[locale] as never, timeZone: 'UTC' }, element));
beforeEach(() => { vi.stubGlobal('React', React); vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const texts = { en: 'Select at least one permission', pl: 'Zaznacz co najmniej jedno uprawnienie' } as const;

describe('new key form', () => {
  const open = (locale: 'en' | 'pl') => {
    const submit = vi.fn().mockResolvedValue(undefined);
    show(locale, createElement(ApiKeyFormModal, { isOpen: true, onClose: vi.fn(), onSubmit: submit, isSubmitting: false }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Integration' } });
    return { submit, form: screen.getByRole('textbox').closest('form')!, full: () => screen.getAllByRole('checkbox')[0] };
  };
  it.each(['en', 'pl'] as const)('asks for a permission when none is checked (%s)', locale => {
    const { submit, form, full } = open(locale);
    fireEvent.click(full());
    fireEvent.submit(form);
    expect(submit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(texts[locale]);
    fireEvent.click(full());
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.submit(form);
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ scopes: ['*'] }));
  });
});

describe('rotation', () => {
  const key = { id: 'aaaaaaaa-0000-4000-a000-000000000001', name: 'Key', key_prefix: 'sf_test_x', scopes: ['*'], is_active: true, revoked_at: null,
    expires_at: null, rotation_grace_until: null, created_at: '2026-01-01T00:00:00Z', last_used_at: null, usage_count: 0, rate_limit_per_minute: 60 };
  const rotate = async (locale: 'en' | 'pl', deactivated: boolean) => {
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => ({ ok: true, json: async () => init?.method === 'POST'
      ? { data: { new_key: { key: 'sf_test_new' }, old_key: { deactivated } } } : { data: [key] } })));
    await act(async () => { show(locale, createElement(ApiKeysPageContent)); });
    await act(async () => { fireEvent.click(screen.getByTitle(messages[locale].admin.apiKeys.rotateKey)); });
    const buttons = screen.getAllByRole('button', { name: messages[locale].admin.apiKeys.rotateKey });
    await act(async () => { fireEvent.click(buttons[buttons.length - 1]); });
  };
  const warnings = { en: 'The old key still works. Revoke it in the list.', pl: 'Stary klucz nadal działa. Unieważnij go na liście.' } as const;
  it.each(['en', 'pl'] as const)('warns that the old key still works (%s)', async locale => {
    await rotate(locale, false);
    expect(screen.getByDisplayValue('sf_test_new')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe(warnings[locale]);
    expect(toasts.warning).toHaveBeenCalledWith(warnings[locale]);
    expect(toasts.success).not.toHaveBeenCalled();
  });
  it('reports success when the old key was deactivated', async () => {
    await rotate('en', true);
    expect(toasts.success).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
