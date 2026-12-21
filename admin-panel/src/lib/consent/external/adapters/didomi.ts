/** Didomi by vendor ids from the seller's account (mapping.analytics / mapping.marketing); otherwise TCF or Consent Mode. */
import { global, guard, watch, type AdapterContext, type ConsentAdapter } from './shared';

type Didomi = {
  shouldUserStatusBeCollected?: () => boolean;
  getCurrentUserStatus?: () => { vendors?: Record<string, { enabled?: boolean }> };
  on?: (event: string, cb: () => void) => void;
  preferences?: { show?: () => void };
};
const configured = (ctx: AdapterContext) => Boolean(ctx.mapping.analytics?.length || ctx.mapping.marketing?.length);

export const didomi: ConsentAdapter = {
  detect: (w, ctx) => configured(ctx) && (typeof global(w, 'Didomi') === 'object' || Array.isArray(global(w, 'didomiOnReady'))),
  read: (w, ctx) => guard(() => {
    const api = global<Didomi>(w, 'Didomi');
    if (!api?.getCurrentUserStatus || api.shouldUserStatusBeCollected?.() !== false) return 'unknown';
    const vendors = api.getCurrentUserStatus().vendors ?? {};
    const enabled = (ids: string[] = []) => ids.length > 0 && ids.every(id => vendors[id]?.enabled === true);
    return { analytics: enabled(ctx.mapping.analytics), marketing: enabled(ctx.mapping.marketing) };
  }, 'unknown'),
  subscribe: (w, ctx, emit) => {
    let active = true;
    const queue = ((w as Record<string, unknown>).didomiOnReady ??= []) as Array<(api: Didomi) => void>;
    guard(() => queue.push((api) => api.on?.('consent.changed', () => { if (active) emit(didomi.read(w, ctx)); })), 0);
    const stop = watch(w, () => didomi.read(w, ctx), emit, { intervalMs: 1000 });
    return () => { active = false; stop(); };
  },
  openPreferences: (w) => guard(() => {
    const show = global<Didomi>(w, 'Didomi')?.preferences?.show;
    if (typeof show !== 'function') return false;
    show();
    return true;
  }, false),
};
