// @vitest-environment happy-dom
import { createElement } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import IntegrationsForm from '@/components/IntegrationsForm';
import en from '@/messages/en.json';

const save = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/actions/integrations', () => ({ updateIntegrationsConfig: save }));
vi.mock('@/components/settings/CurrencySettings', () => ({ default: () => null }));
vi.mock('@/components/settings/GUSSettings', () => ({ default: () => null }));
vi.mock('@/components/integrations/ConsentModeSettings', () => ({ default: () => null }));

afterEach(cleanup);

it('locks the fields while a save is running, so no change is shown without being sent', async () => {
  let finish = (_: { success: boolean }) => {};
  save.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue({ success: true });
  render(createElement(NextIntlClientProvider, { locale: 'en', messages: en, timeZone: 'UTC',
    children: createElement(IntegrationsForm, { initialData: { gtm_ss_enabled: true, gtm_server_container_url: 'https://gtm.example.test' }, hasExternalConsent: false }) }));
  const input = screen.getByLabelText<HTMLInputElement>('GA4 Measurement ID'), form = input.closest('form')!;
  fireEvent.change(input, { target: { value: 'G-FIRST00000' } });
  fireEvent.submit(form);
  expect(input.closest('fieldset')?.disabled).toBe(true);
  finish({ success: true });
  await waitFor(() => expect(input.closest('fieldset')!.disabled).toBe(false));
  fireEvent.change(input, { target: { value: 'G-SECOND0000' } });
  fireEvent.submit(form);
  await waitFor(() => expect(save).toHaveBeenLastCalledWith({ ga4_measurement_id: 'G-SECOND0000' }));
});
