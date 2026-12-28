/**
 * Who becomes the administrator of a shop that has none, checked on the real Auth server and database:
 * sign-in links are opened through the callback route, as a browser does.
 *
 * The file empties admin_users and hides the confirmation of every other account for its duration
 * (triggers off, so nothing else reacts) and restores both afterwards.
 *
 * @see supabase/migrations/20261222120000_release_2026_12_6.sql (claim_first_admin)
 */
import { execFileSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { getMessage, searchMessages } from '../../helpers/mailpit';

vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: vi.fn(async () => true) }));
vi.mock('@/lib/services/disposable-email', () => ({ DisposableEmailService: { validateEmail: async () => ({ isValid: true }) } }));
vi.mock('@/lib/services/pending-free-grants', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/services/pending-free-grants')>(), claimPendingFreeGrants: vi.fn(async () => 0),
}));

import { POST } from '@/app/[locale]/auth/callback/route';

const URL_ = process.env.SUPABASE_URL!;
const ANON = process.env.SUPABASE_ANON_KEY!;
const ORIGIN = 'https://shop.example.com';
const db = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const container = getTestDatabaseContainer();
const run = crypto.randomUUID().slice(0, 8);
const address = (name: string) => `first-${name}-${run}@example.com`;
const mine = `email LIKE 'first-%-${run}@example.com'`;

const sql = (query: string) => execFileSync('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'], { input: query, encoding: 'utf8' }).trim();
const quietly = (query: string) => sql(`BEGIN; SET LOCAL session_replication_role = replica; ${query}; COMMIT;`);

async function auth(path: string, body: unknown) {
  const response = await fetch(`${URL_}/auth/v1${path}`, { method: 'POST', body: JSON.stringify(body), headers: {
    apikey: ANON, authorization: `Bearer ${ANON}`, 'content-type': 'application/json',
    'x-forwarded-for': `10.${randomInt(255)}.${randomInt(255)}.${randomInt(1, 255)}` } });
  return response.status;
}

/** Asks for a sign-in link and returns the form its button posts, from the mail. */
async function linkToken(email: string): Promise<Record<string, string>> {
  const known = (await searchMessages(email)).length;
  expect(await auth('/otp', { email, create_user: true })).toBe(200);
  for (let i = 0; i < 40; i++) {
    const messages = await searchMessages(email);
    if (messages.length > known) {
      const [, token_hash, type] = (await getMessage(messages[0].ID)).HTML!.replaceAll('&amp;', '&').match(/token_hash=([\w-]{20,})&type=(\w+)/)!;
      return { token_hash, type };
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`No mail for ${email}`);
}

/** Presses the sign-in button of the link; returns where the shop sends the signed-in visitor. */
async function press(fields: Record<string, string>): Promise<string> {
  const response = await POST(new NextRequest(`${ORIGIN}/auth/callback`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN },
    body: new URLSearchParams(fields).toString(),
  }));
  const onward = (await response.clone().text()).match(/<meta http-equiv="refresh" content="0;url=([^"]+)"/)?.[1];
  const location = new URL(onward ?? response.headers.get('location')!);
  expect(location.searchParams.get('error')).toBeNull();
  return location.pathname;
}
const signIn = async (email: string) => press(await linkToken(email));

const pause = () => new Promise(resolve => setTimeout(resolve, 1100));

const admins = () => sql(`SELECT coalesce(string_agg(u.email, ',' ORDER BY u.email), '') FROM public.admin_users a JOIN auth.users u ON u.id = a.user_id`);

let savedAdmins = '[]';
let savedConfirmations = '[]';

beforeAll(() => {
  savedAdmins = sql(`SELECT coalesce(json_agg(a), '[]') FROM public.admin_users a`);
  savedConfirmations = sql(`SELECT coalesce(json_agg(json_build_object('id', id, 'at', email_confirmed_at)), '[]') FROM auth.users WHERE email_confirmed_at IS NOT NULL`);
  quietly(`UPDATE auth.users SET email_confirmed_at = NULL WHERE email_confirmed_at IS NOT NULL`);
});
beforeEach(() => {
  vi.stubEnv('SITE_URL', ORIGIN);
  vi.stubEnv('DEMO_MODE', 'false');
  vi.stubEnv('SELLF_ADMIN_EMAIL', '');
  quietly(`DELETE FROM public.admin_users`);
});
afterEach(() => {
  vi.unstubAllEnvs();
  quietly(`DELETE FROM public.admin_users`);
  sql(`DELETE FROM auth.users WHERE ${mine}`);
});
afterAll(() => {
  quietly(`UPDATE auth.users u SET email_confirmed_at = s.at FROM json_to_recordset('${savedConfirmations}') s(id uuid, at timestamptz) WHERE u.id = s.id;
    INSERT INTO public.admin_users SELECT * FROM json_populate_recordset(NULL::public.admin_users, '${savedAdmins.replaceAll("'", "''")}')`);
});

describe('first administrator of a shop', () => {
  it('is not assigned at registration', async () => {
    expect((await db.auth.admin.createUser({ email: address('made'), email_confirm: true })).error).toBeNull();
    expect(await auth('/signup', { email: address('signup'), password: 'Some-pass-123' })).toBe(200);
    expect(admins()).toBe('');
  });

  it('is only the configured address, compared without case and outer spaces', async () => {
    vi.stubEnv('SELLF_ADMIN_EMAIL', ` ${address('ania').toUpperCase()} `);
    expect(await signIn(address('stranger'))).toBe('/my-products');
    expect(admins()).toBe('');
    expect(await signIn(address('ania'))).toBe('/dashboard');
    expect(admins()).toBe(address('ania'));
    const id = sql(`SELECT id FROM auth.users WHERE email = '${address('ania')}'`);
    expect(sql(`SELECT count(*) FROM public.audit_log WHERE table_name = 'admin_users' AND operation = 'INSERT' AND (new_values->>'user_id' = '${id}' OR user_id = '${id}')`)).toBe('1');
  });

  it('without a configured address is the first confirmed one, past an unconfirmed registration', async () => {
    expect(await auth('/signup', { email: address('madeup'), password: 'Some-pass-123' })).toBe(200);
    expect(await signIn(address('ania'))).toBe('/dashboard');
    expect(await signIn(address('later'))).toBe('/my-products');
    expect(admins()).toBe(address('ania'));
  });

  it('without a configured address goes only to a freshly confirmed account; the address restores it any time', async () => {
    const email = address('client');
    expect((await db.auth.admin.createUser({ email, email_confirm: true })).error).toBeNull();
    sql(`UPDATE auth.users SET email_confirmed_at = now() - interval '2 hours' WHERE email = '${email}'`);
    const link = await linkToken(email);
    expect(await press(link)).toBe('/my-products');
    expect(admins()).toBe('');
    vi.stubEnv('SELLF_ADMIN_EMAIL', email);
    await pause(); // Auth sends one mail a second per address
    expect(await signIn(email)).toBe('/dashboard');
    expect(admins()).toBe(email);
  });

  it('is one account when two first sign-ins run side by side', async () => {
    const tokens = [await linkToken(address('one')), await linkToken(address('two'))];
    await Promise.all(tokens.map(press));
    expect(admins().split(',').filter(Boolean)).toHaveLength(1);
  });

  it('stays as it is in a shop that has one', async () => {
    await signIn(address('owner'));
    vi.stubEnv('SELLF_ADMIN_EMAIL', address('other'));
    expect(await signIn(address('other'))).toBe('/my-products');
    expect(admins()).toBe(address('owner'));
  });

  it('needs a confirmed address even when it is the configured one', async () => {
    const email = address('unconfirmed');
    const user = (await db.auth.admin.createUser({ email })).data.user!;
    expect((await db.rpc('claim_first_admin', { p_user_id: user.id, p_admin_email: email })).data).toBe(false);
    expect(admins()).toBe('');
  });

  it('is assigned by the server only', async () => {
    const user = (await db.auth.admin.createUser({ email: address('direct'), email_confirm: true })).data.user!;
    const visitor = createClient(URL_, ANON, { auth: { persistSession: false } });
    expect((await visitor.rpc('claim_first_admin', { p_user_id: user.id, p_admin_email: '' })).error?.code).toBe('42501');
    expect(admins()).toBe('');
  });
});
