/**
 * The e-mail change, password recovery and invite mails lead through /auth/callback, so opening a link
 * spends nothing; only the button press does. Real Auth server with the shipped templates, real route.
 * @see supabase/templates/email-change.html
 * @see src/app/[locale]/auth/callback/route.ts
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterAll, describe, expect, it } from 'vitest';
import { getMessage, searchMessages } from '../../helpers/mailpit';
import { GET, POST } from '@/app/[locale]/auth/callback/route';

const URL_ = process.env.SUPABASE_URL!;
const ANON = process.env.SUPABASE_ANON_KEY!;
const SITE = process.env.SITE_URL!;
/** Auth writes its own site_url into the mails; the app under test may listen on another port. */
const MAIL_SITE = readFileSync('../supabase/config.toml', 'utf8').match(/^site_url = "(.+)"/m)![1];
const db = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const run = crypto.randomUUID().slice(0, 8);
const address = (name: string) => `acc-${name}-${run}@example.com`;
const PASSWORD = 'First-pass-123';
const users: string[] = [];
afterAll(async () => { for (const id of users) await db.auth.admin.deleteUser(id); });

async function confirmedUser(email: string) {
  const { data, error } = await db.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  users.push(data.user.id);
  return data.user.id;
}
async function mailTo(email: string) {
  for (let i = 0; i < 40; i++) {
    const messages = await searchMessages(email);
    if (messages.length) return (await getMessage(messages[0].ID)).HTML!.replaceAll('&amp;', '&');
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`No mail for ${email}`);
}
/** The mail's button: it must point at the shop's callback with the token and its type. */
function button(html: string, type: string): URL {
  expect(html).not.toContain('/auth/v1/verify');
  const link = new URL(html.match(/href="([^"]*token_hash=[^"]*)"/)![1]);
  expect(`${link.origin}${link.pathname}`).toBe(`${MAIL_SITE}/auth/callback`);
  expect(link.searchParams.get('type')).toBe(type);
  return link;
}
/** What a mail scanner does, twice: a GET without any cookie. */
async function scan(link: URL) {
  for (let i = 0; i < 2; i++) {
    const page = await GET(new NextRequest(link));
    expect(page.status).toBe(200);
    expect(await page.text()).toContain(`value="${link.searchParams.get('token_hash')}"`);
  }
}
const press = (link: URL) => POST(new NextRequest(`${SITE}/auth/callback`, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE },
  body: new URLSearchParams({ token_hash: link.searchParams.get('token_hash')!, type: link.searchParams.get('type')!, locale: 'pl' }).toString(),
}));
const signedIn = (response: Response) => /sb-[^=]*auth-token[^=]*=[^;]+/.test(response.headers.get('set-cookie') ?? '');

describe('account mails lead through the sign-in callback', () => {
  it('changes an address only after both mailboxes press their button', async () => {
    const [before, after] = [address('old'), address('new')];
    const id = await confirmedUser(before);
    const session = await createClient(URL_, ANON, { auth: { persistSession: false } }).auth.signInWithPassword({ email: before, password: PASSWORD });
    const changed = await fetch(`${URL_}/auth/v1/user`, { method: 'PUT', body: JSON.stringify({ email: after }),
      headers: { apikey: ANON, authorization: `Bearer ${session.data.session!.access_token}`, 'content-type': 'application/json' } });
    expect(changed.status).toBe(200);

    const [current, requested] = [await mailTo(before), await mailTo(after)];
    for (const html of [current, requested]) {
      expect(html).toContain(after);
      expect(html).toContain(before);
      expect(html.indexOf('Obecny adres email')).toBeLessThan(html.indexOf(before));
      expect(html.indexOf('Nowy adres email')).toBeLessThan(html.indexOf(after, html.indexOf('Nowy adres email')));
    }
    const links = [button(current, 'email_change'), button(requested, 'email_change')];
    await scan(links[0]);
    await scan(links[1]);

    const first = await press(links[0]);
    expect(first.status).toBe(200);
    expect(await first.text()).toContain('link wysłany na drugi adres');
    expect(signedIn(first)).toBe(false);
    expect((await db.auth.admin.getUserById(id)).data.user!.email).toBe(before);

    const second = await press(links[1]);
    expect(second.status).toBe(303);
    expect(signedIn(second)).toBe(true);
    expect((await db.auth.admin.getUserById(id)).data.user!.email).toBe(after);
  });

  it('signs in from a recovery mail only on the button press', async () => {
    const email = address('recovery');
    await confirmedUser(email);
    expect((await createClient(URL_, ANON, { auth: { persistSession: false } }).auth.resetPasswordForEmail(email)).error).toBeNull();
    const link = button(await mailTo(email), 'recovery');
    await scan(link);
    const response = await press(link);
    expect(response.status).toBe(303);
    expect(signedIn(response)).toBe(true);
  });

  it('accepts an invitation only on the button press', async () => {
    const email = address('invite');
    const { data, error } = await db.auth.admin.inviteUserByEmail(email);
    expect(error).toBeNull();
    users.push(data.user!.id);
    const link = button(await mailTo(email), 'invite');
    await scan(link);
    expect((await db.auth.admin.getUserById(data.user!.id)).data.user!.email_confirmed_at).toBeFalsy();
    const response = await press(link);
    expect(response.status).toBe(303);
    expect(signedIn(response)).toBe(true);
  });
});
