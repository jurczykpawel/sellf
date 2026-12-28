// @vitest-environment happy-dom
import { createElement } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, expect, it, vi } from 'vitest';
import IntegrationsForm from '@/components/IntegrationsForm';
import { validateIntegrations, type IntegrationsInput } from '@/lib/validations/integrations';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

const saved = vi.hoisted(() => ({ values: undefined as object | undefined }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('@/lib/actions/integrations', () => ({
  updateIntegrationsConfig: async (values: IntegrationsInput) => ({
    success: false, error: 'Invalid fields', details: validateIntegrations(saved.values ?? values).errors,
  }),
}));
vi.mock('@/components/settings/CurrencySettings', () => ({ default: () => null }));
vi.mock('@/components/settings/GUSSettings', () => ({ default: () => null }));
vi.mock('@/components/integrations/ConsentModeSettings', () => ({ default: () => null }));

afterEach(() => { cleanup(); vi.clearAllMocks(); saved.values = undefined; });

it.each([
  ['pl', 'Nieprawidłowy format identyfikatora pomiaru GA4. Użyj formatu G-XXXXXXXXXX.'],
  ['en', 'Invalid GA4 Measurement ID. Use the format G-XXXXXXXXXX.'],
])('explains an invalid GA4 Measurement ID in %s', async (locale, message) => {
  render(createElement(NextIntlClientProvider, { locale, messages: locale === 'pl' ? pl : en, timeZone: 'UTC' },
    createElement(IntegrationsForm, {
      initialData: { gtm_ss_enabled: true, gtm_server_container_url: 'https://gtm.example.test' },
      hasExternalConsent: false,
    })));
  const input = screen.getByLabelText('GA4 Measurement ID');
  fireEvent.change(input, { target: { value: 'GTM-INVALID' } });
  fireEvent.submit(input.closest('form')!);
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
});

const wrong = {
  gtm_container_id: 'GTM_wrong', gtm_server_container_url: 'http://gtm.example.test', umami_website_id: 'wrong-id',
  umami_script_url: 'wrong-id', facebook_pixel_id: 'abc', facebook_capi_token: 'too-short', facebook_test_event_code: 'x'.repeat(101),
};
it.each((['pl', 'en'] as const).flatMap(locale => (Object.keys(wrong) as (keyof typeof wrong)[]).map(field => [locale, field] as const)))(
  'explains in %s a refused %s', async (locale, field) => {
    const messages = locale === 'pl' ? pl : en;
    saved.values = { [field]: wrong[field] };
    const { container } = render(createElement(NextIntlClientProvider, { locale, messages, timeZone: 'UTC' },
    createElement(IntegrationsForm, { hasExternalConsent: false })));
    fireEvent.submit(container.querySelector('form')!);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(messages.integrations.invalidFields[field]).toBeTruthy();
    expect(toast.error).toHaveBeenCalledWith(messages.integrations.invalidFields[field]);
  });
