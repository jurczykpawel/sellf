/** DB TEST: who can save the shop logo through the server action. REQUIRES: local Supabase. */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { saveShopLogo } from '@/lib/actions/shop-logo';
import { keepShopBranding, logoDb, png } from '../../helpers/shop-logo';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => session.client }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const picture = png(256, 256, [10, 10, 200, 255]).toString('base64');
const visitor = () => createClient(process.env.SUPABASE_URL ?? '', process.env.SUPABASE_ANON_KEY ?? '', { auth: { persistSession: false } });
const people: Record<'guest' | 'customer' | 'admin', SupabaseClient> = { guest: visitor(), customer: visitor(), admin: visitor() };
const ids: string[] = [];
let restore: () => Promise<void>;

const stored = async () => (await logoDb.from('shop_logo').select('hash')).data!.length;
const as = (who: keyof typeof people) => { session.client = people[who]; };

beforeAll(async () => {
  for (const who of ['customer', 'admin'] as const) {
    const email = `logo-action-${randomUUID()}@example.com`;
    const password = randomUUID();
    const created = await logoDb.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error) throw created.error;
    ids.push(created.data.user.id);
    if (who === 'admin') {
      const added = await logoDb.from('admin_users').insert({ user_id: created.data.user.id });
      if (added.error) throw added.error;
    }
    const signed = await people[who].auth.signInWithPassword({ email, password });
    if (signed.error) throw signed.error;
  }
});
afterAll(async () => {
  await logoDb.from('admin_users').delete().in('user_id', ids);
  for (const id of ids) await logoDb.auth.admin.deleteUser(id);
});
beforeEach(async () => {
  restore = await keepShopBranding();
  await logoDb.from('shop_logo').delete().not('hash', 'is', null);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await restore();
  await logoDb.from('audit_log').delete().in('performed_by', ids);
});

describe('saveShopLogo', () => {
  it.each(['guest', 'customer'] as const)('refuses a %s', async who => {
    as(who);
    expect((await saveShopLogo(picture)).success).toBe(false);
    expect(await stored()).toBe(0);
  });
  it('saves and removes for an administrator', async () => {
    as('admin');
    expect((await saveShopLogo(picture)).success).toBe(true);
    expect(await stored()).toBe(1);
    expect((await saveShopLogo(null)).success).toBe(true);
    expect(await stored()).toBe(0);
  });
  it('changes nothing in demo mode', async () => {
    as('admin');
    expect((await saveShopLogo(picture)).success).toBe(true);
    vi.stubEnv('DEMO_MODE', 'true');
    expect((await saveShopLogo(null)).success).toBe(false);
    expect(await stored()).toBe(1);
  });
  it('refuses a file that is not a PNG', async () => {
    as('admin');
    expect((await saveShopLogo(Buffer.from('%PDF-1.7\n').toString('base64'))).success).toBe(false);
    expect(await stored()).toBe(0);
  });
});
