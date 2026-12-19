/** Any cookie: name + text meaning consent for each category (e.g. `marketing:true`, `C0004:1`). */
import { readCookie } from '@/lib/consent/categories';
import { parseCustomCookie } from '@/lib/consent/external/server-cookies';
import { guard, watch, type ConsentAdapter } from './shared';

export const custom: ConsentAdapter = {
  detect: (_w, ctx) => Boolean(ctx.mapping.cookie && (ctx.mapping.analytics?.length || ctx.mapping.marketing?.length)),
  read: (w, ctx) => guard(() => {
    const raw = ctx.mapping.cookie ? readCookie(w.document.cookie, ctx.mapping.cookie) : undefined;
    return raw ? parseCustomCookie(raw, ctx.mapping.analytics ?? [], ctx.mapping.marketing ?? []) : 'unknown';
  }, 'unknown'),
  subscribe: (w, ctx, emit) => watch(w, () => custom.read(w, ctx), emit, { intervalMs: 1000 }),
};
