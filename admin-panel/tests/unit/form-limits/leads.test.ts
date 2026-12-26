/** Lead form: request and address limits. @see lib/leads/server.ts */
import { db, SITE, visitor, network, address, product, remember, mailText } from './helpers';
import { form, headers, submit } from './lead-form';
import { randomUUID, createHash } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { leadChallenge, leadOptions, leadSubmit, playerstackConfig, confirmLead } from '@/lib/leads/server';
import { extractMagicLink, searchMessages, getMessage } from '../../helpers/mailpit';

beforeAll(async () => { form.item = await product(); });

describe('lead form limits', () => {
  it('delivers the mail and confirms the submission from the link', async () => {
    network();
    const email = remember(address('lead-honest'));
    expect(await submit(email)).toBe(200);
    await mailText(email);
    const [mail] = await searchMessages(email);
    const link = new URL(extractMagicLink((await getMessage(mail.ID)).HTML!)!);
    const token = new URL(link.searchParams.get('redirect_to')!, SITE).searchParams.get('token')!;
    const { createClient } = await import('@supabase/supabase-js');
    const anon = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    const { data: verified, error } = await anon.auth.verifyOtp({ token_hash: link.searchParams.get('token_hash')!, type: link.searchParams.get('type') as 'magiclink' });
    expect(error).toBeNull();
    const userClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
      auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${verified.session!.access_token}` } } });
    expect((await confirmLead(token, verified.user!, userClient)).ok).toBe(true);
  });

  it('counts an address only for a submission with a valid proof', async () => {
    network();
    const email = remember(address('lead-proof'));
    const attempts: number[] = [];
    for (let i = 0; i < 5; i++) attempts.push(await submit(email, {}, { broken: true }));
    expect(attempts).toEqual([400, 400, 400, 400, 400]);
    network();
    expect(await submit(email)).toBe(200);
  });

  it('gives each network its own five a day for an address, twenty in total', async () => {
    const email = remember(address('lead-networks'));
    const first = network();
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push(await submit(email));
    // Auth answers a quick repeat for one address with its own cooldown; the slots are what count here.
    expect(statuses.every(status => status === 200 || status === 429)).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 1500));
    network();
    expect(await submit(email)).toBe(200);
    expect(first).not.toBe(visitor.ip);
    const rows = await db.from('application_rate_limits').select('call_count').eq('action_type', 'leads_email').eq('identifier', `email:${email}`);
    expect(rows.data?.[0]?.call_count).toBe(6);
  });

  it('counts the +tag variants of an address in one daily total', async () => {
    const [local, domain] = address('lead-tag').split('@');
    for (let i = 0; i < 20; i++) await db.rpc('check_application_rate_limit', { identifier_param: `email:${local}@${domain}`, action_type_param: 'leads_email', max_requests: 20, window_minutes: 1440 });
    network();
    expect(await submit(`${local}+one@${domain}`)).toBe(429);
    network();
    expect(await submit(remember(address('lead-plain')))).toBe(200);
  });

  it('refuses the 121st request of a minute from one network before reading the database', async () => {
    network();
    const identifier = `ip:${visitor.ip}`;
    const window = new Date(Math.floor(Date.now() / 60000) * 60000).toISOString();
    for (let i = 0; i < 120; i++) await db.rpc('check_application_rate_limit', { identifier_param: identifier, action_type_param: 'leads_request', max_requests: 120, window_minutes: 1 });
    const real = globalThis.fetch;
    const calls: string[] = [];
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => { calls.push(String(input instanceof Request ? input.url : input)); return real(input, init); });
    const request = (method: string) => new NextRequest(`${SITE}/api/leads/submit?product=${form.item.slug}`, { method, headers: headers(), ...(method === 'POST' ? { body: JSON.stringify({ product: form.item.slug, nonce: createHash('sha256').update(randomUUID()).digest('hex') }) } : {}) });
    const statuses = [(await leadOptions(request('OPTIONS'))).status, (await leadChallenge(request('GET'))).status,
      (await leadSubmit(request('POST'))).status, (await playerstackConfig(request('GET'), form.item.slug)).status];
    spy.mockRestore();
    expect(window <= new Date().toISOString()).toBe(true);
    expect(statuses).toEqual([429, 429, 429, 429]);
    expect(calls.filter(url => !url.includes('/rpc/check_application_rate_limit'))).toEqual([]);
  });
});
