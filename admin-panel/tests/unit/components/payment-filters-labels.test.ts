// @vitest-environment happy-dom
/**
 * Payments filters: the active status chip uses the same label as the status select.
 * @see src/components/admin/PaymentFilters.tsx
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import pl from '@/messages/pl.json';
import PaymentFilters from '@/components/admin/PaymentFilters';

vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string, values?: Record<string, string>) => {
    const text = [...namespace.split('.'), key].reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], pl) as string;
    return text.replace(/\{(\w+)\}/g, (_, name) => values?.[name] ?? '');
  },
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); vi.useRealTimers(); });

it.each([
  ['completed', 'Zakończona'], ['awaiting_payment', 'Oczekuje na przelew'], ['partially_refunded', 'Częściowo zwrócona'],
])('shows the translated label for status %s in the active filters', (status, label) => {
  render(createElement(PaymentFilters, {
    filters: { status, dateRange: '30', searchTerm: '' }, onFiltersChange: vi.fn(), onRefresh: vi.fn(), onSearchPendingChange: vi.fn(),
  }));
  expect(screen.getByText(`Status: ${label}`)).toBeTruthy();
  expect(screen.queryByText(`Status: ${status}`)).toBeNull();
});

it('waits for the pending search before allowing export', () => {
  render(createElement(PaymentFilters, {
    filters: { status: 'all', dateRange: 'all', searchTerm: '' }, onFiltersChange: vi.fn(), onRefresh: vi.fn(), onSearchPendingChange: vi.fn(),
  }));
  fireEvent.change(screen.getByLabelText('Szukaj'), { target: { value: 'buyer@example.com' } });
  expect((screen.getByRole('button', { name: /Eksportuj CSV/ }) as HTMLButtonElement).disabled).toBe(true);
});

it('keeps the previous search when pasted text exceeds the limit', () => {
  vi.useFakeTimers();
  const change = vi.fn();
  render(createElement(PaymentFilters, {
    filters: { status: 'all', dateRange: '30', searchTerm: 'abc' }, onFiltersChange: change, onRefresh: vi.fn(), onSearchPendingChange: vi.fn(),
  }));
  fireEvent.change(screen.getByLabelText('Szukaj'), { target: { value: 'a'.repeat(201) } });
  expect(screen.getByRole('alert').textContent).toContain('200');
  vi.runOnlyPendingTimers();
  expect(change).not.toHaveBeenCalled();
});

it.each([
  [403, 'license_required', 'Eksport włącza darmowy klucz Sellf.'],
  [429, 'rate_limited', 'Limit to 5 eksportów na godzinę. Spróbuj później.'],
  [403, undefined, 'Nie udało się wyeksportować płatności'],
  [500, undefined, 'Nie udało się wyeksportować płatności'],
  [0, undefined, 'Nie udało się wyeksportować płatności'],
] as const)('explains export failure %s (%s)', async (status, reason, message) => {
  vi.stubGlobal('fetch', async () => {
    if (!status) throw new TypeError('offline');
    return Response.json({ error: { details: reason && { reason: [reason] } } }, { status });
  });
  render(createElement(PaymentFilters, {
    filters: { status: 'all', dateRange: 'all', searchTerm: '' }, onFiltersChange: vi.fn(), onRefresh: vi.fn(), onSearchPendingChange: vi.fn(),
  }));
  fireEvent.click(screen.getByRole('button', { name: /Eksportuj CSV/ }));
  await vi.waitFor(() => expect(toast.error).toHaveBeenCalled());
  render(createElement('div', null, vi.mocked(toast.error).mock.calls[0][0] as React.ReactNode));
  expect(screen.getByText(message)).toBeTruthy();
  if (reason === 'license_required') {
    expect(screen.getByRole('link', { name: /ustawieniach licencji/ }).getAttribute('href')).toBe('/dashboard/settings?tab=license');
  }
});
