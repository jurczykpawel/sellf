// @vitest-environment happy-dom
/**
 * The editor's Reset next to "Sold at sale price" asks first, resets the stored count and shows
 * it at zero without marking the form as changed; declining or a failure keeps the count.
 * @see src/components/ProductFormModal/sections/SalePriceSection.tsx
 */
import React, { createElement, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SalePriceSection } from '@/components/ProductFormModal/sections/SalePriceSection';
import { initialFormData } from '@/components/ProductFormModal/types';

vi.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));
const t = (key: string) => key;

// Like useProductForm: a successful reset stores zero in the form, so the section's own "> 0" state changes.
function Harness({ onReset }: { onReset: () => Promise<boolean> }) {
  const [formData, setFormData] = useState({ ...initialFormData, price: 100, sale_price: 50, sale_quantity_limit: 3, sale_quantity_sold: 3 });
  const reset = async () => {
    const ok = await onReset();
    if (ok) setFormData(prev => ({ ...prev, sale_quantity_sold: 0 }));
    return ok;
  };
  return createElement(SalePriceSection, { formData, setFormData, t, salePriceDisplayValue: '50', setSalePriceDisplayValue: () => {}, omnibusEnabled: false, onResetSaleCounter: reset });
}

beforeEach(() => { vi.stubGlobal('React', React); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('asks before resetting and does nothing when the seller declines', async () => {
  const onReset = vi.fn();
  vi.stubGlobal('confirm', vi.fn(() => false));
  render(createElement(Harness, { onReset }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'resetSaleCounter' })); });
  expect(window.confirm).toHaveBeenCalledWith('resetSaleCounterConfirm');
  expect(onReset).not.toHaveBeenCalled();
});

it('resets through the editor and says so when it fails', async () => {
  vi.stubGlobal('confirm', vi.fn(() => true));
  const onReset = vi.fn().mockResolvedValue(false);
  render(createElement(Harness, { onReset }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'resetSaleCounter' })); });
  expect(onReset).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('alert').textContent).toBe('resetSaleCounterError');
});

it('confirms a successful reset next to the counter', async () => {
  vi.stubGlobal('confirm', vi.fn(() => true));
  render(createElement(Harness, { onReset: vi.fn().mockResolvedValue(true) }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'resetSaleCounter' })); });
  expect(screen.getByRole('status').textContent).toBe('resetSaleCounterDone');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps the section, shows 0 / 3, disables the reset and moves focus to the confirmation', async () => {
  vi.stubGlobal('confirm', vi.fn(() => true));
  render(createElement(Harness, { onReset: vi.fn().mockResolvedValue(true) }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'resetSaleCounter' })); });
  const status = screen.getByRole('status');
  expect(status.textContent).toBe('resetSaleCounterDone');
  expect(document.activeElement).toBe(status);
  expect(screen.getByText('0')).toBeTruthy();
  expect(screen.getByText(/\/\s*3/)).toBeTruthy();
  expect((screen.getByRole('button', { name: 'resetSaleCounter' }) as HTMLButtonElement).disabled).toBe(true);
});

it('has the reset confirmation in Polish and English', async () => {
  for (const messages of [(await import('@/messages/pl.json')).default, (await import('@/messages/en.json')).default]) {
    expect(JSON.stringify(messages)).toContain('"resetSaleCounterDone":');
  }
});
