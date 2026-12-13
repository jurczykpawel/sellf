/**
 * Client for `GET /api/admin/dashboard`: the dashboard widgets' reads, abortable and
 * independent of the router's navigation state (unlike server actions).
 * @see src/app/api/admin/dashboard/route.ts
 */
import { api } from '@/lib/api/client';
import type { TaxMode } from '@/lib/actions/shop-config';

export function readDashboard<T>(read: string, params: Record<string, string | number | undefined> = {}, signal?: AbortSignal): Promise<T> {
  return api.getInternal<T>('admin/dashboard', { read, ...params }, signal);
}

/** Shop settings the product editor starts from (currency, VAT, Omnibus). */
export interface ProductEditorShopDefaults {
  default_currency: string;
  tax_rate: number | null;
  tax_mode: TaxMode;
  omnibus_enabled: boolean;
  is_vat_exempt: boolean;
  vat_exempt_note: string | null;
}

/** A GET, so the editor does not wait behind the page's queued server actions. */
export function readProductDefaults(signal?: AbortSignal): Promise<ProductEditorShopDefaults | null> {
  return readDashboard<ProductEditorShopDefaults | null>('productDefaults', {}, signal);
}
