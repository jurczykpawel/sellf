// @vitest-environment happy-dom
import { createElement } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, expect, it, vi } from 'vitest';
import IntegrationsForm from '@/components/IntegrationsForm';
import { validateIntegrations } from '@/lib/validations/integrations';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('@/lib/actions/integrations', () => ({
  updateIntegrationsConfig: async (values: { ga4_measurement_id: string }) => ({
    success: false, error: 'Invalid fields', details: validateIntegrations(values).errors,
  }),
}));
vi.mock('@/components/settings/CurrencySettings', () => ({ default: () => null }));
vi.mock('@/components/settings/GUSSettings', () => ({ default: () => null }));
vi.mock('@/components/integrations/ConsentModeSettings', () => ({ default: () => null }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it.each([
  ['pl', 'Nieprawidłowy format identyfikatora pomiaru GA4. Użyj formatu G-XXXXXXXXXX.'],
  ['en', 'Invalid GA4 Measurement ID. Use the format G-XXXXXXXXXX.'],
])('explains an invalid GA4 Measurement ID in %s', async (locale, message) => {
  render(createElement(NextIntlClientProvider, { locale, messages: locale === 'pl' ? pl : en, timeZone: 'UTC',
    children: createElement(IntegrationsForm, {
      initialData: { gtm_ss_enabled: true, gtm_server_container_url: 'https://gtm.example.test' },
      hasExternalConsent: false,
    }),
  }));
  const input = screen.getByLabelText('GA4 Measurement ID');
  fireEvent.change(input, { target: { value: 'GTM-INVALID' } });
  fireEvent.submit(input.closest('form')!);
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
});
