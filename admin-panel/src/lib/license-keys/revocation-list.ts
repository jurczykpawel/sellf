/** Reads one bucket of an issuer's revocation list. Throws when the answer is missing or unreadable. @see app/api/licenses/revoked */
import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';

const bucket = z.strictObject({ order_hashes: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(1800) });

export async function isOrderListed(listUrl: string, order: string): Promise<boolean> {
  const hash = createHash('sha256').update(order).digest('hex');
  const target = new URL(listUrl);
  target.searchParams.set('prefix', hash.slice(0, 4));
  const response = await fetch(target, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000) });
  if (!response.ok || !response.body) throw new Error('Unavailable');
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      length += value.byteLength;
      if (length > 131072) { await reader.cancel(); throw new Error('Unavailable'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return bucket.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))).order_hashes.includes(hash);
}
