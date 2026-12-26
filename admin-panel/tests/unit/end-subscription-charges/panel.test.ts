// @vitest-environment happy-dom
/**
 * "Remove" on a subscriber's access asks whether to end the charges too.
 * @see src/components/AccessManagementModal.tsx
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AccessManagementModal from '@/components/AccessManagementModal';
import pl from '@/messages/pl.json';
import en from '@/messages/en.json';
import type { UserWithAccess } from '@/types';

vi.mock('@/hooks/useProducts', () => ({ fetchAllProductsForDropdown: async () => [] }));

const entry = (id: string, charges: boolean) => ({ id: `a-${id}`, product_id: id, product_name: `Product ${id}`, product_description: '', product_price: 49, product_currency: 'PLN', product_is_active: true, access_created_at: '2026-12-01T10:00:00Z', product_slug: id, charges_subscription: charges });
const deleted: string[] = [];
const answer = { status: 200, body: {} as unknown };
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (init?.method !== 'DELETE') return new Response(JSON.stringify({ access: [entry('plan', true), entry('gift', false)] }), { status: 200 });
  deleted.push(url);
  return new Response(JSON.stringify(answer.body), { status: answer.status });
});
const onClose = vi.fn();

beforeEach(() => { deleted.length = 0; answer.status = 200; answer.body = {}; onClose.mockClear(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function open(locale: 'pl' | 'en') {
  const messages = locale === 'pl' ? pl : en;
  render(createElement(NextIntlClientProvider, { locale, messages, timeZone: 'Europe/Warsaw' },
    createElement(AccessManagementModal, { user: { id: 'u1', email: 'buyer@example.com' } as UserWithAccess, isOpen: true, onClose, onAccessChange: () => {} })));
  await screen.findByText('Product plan');
  return messages.admin.users.accessModal;
}
const removeButton = (name: string) => screen.getByText(name).closest('.group')!.querySelector('button')!;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe.each(['pl', 'en'] as const)('removing a subscriber (%s)', (locale) => {
  it('asks first, with the three answers, and focuses the question', async () => {
    const t = await open(locale);
    fireEvent.click(removeButton('Product plan'));
    expect(document.activeElement?.textContent).toContain(t.endChargesQuestion);
    expect(screen.getByText(t.endChargesExplanation)).toBeTruthy();
    for (const name of [t.endChargesAndRemove, t.removeAccessOnly]) expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(deleted).toEqual([]);
  });

  it('ends the charges with the main button', async () => {
    const t = await open(locale);
    fireEvent.click(removeButton('Product plan'));
    press(t.endChargesAndRemove);
    await waitFor(() => expect(deleted).toEqual(['/api/users/u1/access?product_id=plan&revoke_license=true&end_subscription=true']));
  });

  it('removes only the access with the second button', async () => {
    const t = await open(locale);
    fireEvent.click(removeButton('Product plan'));
    press(t.removeAccessOnly);
    await waitFor(() => expect(deleted).toEqual(['/api/users/u1/access?product_id=plan&revoke_license=true']));
  });

  it.each(['Escape', 'Cancel'])('returns to the list on %s without closing the window', async (way) => {
    const t = await open(locale);
    fireEvent.click(removeButton('Product plan'));
    if (way === 'Escape') fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    else press((locale === 'pl' ? pl : en).common.cancel);
    expect(screen.queryByText(t.endChargesQuestion)).toBeNull();
    expect([deleted, onClose.mock.calls.length]).toEqual([[], 0]);
    expect(document.activeElement).toBe(removeButton('Product plan'));
  });

  it('keeps the question and explains when Stripe refused', async () => {
    const t = await open(locale);
    answer.status = 502; answer.body = { error: 'x', error_code: 'SUBSCRIPTION_CANCEL_FAILED' };
    fireEvent.click(removeButton('Product plan'));
    press(t.endChargesAndRemove);
    expect(await screen.findByText(t.endChargesFailed)).toBeTruthy();
    expect(screen.getByText(t.endChargesQuestion)).toBeTruthy();
  });
});

it('removes access without a charging subscription with one click', async () => {
  const t = await open('en');
  fireEvent.click(removeButton('Product gift'));
  expect(screen.queryByText(t.endChargesQuestion)).toBeNull();
  await waitFor(() => expect(deleted).toEqual(['/api/users/u1/access?product_id=gift&revoke_license=true']));
});
