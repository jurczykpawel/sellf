// @vitest-environment happy-dom
/**
 * The add-on button in the cart says which add-on it adds and whether it is in the order (rc.1 A pkt 5).
 * @see src/app/[locale]/checkout/[slug]/components/OrderBumpList.tsx
 */
import { createElement } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import OrderBumpList from '@/app/[locale]/checkout/[slug]/components/OrderBumpList';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import type { OrderBumpWithProduct } from '@/types/order-bump';

afterEach(() => cleanup());

const bump = (id: string, title: string): OrderBumpWithProduct => ({
  bump_id: `bump-${id}`, bump_product_id: id, bump_product_name: title, bump_product_description: null, bump_product_icon: null,
  bump_price: 19, original_price: 29, bump_access_duration: null, bump_currency: 'PLN', bump_title: title, bump_description: null,
  display_order: 0, urgency_duration_minutes: null,
});

function renderList(locale: 'en' | 'pl', selected: string[], onToggle = vi.fn()) {
  return render(createElement(NextIntlClientProvider, { locale, messages: locale === 'pl' ? pl : en },
    createElement(OrderBumpList, { bumps: [bump('a', 'Workbook'), bump('b', 'Templates')], selectedBumpIds: new Set(selected), onToggle })));
}

it.each([
  ['en', 'Add to order: Workbook', 'Added: Templates'],
  ['pl', 'Dodaj: Workbook', 'Dodano: Templates'],
] as const)('each add-on button names its add-on and exposes its state (%s)', (locale, addName, addedName) => {
  const onToggle = vi.fn();
  renderList(locale, ['b'], onToggle);
  const add = screen.getByRole('button', { name: addName });
  const added = screen.getByRole('button', { name: addedName });
  expect(add.getAttribute('aria-pressed')).toBe('false');
  expect(added.getAttribute('aria-pressed')).toBe('true');
  // The visible text stays part of the accessible name (WCAG 2.5.3).
  expect(add.getAttribute('aria-label')).toContain(add.textContent!.trim());
  fireEvent.click(add);
  expect(onToggle).toHaveBeenCalledWith('a');
});

// The card scrolled sideways when the add-on button took focus: the glow stuck out of it.
it('keeps the card glow inside its own clipping box', () => {
  renderList('en', []);
  const card = screen.getByRole('button', { name: 'Add to order: Workbook' }).closest('.rounded-2xl')!;
  const clip = card.querySelector('.blur-3xl')!.parentElement!;
  expect(clip).not.toBe(card);
  expect([...clip.classList]).toEqual(expect.arrayContaining(['absolute', 'inset-0', 'overflow-hidden']));
});
