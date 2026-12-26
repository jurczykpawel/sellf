/** The waiting list stays a plain webhook; it says whether the address is the signed-in buyer's own. */
import { randomUUID } from 'node:crypto';
import { endpoint, makeProduct, session, tag } from './shop';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/captcha/verify', () => ({ verifyCaptchaToken: async () => ({ success: true }) }));
// The network limit of 5 requests per 5 minutes is not what this file measures.
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(), checkRateLimit: async () => true }));
import { POST } from '@/app/api/waitlist/signup/route';

async function signUp(body: Record<string, unknown>, ip: string): Promise<number> {
  session.headers = { origin: process.env.SITE_URL!, 'sec-fetch-site': 'same-origin', 'x-forwarded-for': ip };
  return (await POST(new Request(`${process.env.SITE_URL}/api/waitlist/signup`, {
  method: 'POST', body: JSON.stringify(body),
  headers: { 'content-type': 'application/json', ...session.headers } }))).status;
}
const network = () => `203.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

async function shop() {
  const product = await makeProduct({ enable_waitlist: true });
  const hook = await endpoint(['waitlist.signup']);
  const flags = () => hook.receiver.requests.map(request => JSON.parse(request.raw).data.customer)
    .map(({ email, emailConfirmed }) => [email, emailConfirmed]);
  return { productId: product.id, flags };
}

describe('waitlist.signup', () => {
  it('says emailConfirmed false for a guest, again on every signup', async () => {
    const { productId, flags } = await shop();
    const email = `guest-${tag()}@example.com`, ip = network();
    expect([await signUp({ email, productId }, ip), await signUp({ email, productId }, ip)]).toEqual([200, 200]);
    expect(flags()).toEqual([[email, false], [email, false]]);
  });

  it('says true only when the signed-in buyer saves the address of the account', async () => {
    const { productId, flags } = await shop();
    const own = `own-${tag()}@example.com`, other = `other-${tag()}@example.com`;
    session.sessionUser = { id: randomUUID(), email: own };
    try {
      for (const body of [{ productId }, { productId, email: own.toUpperCase() }, { productId, email: other }]) {
        expect(await signUp(body, network())).toBe(200);
      }
    } finally { session.sessionUser = null; }
    expect(flags()).toEqual([[own, true], [own.toUpperCase(), true], [other, false]]);
  });

  it('limits one address to 5 signups from a network and 20 a day', async () => {
    vi.stubEnv('RATE_LIMIT_TEST_MODE', 'true');
    vi.stubEnv('TRUSTED_PROXY', 'true');
    const { productId, flags } = await shop();
    const email = `many-${tag()}@example.com`, ip = network();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push(await signUp({ email, productId }, ip));
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    for (let i = 0; i < 16; i++) statuses.push(await signUp({ email, productId }, `198.51.100.${i + 1}`));
    expect(statuses.filter(status => status === 200)).toHaveLength(20);
    expect(flags()).toHaveLength(20);
    vi.unstubAllEnvs();
  });
});
