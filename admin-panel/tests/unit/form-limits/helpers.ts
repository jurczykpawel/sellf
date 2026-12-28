/**
 * Form limit tests: real local database, real limiter, real routes and the local mailbox. Only the
 * request headers come from the test, so every case names its own address and network.
 * REQUIRES: Supabase running locally. Import first: it turns the limits on.
 */
import { randomUUID } from 'node:crypto';
import { solveChallenge, createChallenge } from 'altcha-lib/v1';
import { createClient } from '@supabase/supabase-js';
import { afterAll, vi } from 'vitest';
import { searchMessages, getMessage, visibleMailText } from '../../helpers/mailpit';

vi.hoisted(() => {
  process.env.RATE_LIMIT_TEST_MODE = 'true';
  process.env.TRUSTED_PROXY = 'true';
});
const state = vi.hoisted(() => ({ ip: '' }));
export const visitor = state;
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-forwarded-for': state.ip }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => undefined }),
}));
vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after: () => undefined }));

export const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
export const SITE = process.env.SITE_URL!;

export function network(): string {
  const byte = () => 1 + Math.floor(Math.random() * 250);
  return visitor.ip = `10.${byte()}.${byte()}.${byte()}`;
}
export const address = (tag: string, domain = 'example.com') => `${tag}-${randomUUID().slice(0, 12)}@${domain}`;

const products = new Set<string>();
const emails = new Set<string>();
export async function product(extra: Record<string, unknown> = {}): Promise<{ id: string; slug: string }> {
  const id = randomUUID(), slug = `fl-${id}`;
  const { error } = await db.from('products').insert({ id, slug, name: 'Form limit product', price: 0, currency: 'PLN', is_active: true, embed_enabled: true, ...extra });
  if (error) throw error;
  products.add(id);
  return { id, slug };
}
export function remember(email: string) { emails.add(email.toLowerCase()); return email; }
afterAll(async () => {
  const ids = [...products];
  if (ids.length) {
    for (const table of ['lead_submissions', 'user_product_access', 'payment_transactions', 'free_grant_contexts'] as const) {
      await db.from(table).delete().in('product_id', ids);
    }
    await db.from('products').delete().in('id', ids);
  }
  if (!emails.size) return;
  const { data } = await db.auth.admin.listUsers({ perPage: 1000 });
  for (const user of data.users.filter(u => u.email && emails.has(u.email))) await db.auth.admin.deleteUser(user.id);
});

export async function solved(): Promise<string> {
  const c = await createChallenge({ hmacKey: process.env.ALTCHA_HMAC_KEY!, maxNumber: 1000, expires: new Date(Date.now() + 600_000) });
  const s = await solveChallenge(c.challenge, c.salt, c.algorithm, c.maxnumber).promise;
  return Buffer.from(JSON.stringify({ ...c, number: s!.number })).toString('base64');
}

/** Visible text of the newest mail to `email`, waiting for it. */
export async function mailText(email: string, after = 0): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const messages = await searchMessages(email);
    if (messages.length > after) return visibleMailText((await getMessage(messages[0].ID)).HTML ?? '');
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('No mail');
}

/** A signed-in client of a confirmed account, as the browser session would be. */
export async function signedIn(email: string) {
  remember(email);
  const made = await db.auth.admin.createUser({ email, email_confirm: true });
  if (made.error) throw made.error;
  const link = await db.auth.admin.generateLink({ type: 'magiclink', email });
  const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const { error } = await client.auth.verifyOtp({ token_hash: link.data.properties!.hashed_token, type: 'magiclink' });
  if (error) throw error;
  return { client, id: made.data.user.id };
}
