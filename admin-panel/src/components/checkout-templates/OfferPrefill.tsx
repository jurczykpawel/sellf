'use client';

import { createContext, useContext } from 'react';
import { useSearchParams } from 'next/navigation';
import type { OfferPrefill } from '@/lib/payment/offer-prefill';

const OfferPrefillContext = createContext<OfferPrefill>({});

export function OfferPrefillProvider({ value, children }: { value: OfferPrefill; children: React.ReactNode }) {
  return <OfferPrefillContext.Provider value={value}>{children}</OfferPrefillContext.Provider>;
}

const NONE: OfferPrefill = {};

/** What the purchase handed to this offer checkout; nothing outside an offer (`oto=1`). */
export function useOfferPrefill(): OfferPrefill {
  const value = useContext(OfferPrefillContext);
  return useSearchParams()?.get('oto') === '1' ? value : NONE;
}
