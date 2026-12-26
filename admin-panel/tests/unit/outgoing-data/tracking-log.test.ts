/**
 * The tracking log has bounds: refused requests add no row and rows older than 90 days are deleted.
 * The boot-time encryption of a stored Meta token keeps the token out of request addresses.
 */
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { resolveCapiToken, upgradeStoredLegacyCapiToken } from '@/lib/integrations/capi-token';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { db, order, outgoing, purchase, send } from './shop';

const rows = async () => (await db.from('tracking_logs').select('id', { count: 'exact', head: true })).count;

describe('refused requests', () => {
  it('adds no row for a request over the limit', async () => {
    const before = await rows();
    outgoing.allowed = false;
    for (let i = 0; i < 3; i++) expect((await send(purchase('cs_over_limit'))).status).toBe(429);
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(await rows()).toBe(before);
  });

  it('adds no row for a request from another site', async () => {
    const before = await rows();
    expect((await send(purchase('cs_foreign'), { origin: 'https://other.example' })).status).toBe(403);
    expect(await rows()).toBe(before);
  });
});

describe('retention', () => {
  it('deletes rows older than 90 days, once a day', async () => {
    const { id } = await order();
    const row = (age: number) => ({ event_name: 'Purchase', event_id: `age-${age}`, source: 'server', status: 'success', order_id: id,
      created_at: new Date(Date.now() - age * 86_400_000).toISOString() });
    expect((await db.from('tracking_logs').insert([row(91), row(89)])).error).toBeNull();
    expect((await db.rpc('purge_tracking_logs')).error).toBeNull();
    const left = await db.from('tracking_logs').select('event_id').eq('order_id', id);
    expect(left.data).toEqual([{ event_id: 'age-89' }]);
    const job = execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-qAt'],
      { input: "SELECT schedule, command FROM cron.job WHERE jobname = 'tracking-logs-retention';", encoding: 'utf8' }).trim();
    expect(job).toMatch(/^\d+ \d+ \* \* \*\|SELECT public\.purge_tracking_logs\(\)$/);
  });

  it('is not callable with a browser key', async () => {
    const anon = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!);
    expect((await anon.rpc('purge_tracking_logs')).error?.code).toBe('42501');
  });
});

describe('encrypting a stored plaintext token', () => {
  const urls: string[] = [];
  const watched = (beforeWrite?: () => Promise<unknown>) => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    global: { fetch: async (input, init) => {
      urls.push(decodeURIComponent(String(input)));
      if (init?.method === 'PATCH') await beforeWrite?.();
      return fetch(input, init);
    } },
  });
  const stored = async () => (await db.from('integrations_config').select('facebook_capi_token, facebook_capi_token_encrypted, facebook_capi_token_iv, facebook_capi_token_tag').eq('id', 1).single()).data!;

  it('puts no token in a request address', async () => {
    urls.length = 0;
    expect(await upgradeStoredLegacyCapiToken(watched())).toBe(true);
    expect(urls.join('\n')).not.toContain('test-token');
    expect(await stored()).toMatchObject({ facebook_capi_token: null });
    expect(await resolveCapiToken(await stored())).toBe('test-token');
  });

  it('keeps a token saved from the panel in the meantime', async () => {
    const { encryptCapiTokenColumns } = await import('@/lib/integrations/capi-token');
    const newer = await encryptCapiTokenColumns('newer-token');
    const client = watched(async () => { await db.from('integrations_config').update(newer).eq('id', 1); });
    expect(await upgradeStoredLegacyCapiToken(client)).toBe(false);
    expect(await resolveCapiToken(await stored())).toBe('newer-token');
  });
});
