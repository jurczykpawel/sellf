/**
 * A name given at sign-up reaches a profile only for a confirmed address, and profile fields are bounded
 * in the form and in the database. Checked on the real Auth server and PostgREST.
 * REQUIRES: Supabase running locally.
 */
import { createClient } from '@supabase/supabase-js';
import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { getMessage, searchMessages } from '../../helpers/mailpit';
import { ProfileUpdateDTO } from '@/lib/validations/profile';

const URL_ = process.env.SUPABASE_URL!, ANON = process.env.SUPABASE_ANON_KEY!;
const db = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const users: string[] = [];
const address = () => `br-${randomUUID()}@example.com`;
afterAll(async () => {
  for (const email of users) {
    const id = (await db.rpc('find_user_id_by_email', { p_email: email })).data as string | null;
    if (id) await db.auth.admin.deleteUser(id);
  }
});

async function auth(path: string, body: unknown, token = ANON) {
  const response = await fetch(`${URL_}/auth/v1${path}`, { method: 'POST', body: JSON.stringify(body), headers: { apikey: ANON,
    authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-forwarded-for': `10.${randomInt(255)}.${randomInt(255)}.${randomInt(1, 255)}` } });
  return { status: response.status, body: await response.json().catch(() => ({})) as { access_token: string; user: { user_metadata: Record<string, unknown> } } };
}
async function mailToken(email: string, known = 0) {
  for (let i = 0; i < 40; i++) {
    const messages = await searchMessages(email);
    if (messages.length > known) return (await getMessage(messages[0].ID)).HTML!.replaceAll('&amp;', '&').match(/token(?:_hash)?=([\w-]{20,})/)![1];
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`No mail for ${email}`);
}
const profile = async (id: string) => (await db.from('profiles').select('full_name, avatar_url').eq('id', id).single()).data;
const PLANTED = { full_name: 'Planted Name', name: 'Planted Name', avatar_url: 'https://stranger.example/a.png', note: 'kept' };

describe('name given at sign-up', () => {
  it.each(['its confirmation mail', 'a sign-in link of the owner'])('leaves no trace once the owner confirms by %s', async way => {
    const email = address(); users.push(email);
    expect((await auth('/signup', { email, password: 'Planted-pass-123', data: PLANTED })).status).toBe(200);
    let token = await mailToken(email);
    if (way !== 'its confirmation mail') {
      await new Promise(resolve => setTimeout(resolve, 1100));
      expect((await auth('/otp', { email, create_user: true })).status).toBe(200);
      token = await mailToken(email, 1);
    }
    const session = await auth('/verify', { type: 'email', token_hash: token });
    expect(session.status).toBe(200);
    const id = (await db.rpc('find_user_id_by_email', { p_email: email })).data as string;
    expect(await profile(id)).toEqual({ full_name: null, avatar_url: null });
    const stored = (await db.auth.admin.getUserById(id)).data.user!.user_metadata;
    expect(Object.keys(stored)).not.toEqual(expect.arrayContaining(['full_name']));
    for (const key of ['full_name', 'name', 'avatar_url']) expect(stored).not.toHaveProperty(key);
    expect(stored.note).toBe('kept');
  });

  // An administrator, the history import and Google or GitHub create the account and confirm it at once.
  it('reaches the profile of an account created confirmed', async () => {
    const email = address(); users.push(email);
    const made = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { full_name: 'Jan Kowalski', avatar_url: 'https://img.example/j.png' } });
    expect(made.error).toBeNull();
    expect(await profile(made.data.user!.id)).toEqual({ full_name: 'Jan Kowalski', avatar_url: 'https://img.example/j.png' });
  });

  it('is cut to what a profile holds, so the account is still created', async () => {
    const email = address(); users.push(email);
    const made = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { full_name: `Jan\n${'x'.repeat(900)}` } });
    expect(made.error).toBeNull();
    expect((await profile(made.data.user!.id))!.full_name).toBe(`Jan${'x'.repeat(198)}`);
  });
});

const ORDINARY = { first_name: 'Jan', last_name: 'Kowalski', full_name: 'Jan Kowalski', company_name: 'ACME sp. z o.o.',
  address_line1: 'ul. Długa 1', address_line2: 'lok. 2', city: 'Łódź', zip_code: '90-001', country: 'PL', tax_id: '1234563218' };

describe('profile fields', () => {
  it('saves an ordinary profile with an address in two fields, and the longest values checkout writes', async () => {
    expect(ProfileUpdateDTO.safeParse(ORDINARY).success).toBe(true);
    expect(ProfileUpdateDTO.safeParse({ first_name: 'a'.repeat(100), last_name: 'b'.repeat(100), full_name: 'c'.repeat(201),
      address_line1: 'd'.repeat(300), company_name: 'e'.repeat(200), zip_code: '1'.repeat(20) }).success).toBe(true);
  });
  it.each([['city', 201], ['display_name', 201], ['tax_id', 201], ['address_line1', 301], ['full_name', 202], ['zip_code', 21], ['first_name', 101]] as const)(
    'refuses %s of %i characters in the form', (field, length) => expect(ProfileUpdateDTO.safeParse({ [field]: 'a'.repeat(length) }).success).toBe(false));
  it.each(['city', 'address_line2', 'full_name', 'timezone'])('refuses a line break in %s in the form', field =>
    expect(ProfileUpdateDTO.safeParse({ [field]: 'a\nb' }).success).toBe(false));

  it('refuses oversized values and control characters sent straight to PostgREST', async () => {
    const email = address(); users.push(email);
    await db.auth.admin.createUser({ email, password: 'Admin-pass-123', email_confirm: true });
    const own = createClient(URL_, ANON, { auth: { persistSession: false } });
    const { data } = await own.auth.signInWithPassword({ email, password: 'Admin-pass-123' });
    const patch = async (values: Record<string, string>) => (await own.from('profiles').update(values).eq('id', data.user!.id)).error?.code ?? null;
    expect(await patch(ORDINARY)).toBeNull();
    for (const values of [{ company_name: 'x'.repeat(1_000_000) }, { city: 'x'.repeat(501) }, { display_name: 'a\tb' }])
      expect(await patch(values)).toBe('23514');
    // Not a field of the profile form, so the account cannot write it at all.
    expect(await patch({ avatar_url: 'x'.repeat(2049) })).toBe('42501');
  });
});
