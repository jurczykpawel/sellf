/**
 * Replacing a working template key changes the shop, so it takes templates:activate.
 * REQUIRES: Supabase running locally.
 */
import { administrator, sql } from '../refund-state/shop';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { templateHttp } from '@/lib/storefront-templates/http';
import { verifyTemplateSession } from '@/lib/storefront-templates/mutations';
import { saveTemplateCredential } from '@/lib/storefront-templates/template-credentials';
import { syntheticTemplateKey } from '../storefront-templates/fixtures/template-license-policy';

const caller = vi.hoisted(() => ({ user: '', key: '', scopes: [] as string[] }));
vi.mock('@/components/storefront/sections/HeroProduct.module.css', () => ({ default: {} }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({}) }));
vi.mock('@/lib/auth-server', () => ({ requireAdminApi: async () => ({ user: { id: caller.user } }) }));
vi.mock('@/lib/api/middleware', async original => ({ ...await original<typeof import('@/lib/api/middleware')>(),
  authenticateApiKeyPrincipal: async () => ({ method: 'api_key', admin: { userId: caller.user }, apiKey: { id: caller.key }, scopes: caller.scopes }) }));

const TEMPLATE = 'storefront-c';
const token = () => syntheticTemplateKey(TEMPLATE, 0, `order-${randomUUID()}`);
const stored = () => sql(`SELECT coalesce((SELECT encrypted_key||' '||state FROM public.template_credentials WHERE template_id='${TEMPLATE}'),'none');`);
const markValid = () => sql(`UPDATE public.template_credentials SET state='valid', verified_at=now() WHERE template_id='${TEMPLATE}';`);
let original = '';

beforeAll(async () => {
  vi.stubEnv('APP_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
  caller.user = await administrator();
  original = sql(`SELECT coalesce((SELECT row_to_json(c) FROM public.template_credentials c WHERE template_id='${TEMPLATE}')::text,'');`);
});
afterEach(() => { sql(`DELETE FROM public.template_credentials WHERE template_id='${TEMPLATE}';`); });
afterAll(() => {
  if (original) sql(`INSERT INTO public.template_credentials SELECT * FROM json_populate_record(NULL::public.template_credentials,'${original}');`);
  sql(`DELETE FROM public.api_keys WHERE name LIKE 'p8a-template-%';`);
  vi.unstubAllEnvs();
});

function apiKey(...scopes: string[]) {
  caller.scopes = scopes;
  caller.key = randomUUID();
  sql(`INSERT INTO public.api_keys(id,name,key_prefix,key_hash,admin_user_id,scopes)
    SELECT '${caller.key}','p8a-template-${caller.key}','sf_test_${caller.key.slice(0, 4)}','${caller.key.replaceAll('-', '')}${caller.key.replaceAll('-', '')}',id,'${JSON.stringify(scopes)}'
    FROM public.admin_users WHERE user_id='${caller.user}';`);
}
const post = async () => templateHttp(new NextRequest('http://localhost/api/v1/templates/licenses', {
  method: 'POST', headers: { authorization: 'Bearer test' }, body: JSON.stringify({ templateId: TEMPLATE, token: token() }),
}), 'license_save');
const panel = async () => saveTemplateCredential(await verifyTemplateSession(), { templateId: TEMPLATE, token: token() });

describe('saving a template key', () => {
  it('lets the administrator paste a new key over a working one', async () => {
    await expect(panel()).resolves.toMatchObject({ success: true });
    markValid();
    const before = stored();
    await expect(panel()).resolves.toMatchObject({ success: true });
    expect(stored()).not.toBe(before);
  });

  it('takes templates:write while the template has no working key', async () => {
    apiKey('templates:write');
    expect((await post()).status).toBe(200);
    expect((await post()).status).toBe(200);
  });

  it('refuses templates:write over a working key, names the missing scope and changes nothing', async () => {
    apiKey('templates:write');
    await post();
    markValid();
    const before = stored();
    const response = await post();
    expect(response.status).toBe(403);
    expect((await response.json()).message).toContain('templates:activate');
    expect(stored()).toBe(before);
  });

  it('takes templates:write with templates:activate over a working key', async () => {
    apiKey('templates:write', 'templates:activate');
    await post();
    markValid();
    expect((await post()).status).toBe(200);
    expect(stored()).toContain(' unknown');
  });
});
