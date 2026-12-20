/** OneTrust: `OnetrustActiveGroups` (`,C0002,C0004,`), `IsAlertBoxClosed()` false = no decision; groups configurable. */
import { ONETRUST_DEFAULT_GROUPS } from '@/lib/consent/external/server-cookies';
import { global, guard, watch, type AdapterContext, type ConsentAdapter } from './shared';

type OneTrust = { IsAlertBoxClosed?: () => boolean; OnConsentChanged?: (cb: () => void) => void; ToggleInfoDisplay?: () => void };
const groups = (ctx: AdapterContext) => ({ analytics: ctx.mapping.analytics ?? ONETRUST_DEFAULT_GROUPS.analytics, marketing: ctx.mapping.marketing ?? ONETRUST_DEFAULT_GROUPS.marketing });

export const onetrust: ConsentAdapter = {
  detect: (w) => typeof global(w, 'OneTrust') === 'object',
  read: (w, ctx) => guard(() => {
    const ot = global<OneTrust>(w, 'OneTrust');
    const active = global<string>(w, 'OnetrustActiveGroups');
    if (!ot?.IsAlertBoxClosed?.() || typeof active !== 'string') return 'unknown';
    const has = (ids: string[]) => ids.some(id => active.includes(`,${id},`));
    return { analytics: has(groups(ctx).analytics), marketing: has(groups(ctx).marketing) };
  }, 'unknown'),
  subscribe: (w, ctx, emit) => {
    let active = true;
    // OptanonWrapper belongs to the seller; OnConsentChanged has no removal, so the callback checks `active`.
    guard(() => global<OneTrust>(w, 'OneTrust')?.OnConsentChanged?.(() => { if (active) emit(onetrust.read(w, ctx)); }), undefined);
    const stop = watch(w, () => onetrust.read(w, ctx), emit, { intervalMs: 1000 });
    return () => { active = false; stop(); };
  },
  openPreferences: (w) => guard(() => {
    const ot = global<OneTrust>(w, 'OneTrust');
    if (typeof ot?.ToggleInfoDisplay !== 'function') return false;
    ot.ToggleInfoDisplay();
    return true;
  }, false),
};
