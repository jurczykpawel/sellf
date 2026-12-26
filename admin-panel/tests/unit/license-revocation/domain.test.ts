/** A license is bound to a domain one owner holds, never to an ending many owners share. */
import { describe, expect, it, vi } from 'vitest';
import { domainMatches } from '@/lib/license-keys/format';
import { issueRequestedLicense } from '@/lib/license-keys/request';
import { validateFreeGrantFields } from '@/lib/services/free-grant-context';
import { createPredefinedCustomField } from '@/lib/validations/custom-checkout-fields';

const FIELD = '_sellf_license_domain';
const product = { id: '10000000-0000-4000-8000-000000000001', slug: 'licensed', name: 'Licensed', license_duration_days: null, is_active: true,
  custom_checkout_fields: [createPredefinedCustomField('license_domain')] };
const chain = { select: () => chain, eq: () => chain, single: async () => ({ data: product, error: null }) };
const db = { from: () => chain } as never;
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db, createPlatformClient: () => db }));

const shared = ['com.pl', 'co.uk', 'vercel.app', 'www.com.pl', 'https://github.io'];
const own = [['mojafirma.com.pl', 'mojafirma.com.pl'], ['mojsklep.vercel.app', 'mojsklep.vercel.app'], ['sklep.firma.intranet', 'sklep.firma.intranet'], ['example.com', 'example.com']];

describe('free claim', () => {
  it.each(shared)('refuses %s at the domain field', async (domain) => {
    await expect(validateFreeGrantFields(db, product.slug, { [FIELD]: domain }))
      .resolves.toMatchObject({ ok: false, fieldErrors: { [FIELD]: 'shared_domain' } });
  });
  it.each(own)('accepts %s', async (domain, stored) => {
    await expect(validateFreeGrantFields(db, product.slug, { [FIELD]: domain })).resolves.toMatchObject({ ok: true, values: { [FIELD]: stored } });
  });
});

describe('license issued from the panel or API', () => {
  it.each(shared)('refuses %s at the domain field', async (domain) => {
    const result = await issueRequestedLicense({ productId: product.id, email: 'buyer@example.com', domain }, { actorUserId: 'admin', source: 'api', origin: 'https://shop.example' });
    expect(result).toMatchObject({ ok: false, status: 400, fieldErrors: { [FIELD]: 'shared_domain' } });
  });
});

describe('a license already issued for a shared ending', () => {
  it('covers that address and no subdomain', () => {
    expect(domainMatches('com.pl', 'com.pl')).toBe(true);
    expect(domainMatches('com.pl', 'mojafirma.com.pl')).toBe(false);
    expect(domainMatches('vercel.app', 'mojsklep.vercel.app')).toBe(false);
  });
  it('leaves an own domain covering its subdomains', () => {
    expect(domainMatches('mojafirma.com.pl', 'app.mojafirma.com.pl')).toBe(true);
    expect(domainMatches('mojsklep.vercel.app', 'api.mojsklep.vercel.app')).toBe(true);
    expect(domainMatches('firma.intranet', 'sklep.firma.intranet')).toBe(true);
  });
});
