// @vitest-environment happy-dom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import WebhookTestModal from '@/components/webhooks/WebhookTestModal';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
afterEach(cleanup);

it('defaults to a generic test on opening, reopening and switching endpoints', () => {
  const endpoint = {
    id: crypto.randomUUID(), url: 'https://receiver.invalid', events: ['purchase.completed'],
    secret: '', is_active: true, product_filter_mode: 'all' as const, created_at: new Date().toISOString(),
  };
  const onTest = vi.fn();
  const modal = (isOpen: boolean, target = endpoint) => createElement(WebhookTestModal, {
    isOpen, endpoint: target, onClose: vi.fn(), onTest, isSending: false,
  });
  const { rerender } = render(modal(true));
  const select = () => screen.getByRole<HTMLSelectElement>('combobox');
  expect.soft(select().value).toBe('test.event');
  fireEvent.change(select(), { target: { value: 'purchase.completed' } });
  fireEvent.click(screen.getByText('testModal.sendTest'));
  expect(onTest).toHaveBeenCalledWith('purchase.completed');
  rerender(modal(false));
  rerender(modal(true));
  expect.soft(select().value).toBe('test.event');
  fireEvent.change(select(), { target: { value: 'purchase.completed' } });
  rerender(modal(true, { ...endpoint, id: crypto.randomUUID(), url: 'https://other.invalid' }));
  expect(select().value).toBe('test.event');
});
