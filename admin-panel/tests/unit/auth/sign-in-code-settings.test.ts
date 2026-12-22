import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { applyAuthSettings } from '../../../../scripts/setup-supabase';

/** New shops: a 10-digit sign-in code, links and codes valid for 30 minutes. */
const root = resolve(__dirname, '../../../..');
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');

afterEach(() => vi.unstubAllGlobals());

describe('sign-in code settings of a new shop', () => {
  it('local and CLI-pushed config', () => {
    const section = read('supabase/config.toml').split('[auth.email]')[1].split('\n[')[0];
    expect(section).toMatch(/^otp_length = 10$/m);
    expect(section).toMatch(/^otp_expiry = 1800$/m);
  });

  it('setup script writes them to the project through the Management API', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(applyAuthSettings('pat', 'ref123')).resolves.toBe(true);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.supabase.com/v1/projects/ref123/config/auth');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ mailer_otp_length: 10, mailer_otp_exp: 1800 });
  });

  it.each([
    ['refused', async () => new Response('{}', { status: 403 })],
    ['unreachable', async () => { throw new Error('offline'); }],
  ])('setup script reports a write that did not happen: %s', async (_name, answer) => {
    vi.stubGlobal('fetch', vi.fn(answer));
    await expect(applyAuthSettings('pat', 'ref123')).resolves.toBe(false);
  });

  it.each(['magic-link', 'recovery', 'email-change', 'invite', 'confirmation'])('%s mail names no other validity than 30 minutes', (name) => {
    expect(read(`supabase/templates/${name}.html`)).not.toMatch(/\b\d+ (hours?|godzin[yę]?)\b/);
  });
});
