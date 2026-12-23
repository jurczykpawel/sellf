/** One inbox, one limit. @see lib/security/email-canonical.ts */
import { network } from './helpers';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const deliver = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/magic-link/deliver', () => ({ deliverMagicLink: deliver }));
import { allowMailToAddress } from '@/lib/auth/magic-link/address-limit';
import { canonicalizeEmailForBucket } from '@/lib/security/email-canonical';

beforeEach(() => deliver.mockReset().mockResolvedValue({ ok: true }));
const id = () => randomUUID().slice(0, 12);

async function allowed(emails: string[], net?: string) {
  const out: boolean[] = [];
  for (const email of emails) out.push(await allowMailToAddress(email, net));
  return out;
}
const tagged = (name: string, domain: string, n = 6) => Array.from({ length: n }, (_, i) => `${name}+${i + 1}@${domain}`);

describe('mailbox keys', () => {
  it.each(['icloud.com', 'me.com', 'mac.com'])('stops the sixth +tag mail at %s', async domain => {
    expect(await allowed(tagged(`tag-${id()}`, domain), network())).toEqual([true, true, true, true, true, false]);
  });

  it.each([
    ['gmail.com', 'googlemail.com'], ['proton.me', 'protonmail.com'], ['proton.me', 'protonmail.ch'], ['proton.me', 'pm.me'],
    ['icloud.com', 'me.com'], ['icloud.com', 'mac.com'],
  ])('counts %s and %s as one inbox', (a, b) => {
    expect(canonicalizeEmailForBucket(`ala@${b}`)).toBe(canonicalizeEmailForBucket(`ala@${a}`));
  });

  it('gives each +tag of another domain its own network share, twenty a day together', async () => {
    const name = `sales-${id()}`;
    const net = network();
    expect((await allowed(Array(6).fill(`${name}+uk@firma.pl`), net)).filter(Boolean)).toHaveLength(5);
    expect((await allowed(Array(5).fill(`${name}+pl@firma.pl`), net)).filter(Boolean)).toHaveLength(5);
    expect((await allowed(tagged(name, 'firma.pl', 12))).filter(Boolean)).toHaveLength(10);
  });
});
