/**
 * Account rules enforced in the database, checked on the real Auth server: the first confirmation and an
 * address change hand the account to the mailbox owner, and order content reaches a mail only from the shop.
 * @see supabase/migrations/20261222120000_release_2026_12_6.sql
 */
import { execFileSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, describe, expect, it } from 'vitest';
import { deliverMagicLink } from '@/lib/auth/magic-link/deliver';
import { useSupabaseBuyerEmails as enableSupabaseBuyerEmails } from '../../helpers/buyer-email-setting';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { getMessage, searchMessages, visibleMailText } from '../../helpers/mailpit';

enableSupabaseBuyerEmails();

const URL_ = process.env.SUPABASE_URL!;
const ANON = process.env.SUPABASE_ANON_KEY!;
const db = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const container = getTestDatabaseContainer();
const PASSWORD = 'First-pass-123';
const run = crypto.randomUUID().slice(0, 8);
const address = (name: string) => `own-${name}-${run}@example.com`;

const sql = (query: string) => execFileSync('docker', ['exec', container, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atc', query], { encoding: 'utf8' }).trim();

/** Public Auth endpoint as any browser reaches it; each call is a visitor with an own network address. */
async function auth(path: string, body: unknown, token = ANON, method = 'POST') {
  const response = await fetch(`${URL_}/auth/v1${path}`, { method, body: JSON.stringify(body), headers: {
    apikey: ANON, authorization: `Bearer ${token}`, 'content-type': 'application/json',
    'x-forwarded-for': `10.${randomInt(255)}.${randomInt(255)}.${randomInt(1, 255)}` } });
  return { status: response.status, body: await response.json().catch(() => ({})) as Record<string, never> & { access_token: string; refresh_token: string } };
}
const signIn = (email: string, password = PASSWORD) => auth('/token?grant_type=password', { email, password });
async function newestMail(email: string, known = 0) {
  for (let i = 0; i < 40; i++) {
    const messages = await searchMessages(email);
    if (messages.length > known) return getMessage(messages[0].ID);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`No mail for ${email}`);
}
const tokenIn = (html: string) => html.replaceAll('&amp;', '&').match(/token(?:_hash)?=([\w-]{20,})/)![1];
/** Asks for a sign-in link as the mailbox owner and opens it. */
async function openOwnLink(email: string, type = 'email') {
  const known = (await searchMessages(email)).length;
  expect((await auth('/otp', { email, create_user: true })).status).toBe(200);
  return auth('/verify', { type, token_hash: tokenIn((await newestMail(email, known)).HTML!) });
}
const pause = () => new Promise(resolve => setTimeout(resolve, 1100)); // Auth sends one mail a second per address

const TRANSFER = { holder: 'Workshop Shop', account: 'PL61109010140000071219812874', title: 'Order 99', amount: '123 PLN' };
const CONTENT = {
  mail_kind: 'transfer_placed', purchase_product: 'Workshop seat', purchase_product_subject: 'Workshop seat', purchase_amount: '123 PLN', transfer: TRANSFER,
  pay_url: `https://shop.example.com/en/order/${crypto.randomUUID()}/transfer?token=123456.${'a'.repeat(43)}`,
};
const stored = (email: string) => sql(`SELECT coalesce(u.raw_user_meta_data::text,'')||coalesce(string_agg(i.identity_data::text,''),'')
  FROM auth.users u LEFT JOIN auth.identities i ON i.user_id=u.id WHERE u.email='${email}' GROUP BY u.id`);
const CONTENT_WORDS = /Workshop|transfer|pay_url|mail_kind|purchase_/;

afterAll(() => { sql(`DELETE FROM auth.users WHERE email LIKE '%-${run}@example.com'`); });

describe('account of a confirmed address', () => {
  it.each(['its confirmation mail', 'a sign-in link'])('starts without an earlier password after %s', async way => {
    const email = address(way === 'a sign-in link' ? 'link' : 'signup');
    expect((await auth('/signup', { email, password: PASSWORD })).status).toBe(200);
    const mail = await newestMail(email);
    if (way === 'a sign-in link') { await pause(); expect((await openOwnLink(email)).status).toBe(200); }
    else expect((await auth('/verify', { type: 'email', token_hash: tokenIn(mail.HTML!) })).status).toBe(200);
    expect((await signIn(email)).status).toBe(400);
    await pause();
    expect((await openOwnLink(email)).status).toBe(200);
  });

  it('keeps the password an administrator gave a confirmed account, also after a new one and link sign-ins', async () => {
    const email = address('admin-made');
    const user = (await db.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })).data.user!;
    expect((await signIn(email)).status).toBe(200);
    expect((await openOwnLink(email)).status).toBe(200);
    expect((await signIn(email)).status).toBe(200);
    expect((await db.auth.admin.updateUserById(user.id, { password: 'Second-pass-123' })).error).toBeNull();
    expect((await signIn(email, 'Second-pass-123')).status).toBe(200);
  });

  it('takes no password from a signed-in session and keeps the one in force', async () => {
    const [plain, admin] = [address('session'), address('session-admin')];
    const session = (await openOwnLink(plain)).body;
    expect((await auth('/user', { password: 'Other-pass-123' }, session.access_token, 'PUT')).status).not.toBe(200);
    expect((await signIn(plain, 'Other-pass-123')).status).toBe(400);
    await db.auth.admin.createUser({ email: admin, password: PASSWORD, email_confirm: true });
    const token = (await signIn(admin)).body.access_token;
    await auth('/user', { password: 'Other-pass-123' }, token, 'PUT');
    expect((await signIn(admin, 'Other-pass-123')).status).toBe(400);
    expect((await signIn(admin)).status).toBe(200);
    expect((await auth('/user', { data: { locale: 'pl' } }, token, 'PUT')).status).toBe(200);
  });

  it('opens from an invitation', async () => {
    const email = address('invited');
    expect((await db.auth.admin.inviteUserByEmail(email)).error).toBeNull();
    expect((await auth('/verify', { type: 'invite', token_hash: tokenIn((await newestMail(email)).HTML!) })).status).toBe(200);
  });

  it('ends earlier sessions, the password and linked sign-ins when its address changes', async () => {
    const [before, after] = [address('before'), address('after')];
    const user = (await db.auth.admin.createUser({ email: before, password: PASSWORD, email_confirm: true })).data.user!;
    sql(`INSERT INTO auth.identities(user_id,provider,provider_id,identity_data,last_sign_in_at,created_at,updated_at) VALUES('${user.id}','github','${user.id}','{"sub":"${user.id}"}',now(),now(),now())`);
    const earlier = (await signIn(before)).body;
    expect((await auth('/user', { email: after }, earlier.access_token, 'PUT')).status).toBe(200);
    let last;
    for (const email of [before, after]) {
      last = await auth('/verify', { type: 'email_change', token_hash: tokenIn((await newestMail(email)).HTML!) });
      expect(last.status).toBe(200);
    }
    expect(sql(`SELECT email FROM auth.users WHERE id='${user.id}'`)).toBe(after);
    expect((await auth('/token?grant_type=refresh_token', { refresh_token: earlier.refresh_token })).status).toBe(400);
    expect((await signIn(after)).status).toBe(400);
    expect(sql(`SELECT string_agg(provider,',') FROM auth.identities WHERE user_id='${user.id}'`)).toBe('email');
    expect((await auth('/token?grant_type=refresh_token', { refresh_token: last!.body.refresh_token })).status).toBe(200);
    expect((await openOwnLink(after)).status).toBe(200);
  });
});

describe('linked sign-ins at the first confirmation', () => {
  const idOf = (email: string) => sql(`SELECT id FROM auth.users WHERE email='${email}'`);
  const providers = (email: string) => sql(`SELECT string_agg(provider,',' ORDER BY provider) FROM auth.identities WHERE user_id='${idOf(email)}'`);
  const link = (email: string, data: Record<string, unknown>) => sql(`INSERT INTO auth.identities(user_id,provider,provider_id,identity_data,last_sign_in_at,created_at,updated_at)
    VALUES('${idOf(email)}','github','${crypto.randomUUID()}','${JSON.stringify(data)}',now(),now(),now())`);
  /** An account that waits for its first confirmation, with a GitHub sign-in already on it. */
  async function waiting(name: string, data: (email: string) => Record<string, unknown>) {
    const email = address(name);
    expect((await auth('/signup', { email, password: PASSWORD })).status).toBe(200);
    link(email, { sub: crypto.randomUUID(), ...data(email) });
    return email;
  }
  const confirm = async (email: string) => auth('/verify', { type: 'email', token_hash: tokenIn((await newestMail(email)).HTML!) });

  it.each([
    ['the same address', (email: string) => ({ email, email_verified: false })],
    ['another address', () => ({ email: `elsewhere-${run}@example.com`, email_verified: false })],
    ['no statement about its address', (email: string) => ({ email })],
  ])('drops an unconfirmed provider identity with %s, and the link signs in', async (name, data) => {
    const email = await waiting(`unverified-${name.replaceAll(' ', '-')}`, data);
    const signedIn = await confirm(email);
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.access_token).toBeTruthy();
    expect(providers(email)).toBe('email');
    await pause();
    expect((await openOwnLink(email)).status).toBe(200);
  });

  it('keeps a provider identity whose address the provider confirmed', async () => {
    const email = await waiting('verified', address => ({ email: address, email_verified: true }));
    expect((await confirm(email)).status).toBe(200);
    expect(providers(email)).toBe('email,github');
  });

  it('opens an account whose only sign-in was the unconfirmed provider, by link', async () => {
    const email = await waiting('provider-only', address => ({ email: address, email_verified: false }));
    sql(`DELETE FROM auth.identities WHERE user_id='${idOf(email)}' AND provider='email'`);
    expect((await confirm(email)).status).toBe(200);
    expect(providers(email)).toBe('');
    await pause();
    expect((await openOwnLink(email)).status).toBe(200);
  });

  it('leaves a confirmed account as it is at a later sign-in', async () => {
    const email = address('confirmed-linked');
    await db.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
    link(email, { sub: crypto.randomUUID(), email, email_verified: false });
    expect((await openOwnLink(email)).status).toBe(200);
    expect(providers(email)).toBe('email,github');
  });
});

describe('order content of an account mail', () => {
  it.each(['/otp', '/signup'])('is left out of a mail requested directly at %s', async path => {
    const [forged, plain] = [address(`direct${path.slice(1)}`), address(`plain${path.slice(1)}`)];
    const extra = path === '/signup' ? { password: PASSWORD } : { create_user: true };
    expect((await auth(path, { email: forged, ...extra, data: { ...CONTENT, locale: 'en', note: 'kept' } })).status).toBe(200);
    expect((await auth(path, { email: plain, ...extra, data: { locale: 'en', note: 'kept' } })).status).toBe(200);
    const [mail, reference] = [await newestMail(forged), await newestMail(plain)];
    expect(mail.Subject).toBe(reference.Subject);
    const text = (html: string, email: string) => visibleMailText(html).replaceAll(email, 'ADDRESS').replaceAll(tokenIn(html), 'TOKEN');
    expect(text(mail.HTML!, forged)).toBe(text(reference.HTML!, plain));
    expect(stored(forged)).not.toMatch(CONTENT_WORDS);
    const shape = (email: string) => sql(`SELECT u.raw_app_meta_data, u.raw_user_meta_data - 'sub' - 'email', i.provider, i.provider_id=u.id::text, i.identity_data - 'sub' - 'email' - 'locale' - 'note'
      FROM auth.users u JOIN auth.identities i ON i.user_id=u.id WHERE u.email='${email}'`);
    expect(shape(forged).split('|')).toEqual(shape(plain).split('|'));
    expect((await auth('/verify', { type: 'email', token_hash: tokenIn(mail.HTML!) })).status).toBe(200);
  });

  it('cannot be stored by the account itself', async () => {
    const email = address('self');
    const token = (await openOwnLink(email)).body.access_token;
    await auth('/user', { data: { ...CONTENT, note: 'kept' } }, token, 'PUT');
    expect(stored(email)).not.toMatch(CONTENT_WORDS);
    expect(stored(email)).toContain('kept');
  });

  it.each(['new', 'unconfirmed', 'confirmed'])('reaches a buyer with a %s account and leaves the account afterwards', async state => {
    const email = address(`order-${state}`);
    if (state !== 'new') await db.auth.admin.createUser({ email, email_confirm: state === 'confirmed' });
    const send = { email, redirectTo: 'http://localhost:3777/auth/callback?flow=login', shouldCreateUser: true };
    expect(await deliverMagicLink({ ...send, data: { ...CONTENT, locale: 'en' } })).toEqual({ ok: true });
    const mail = await newestMail(email);
    expect(mail.Subject).toContain('Workshop seat');
    expect(visibleMailText(mail.HTML!)).toContain(TRANSFER.account);
    expect(stored(email)).not.toMatch(CONTENT_WORDS);
    // Asking Auth again sends a plain mail, and its public answers carry nothing of the order.
    expect(JSON.stringify((await auth('/signup', { email, password: PASSWORD })).body)).not.toMatch(CONTENT_WORDS);
    const known = (await searchMessages(email)).length;
    await pause();
    await auth('/otp', { email, create_user: true });
    expect(visibleMailText((await newestMail(email, known)).HTML!)).not.toContain(TRANSFER.account);
  });

  it('leaves the account also when Auth refuses to send', async () => {
    const email = address('refused');
    await db.auth.admin.createUser({ email, email_confirm: true });
    const send = { email, redirectTo: 'http://localhost:3777/auth/callback?flow=login', shouldCreateUser: true };
    sql(`UPDATE auth.users SET recovery_sent_at=now()+interval '5 minutes' WHERE email='${email}'`);
    expect(await deliverMagicLink({ ...send, data: { ...CONTENT, locale: 'pl' } })).toMatchObject({ ok: false });
    expect(stored(email)).not.toMatch(CONTENT_WORDS);
    expect(stored(email)).toContain('"locale": "pl"');
  });
});
