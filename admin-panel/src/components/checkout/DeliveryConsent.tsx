/** Consent to immediate delivery in the buyer's form (never inside Stripe's fields). @see lib/orders/delivery-consent.ts */
'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { consentGroups, consentKey } from '@/lib/orders/delivery-consent';
import type { ConsentGroup, DeliveryConsentProduct } from '@/lib/orders/delivery-consent';

/** One state for the card and the transfer form: what is shown, ticked and sent. */
export function useDeliveryConsent(products: DeliveryConsentProduct[]) {
  const locale = useLocale();
  const computed = consentGroups(products, locale);
  const cart = JSON.stringify(computed.map(consentKey));
  const [state, setState] = useState<{ cart: string; ticked: string[]; server: ConsentGroup[] | null; error: boolean }>(
    { cart, ticked: [], server: null, error: false });
  // Another set of products or another text: every box starts empty again.
  const current = state.cart === cart ? state : { cart, ticked: [], server: null, error: false };
  if (current !== state) setState(current);
  const groups = current.server ?? computed;
  const ticked = new Set(current.ticked);
  const accepted = groups.filter(group => ticked.has(consentKey(group))).map(({ text, productIds }) => ({ text, productIds }));
  return {
    groups,
    accepted,
    complete: accepted.length === groups.length,
    showError: current.error,
    isTicked: (group: ConsentGroup) => ticked.has(consentKey(group)),
    toggle: (group: ConsentGroup, on: boolean) => setState({ ...current,
      ticked: on ? [...current.ticked, consentKey(group)] : current.ticked.filter(key => key !== consentKey(group)) }),
    flag: () => setState(previous => ({ ...previous, error: true })),
    /** The server asks for something else (the seller changed the text meanwhile). */
    refuse: (server: ConsentGroup[]) => setState({ ...current, server, error: true }),
  };
}
export type DeliveryConsentState = ReturnType<typeof useDeliveryConsent>;

export default function DeliveryConsentFields({ consent }: { consent: DeliveryConsentState }) {
  const t = useTranslations('checkout.deliveryConsent');
  return <>
    {consent.groups.map((group, index) => {
      const invalid = consent.showError && !consent.isTicked(group);
      const errorId = `delivery-consent-error-${index}`;
      return (
        <div className="py-1" key={consentKey(group)} data-testid="delivery-consent">
          <label className="flex items-start cursor-pointer">
            <input type="checkbox" required checked={consent.isTicked(group)} onChange={event => consent.toggle(group, event.target.checked)}
              onInvalid={consent.flag} aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined}
              className="mt-0.5 w-4 h-4 shrink-0 text-sf-accent bg-sf-input border border-sf-border rounded focus:ring-2 focus:ring-sf-accent/50" />
            <span className="ml-3 text-sm text-sf-body break-words">
              {group.text}<span className="text-sf-danger ml-1">*</span>
              <span className="block mt-1 text-xs text-sf-muted">{t('appliesTo', { products: group.productNames.join(', ') })}</span>
            </span>
          </label>
          {invalid && <p id={errorId} role="alert" className="mt-1 ml-7 text-sm text-sf-danger">{t('required')}</p>}
        </div>
      );
    })}
  </>;
}
