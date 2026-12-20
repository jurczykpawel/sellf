/** Klaro: `klaro.getManager().consents` `{service: bool}`; the seller names the services of each category. */
import { global, guard, watch, type ConsentAdapter } from './shared';

type Manager = { confirmed?: boolean; consents?: Record<string, boolean>; watch?: (w: Watcher) => void; unwatch?: (w: Watcher) => void };
type Watcher = { update: (manager: Manager, name: string) => void };
type Klaro = { getManager?: () => Manager; show?: () => void };

export const klaro: ConsentAdapter = {
  detect: (w) => typeof global<Klaro>(w, 'klaro')?.getManager === 'function',
  read: (w, ctx) => guard(() => {
    const manager = global<Klaro>(w, 'klaro')?.getManager?.();
    if (!manager?.confirmed || !manager.consents) return 'unknown';
    const any = (services: string[] = []) => services.some(s => manager.consents?.[s] === true);
    return { analytics: any(ctx.mapping.analytics), marketing: any(ctx.mapping.marketing) };
  }, 'unknown'),
  subscribe: (w, ctx, emit) => {
    const manager = guard(() => global<Klaro>(w, 'klaro')?.getManager?.(), undefined);
    const watcher: Watcher = { update: (_m, name) => { if (name === 'consents' || name === 'saveConsents') emit(klaro.read(w, ctx)); } };
    guard(() => manager?.watch?.(watcher), undefined);
    const stop = watch(w, () => klaro.read(w, ctx), emit, { intervalMs: 1000 });
    return () => { guard(() => manager?.unwatch?.(watcher), undefined); stop(); };
  },
  openPreferences: (w) => guard(() => {
    const show = global<Klaro>(w, 'klaro')?.show;
    if (typeof show !== 'function') return false;
    show();
    return true;
  }, false),
};
