/**
 * IAB TCF v2.2 (`__tcfapi`): a decision only at `tcloaded` / `useractioncomplete`. Purposes (IAB GVL):
 * 1 store/access on a device, 3 create a personalised ads profile, 4 use it to select ads, 8 measure content performance.
 */
import type { ExternalConsent } from '@/lib/consent/categories';
import { global, guard, type ConsentAdapter } from './shared';

type TcData = { gdprApplies?: boolean; eventStatus?: string; listenerId?: number; purpose?: { consents?: Record<string, boolean> } };
type TcfApi = (command: string, version: number, cb: (data: TcData, success: boolean) => void, param?: unknown) => void;
export const TCF_MARKETING_PURPOSES = [1, 3, 4];
export const TCF_ANALYTICS_PURPOSES = [1, 8];

export function consentFromTcData(data: TcData | null, success: boolean): ExternalConsent {
  if (!success || !data || data.gdprApplies === false) return 'unknown';
  if (data.eventStatus !== 'tcloaded' && data.eventStatus !== 'useractioncomplete') return 'unknown';
  const all = (ids: number[]) => ids.every(id => data.purpose?.consents?.[id] === true);
  return { analytics: all(TCF_ANALYTICS_PURPOSES), marketing: all(TCF_MARKETING_PURPOSES) };
}

export const tcf: ConsentAdapter = {
  detect: (w) => typeof global(w, '__tcfapi') === 'function',
  // The state arrives through the listener (called right after registration); there is no synchronous read.
  read: () => 'unknown',
  subscribe: (w, _ctx, emit) => {
    let listenerId: number | undefined;
    const api = global<TcfApi>(w, '__tcfapi');
    guard(() => api?.('addEventListener', 2, (data, success) => {
      if (typeof data?.listenerId === 'number') listenerId = data.listenerId;
      if (data?.eventStatus === 'cmpuishown') return;
      emit(consentFromTcData(data, success));
    }), undefined);
    return () => { if (listenerId !== undefined) guard(() => api?.('removeEventListener', 2, () => undefined, listenerId), undefined); };
  },
};
