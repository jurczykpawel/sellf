/** A visitor's submission through the real challenge and submit routes. Import after ./helpers. */
import { SITE, visitor } from './helpers';
import { solveChallenge } from 'altcha-lib/v1';
import { NextRequest } from 'next/server';
import { leadChallenge, leadSubmit } from '@/lib/leads/server';

export const form = { item: null as unknown as { id: string; slug: string } };

export const headers = () => ({ origin: SITE, 'x-forwarded-for': visitor.ip });
const challenge = () => leadChallenge(new NextRequest(`${SITE}/api/leads/challenge?product=${form.item.slug}`, { headers: headers() }));

export async function submit(email: string, extra: Record<string, unknown> = {}, options: { locale?: 'pl' | 'en'; broken?: boolean } = {}) {
  const c = await (await challenge()).json();
  const s = await solveChallenge(c.altcha.challenge, c.altcha.salt, c.altcha.algorithm, c.altcha.maxnumber).promise;
  const altcha = Buffer.from(JSON.stringify({ ...c.altcha, number: options.broken ? s!.number + 1 : s!.number })).toString('base64');
  const response = await leadSubmit(new NextRequest(`${SITE}/api/leads/submit?locale=${options.locale ?? 'en'}`, {
    method: 'POST', headers: { ...headers(), 'content-type': 'application/json' },
    body: JSON.stringify({ email, src: 'https://seller.example.com/page', product: form.item.slug, nonce: c.nonce, altcha, ...extra }),
  }));
  return response.status;
}
