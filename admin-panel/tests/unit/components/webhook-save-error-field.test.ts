// @vitest-environment happy-dom
/**
 * A refused webhook save is shown in the form, at the URL field when the URL is the reason, not as a
 * toast over the Update button; the URL label is tied to its input (W368, E3-B5).
 * @see src/hooks/useWebhooks.ts
 * @see src/components/webhooks/WebhookFormModal.tsx
 */
import { createElement } from 'react';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api/client';
const h = vi.hoisted(() => ({ update: vi.fn(), create: vi.fn(), listAll: vi.fn(async () => ({ data: [], truncated: false })), toastError: vi.fn(), toastSuccess: vi.fn() }));
vi.mock('@/lib/api/client', async importOriginal => ({ ...await importOriginal<object>(), api: { update: h.update, create: h.create, listAll: h.listAll } }));
vi.mock('next-intl', () => { const translate = (key: string) => key; return { useTranslations: () => translate, useLocale: () => 'en' }; });
vi.mock('sonner', () => ({ toast: { error: h.toastError, success: h.toastSuccess } }));
vi.mock('@/hooks/useProducts', () => ({ useProductsDropdown: () => ({ products: [], loading: false, fetchProducts: vi.fn() }) }));
vi.mock('@/components/ui/Modal', () => ({
  BaseModal: ({ children }: { children: React.ReactNode }) => createElement('div', null, children),
  ModalHeader: () => null,
  ModalBody: ({ children }: { children: React.ReactNode }) => createElement('div', null, children),
  ModalFooter: ({ children }: { children: React.ReactNode }) => createElement('div', null, children),
  Button: ({ children }: { children: React.ReactNode }) => createElement('button', null, children),
}));
import { useWebhooks } from '@/hooks/useWebhooks';
import WebhookFormModal from '@/components/webhooks/WebhookFormModal';
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('keeps a refused URL as a field error of the form instead of a toast', async () => {
  h.update.mockRejectedValueOnce(new ApiError('VALIDATION_ERROR', 'Invalid URL', 400, { url_reason: ['https_required'] }));
  const { result } = renderHook(() => useWebhooks());
  await act(async () => { expect(await result.current.updateEndpoint('ep_1', { url: 'http://10.0.0.1/hook' })).toBe(false); });
  expect(h.toastError).not.toHaveBeenCalled();
  expect(result.current.formError).toEqual({ field: 'url', message: 'urlErrors.https_required' });
  await act(async () => { h.update.mockResolvedValueOnce({}); await result.current.updateEndpoint('ep_1', { url: 'https://example.com/hook' }); });
  expect(result.current.formError).toBeNull();
});

it('keeps another refusal as a form-level error', async () => {
  h.create.mockRejectedValueOnce(new ApiError('INTERNAL', 'Could not save', 500));
  const { result } = renderHook(() => useWebhooks());
  await act(async () => { expect(await result.current.createEndpoint({ url: 'https://example.com/hook' })).toBe(false); });
  expect(h.toastError).not.toHaveBeenCalled();
  expect(result.current.formError).toEqual({ message: 'Could not save' });
});

it('shows the URL error beside the labelled URL field', () => {
  render(createElement(WebhookFormModal, { isOpen: true, onClose: vi.fn(), onSubmit: vi.fn(), editingEndpoint: null, isSubmitting: false,
    onSecretRotated: vi.fn(), submitError: { field: 'url', message: 'The address is private' } }));
  const url = screen.getByLabelText('url') as HTMLInputElement;
  expect(url.type).toBe('url');
  expect(url.getAttribute('aria-invalid')).toBe('true');
  const error = screen.getByText('The address is private');
  expect(error.getAttribute('role')).toBe('alert');
  expect(url.getAttribute('aria-describedby')).toContain(error.id);
});

it('shows a form-level save error inside the form', () => {
  render(createElement(WebhookFormModal, { isOpen: true, onClose: vi.fn(), onSubmit: vi.fn(), editingEndpoint: null, isSubmitting: false,
    onSecretRotated: vi.fn(), submitError: { message: 'Could not save' } }));
  expect(screen.getByText('Could not save').getAttribute('role')).toBe('alert');
  expect((screen.getByLabelText('url') as HTMLInputElement).getAttribute('aria-invalid')).not.toBe('true');
});

it('translates a refused payload field selection', async () => {
  h.create.mockRejectedValueOnce(new ApiError('INVALID_INPUT', 'Unsupported payload field(s): customer.email', 400, { payload_field_selection: ['unsupported'] }));
  const { result } = renderHook(() => useWebhooks());
  await act(async () => { expect(await result.current.createEndpoint({ url: 'https://example.com/hook' })).toBe(false); });
  expect(result.current.formError).toEqual({ message: 'customization.fieldsInvalid' });
});
