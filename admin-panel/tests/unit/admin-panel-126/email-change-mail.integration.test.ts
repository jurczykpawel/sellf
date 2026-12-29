/**
 * The e-mail change message shows both addresses to both recipients.
 * REQUIRES: Supabase running locally (Mailpit).
 */
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, expect, it } from 'vitest';
import { createAdminClient } from '@/lib/supabase/admin';

const admin = createAdminClient();
const mailpit = process.env.MAILPIT_URL ?? 'http://127.0.0.1:54324';
const run = randomUUID().slice(0, 8);
const current = `current-${run}@example.com`, next = `next-${run}@example.com`, password = randomUUID();
let user = '';
afterAll(async () => { if (user) await admin.auth.admin.deleteUser(user); });

async function message(to: string): Promise<string> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const found = await (await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)).json();
    if (found.messages?.length) return (await (await fetch(`${mailpit}/api/v1/message/${found.messages[0].ID}`)).json()).HTML;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`no message for ${to}`);
}
const labelled = (html: string, label: string) => new RegExp(`${label}</p>\\s*<p[^>]*>([^<]*)</p>`).exec(html)?.[1];

it('labels the current and the new address correctly', async () => {
  const created = await admin.auth.admin.createUser({ email: current, password, email_confirm: true });
  user = created.data.user!.id;
  const buyer = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  expect((await buyer.auth.signInWithPassword({ email: current, password })).error).toBeNull();
  expect((await buyer.auth.updateUser({ email: next })).error).toBeNull();
  for (const to of [current, next]) {
    const html = await message(to);
    expect({ to, current: labelled(html, 'Obecny adres email / Current email address'), new: labelled(html, 'Nowy adres email / New email address') }).toEqual({ to, current, new: next });
  }
});
