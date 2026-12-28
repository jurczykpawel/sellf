/** What the loader tells a buyer when a Managed Payments checkout is refused. @see src/app/embed/v1/checkout.js/route.ts */
import { describe, expect, it } from 'vitest';
import { GET } from '@/app/embed/v1/checkout.js/route';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

const script = await (await GET()).text();
const source = script.slice(script.indexOf('function errorMessage('), script.indexOf('function couponAppliedText('));
const errorMessage = new Function(`${source}; return errorMessage;`)() as
  (error: { status?: number; code?: string }, language: string, coupon?: boolean) => string;
const generic = { pl: 'Nie udało się otworzyć koszyka. Spróbuj ponownie.', en: 'Could not open checkout. Please try again.' };
const unavailable = { pl: 'Tego produktu nie można teraz kupić. Skontaktuj się ze sprzedawcą.', en: 'This product cannot be purchased right now. Contact the seller.' };
const retry = { pl: 'Nie udało się rozpocząć płatności. Spróbuj ponownie.', en: 'Could not start the payment. Please try again.' };

describe('loader messages for the Managed Payments mode', () => {
  const codes = Object.keys(pl.managedCheckout).concat(Object.keys(en.managedCheckout));
  it.each(['pl', 'en'] as const)('%s: every refusal code has its own text', language => {
    for (const code of new Set(codes)) {
      const text = errorMessage({ status: code === 'MANAGED_SESSION_FAILED' ? 503 : 422, code }, language, true);
      expect(text, code).not.toBe(generic[language]);
      // The refusal with a link to the product page keeps its own text.
      if (code !== 'STANDARD_CHECKOUT_REQUIRED') expect(text, code).toBe(code === 'MANAGED_SESSION_FAILED' ? retry[language] : unavailable[language]);
    }
  });
  it.each(['pl', 'en'] as const)('%s: other failures read as before', language => {
    expect(errorMessage({ status: 500 }, language)).toBe(generic[language]);
    expect(errorMessage({ status: 422, code: 'SOMETHING_ELSE' }, language)).toBe(generic[language]);
  });
});
