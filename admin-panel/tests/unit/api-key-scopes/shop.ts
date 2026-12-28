/**
 * Real API keys, real routes, real database. Import this file first: it stubs the request cookies,
 * so `authenticate` takes the key path unless a test signs the administrator in.
 * REQUIRES: Supabase running locally.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { NextRequest } from 'next/server';
import { afterAll, vi } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const hoisted = vi.hoisted(() => ({ sessionUser: null as { id: string; email: string } | null, headers: {} as Record<string, string>, client: null as unknown }));
export const session = hoisted;
vi.mock('next/headers', () => ({ headers: async () => new Headers(hoisted.headers), cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {} }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock('@/lib/supabase/server', async () => {
  const { createAdminClient } = await import('@/lib/supabase/admin');
  return { createClient: async () => {
    if (hoisted.client) return hoisted.client;
    const client = createAdminClient();
    return { from: client.from.bind(client), rpc: client.rpc.bind(client),
      auth: { getUser: async () => ({ data: { user: hoisted.sessionUser }, error: null }) } };
  } };
});

export async function db() {
  const { createAdminClient } = await import('@/lib/supabase/admin');
  return createAdminClient();
}
export const sql = (statement: string) => execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'],
  { input: statement, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();

export const tag = () => randomUUID().replaceAll('-', '').slice(0, 12);
const cleanups: Array<() => unknown> = [];
export const cleanup = (task: () => unknown) => { cleanups.push(task); };
afterAll(async () => { for (const task of cleanups.reverse()) await task(); });

export async function makeAdmin() {
  const client = await db();
  const email = `scopes-admin-${tag()}@example.com`;
  const created = await client.auth.admin.createUser({ email, password: randomUUID(), email_confirm: true });
  if (created.error) throw created.error;
  const id = created.data.user.id;
  const admin = await client.from('admin_users').upsert({ user_id: id }, { onConflict: 'user_id' }).select('id').single();
  if (admin.error) throw admin.error;
  cleanup(async () => { await client.from('api_keys').delete().eq('admin_user_id', admin.data.id); await client.from('admin_users').delete().eq('user_id', id); await client.auth.admin.deleteUser(id); });
  return { userId: id, adminId: admin.data.id, email };
}

export async function makeKey(adminId: string, scopes: string[], rateLimit = 1000) {
  const { hashApiKey } = await import('@/lib/api/api-keys');
  const client = await db();
  const key = `sf_test_${randomBytes(32).toString('hex')}`;
  const { data, error } = await client.from('api_keys').insert({ name: `scopes ${tag()}`, key_prefix: key.slice(0, 12), key_hash: hashApiKey(key), admin_user_id: adminId, scopes, rate_limit_per_minute: rateLimit }).select('id').single();
  if (error) throw error;
  return { key, id: data.id as string };
}

type Handler = (request: NextRequest, context: { params: Promise<{ id: string }> }) => Promise<Response>;
/** `key: null` = the administrator's panel session. */
export async function call(handler: unknown, key: string | null, options: { method?: string; path?: string; id?: string; body?: unknown; ip?: string } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', origin: process.env.SITE_URL!, 'sec-fetch-site': 'same-origin' };
  if (key) headers.authorization = `Bearer ${key}`;
  if (options.ip) headers['x-forwarded-for'] = options.ip;
  hoisted.headers = headers;
  const request = new NextRequest(`${process.env.SITE_URL}/api/v1/${options.path ?? ''}`,
    { method: options.method ?? 'GET', headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) });
  const response = await (handler as Handler)(request, { params: Promise.resolve({ id: options.id ?? '' }) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

export async function makeProduct(fields: Record<string, unknown> = {}) {
  const client = await db();
  const slug = `scopes-${tag()}`;
  const { data, error } = await client.from('products').insert({ name: slug, slug, price: 20, currency: 'USD', is_active: true, ...fields }).select('id, slug').single();
  if (error) throw error;
  cleanup(async () => { await client.from('products').delete().eq('id', data.id); });
  return data;
}

export async function makeOrder(productId: string, fields: Record<string, unknown> = {}) {
  const client = await db();
  const { data, error } = await client.from('payment_transactions').insert({ session_id: `cs_test_${tag()}`, product_id: productId,
    customer_email: `buyer-${tag()}@example.com`, amount: 20, currency: 'USD', status: 'completed', ...fields } as never).select('id, customer_email').single();
  if (error) throw error;
  cleanup(async () => { await client.from('payment_transactions').delete().eq('id', data.id); });
  return data;
}
