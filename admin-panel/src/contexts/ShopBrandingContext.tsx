'use client';

import { createContext, useContext } from 'react';

export interface ShopBranding {
  shop_name?: string;
  logo_url?: string | null;
}

/** The shop's name and logo for panel pages that do not load the shop settings themselves. */
const ShopBrandingContext = createContext<ShopBranding | null>(null);

export function ShopBrandingProvider({ value, children }: { value: ShopBranding | null; children: React.ReactNode }) {
  return <ShopBrandingContext.Provider value={value}>{children}</ShopBrandingContext.Provider>;
}

export const useShopBranding = () => useContext(ShopBrandingContext);
