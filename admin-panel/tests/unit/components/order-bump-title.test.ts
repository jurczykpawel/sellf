// @vitest-environment happy-dom
/** A suggested bump title follows the product and the special price until the seller edits it. */
import { createElement } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Product } from '@/types';
vi.mock('next-intl', () => ({
  useLocale: () => 'pl',
  useTranslations: () => (key: string, values?: Record<string, string>) => key === 'form.defaultTitle' ? `${values!.name} za ${values!.price}` : key,
}));
import OrderBumpFormModal from '@/components/OrderBumpFormModal';
afterEach(cleanup);

const products = [
  { id: 'main', name: 'Kurs', price: 199, currency: 'PLN', is_active: true, product_type: 'one_time' },
  { id: 'bump', name: 'Ebook', price: 79, currency: 'PLN', is_active: true, product_type: 'one_time' },
] as unknown as Product[];

function open(editingBump: unknown = null) {
  const view = render(createElement(OrderBumpFormModal, { products, loadingProducts: false, editingBump: editingBump as never, onSubmit: vi.fn(), onClose: vi.fn(), isSubmitting: false }));
  const [main, bump] = view.container.querySelectorAll('select');
  const title = () => view.container.querySelector<HTMLInputElement>('input[type="text"]')!;
  const special = () => view.container.querySelector<HTMLInputElement>('input#useCustomPrice, input[type="checkbox"]')!;
  const price = () => view.container.querySelector<HTMLInputElement>('input[type="number"], input[inputmode="decimal"]')!;
  const pick = () => { fireEvent.change(main, { target: { value: 'main' } }); fireEvent.change(bump, { target: { value: 'bump' } }); };
  return { title, special, price, pick };
}

it('follows the special price and returns to the regular one', () => {
  const form = open();
  form.pick();
  expect(form.title().value).toBe('Ebook za 79');
  fireEvent.click(form.special());
  fireEvent.change(form.price(), { target: { value: '49' } });
  expect(form.title().value).toBe('Ebook za 49');
  fireEvent.click(form.special());
  expect(form.title().value).toBe('Ebook za 79');
});

it('leaves a title the seller typed, and an edited bump title, untouched', () => {
  const form = open();
  form.pick();
  fireEvent.change(form.title(), { target: { value: 'Mój tytuł' } });
  fireEvent.click(form.special());
  fireEvent.change(form.price(), { target: { value: '49' } });
  expect(form.title().value).toBe('Mój tytuł');
  cleanup();
  const edited = open({ id: 'b', main_product_id: 'main', bump_product_id: 'bump', bump_title: 'Ebook za 79', bump_price: null, bump_description: null, is_active: true, access_duration_days: null, urgency_duration_minutes: null });
  fireEvent.click(edited.special());
  fireEvent.change(edited.price(), { target: { value: '49' } });
  expect(edited.title().value).toBe('Ebook za 79');
});
