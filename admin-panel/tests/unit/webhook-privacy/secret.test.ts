/** Converting readable signing secrets never puts a secret in a request address, and keeps a newer one. */
import { db, endpoint, sql, tag } from './shop';
import { expect, it, vi } from 'vitest';
import { decryptWebhookSecret, encryptStoredWebhookSecrets } from '@/lib/webhooks/signing-secret';

it('converts by id and update time, without the secret in the address', async () => {
  const first = `whsec_${tag()}${tag()}`;
  const { id } = await endpoint(['test.event'], { secret: first, is_active: false });
  const real = globalThis.fetch;
  const addresses: string[] = [];
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => { addresses.push(String(input)); return real(input, init); });
  try {
    const { createClient } = await import('@supabase/supabase-js');
    const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
    expect(await encryptStoredWebhookSecrets(client)).toBeGreaterThanOrEqual(1);
    expect(addresses.join(' ')).not.toContain(first);
    expect(await decryptWebhookSecret(sql(`SELECT secret FROM public.webhook_endpoints WHERE id='${id}';`))).toBe(first);
  } finally { spy.mockRestore(); }
});

it('leaves a secret changed between the read and the write', async () => {
  const { id } = await endpoint(['test.event'], { secret: `whsec_${tag()}`, is_active: false });
  const next = `whsec_next_${tag()}`;
  const client = await db();
  const from = client.from.bind(client);
  let read = false;
  const between = { from: ((table: 'webhook_endpoints') => {
    if (read) sql(`UPDATE public.webhook_endpoints SET secret='${next}', updated_at=clock_timestamp() WHERE id='${id}';`);
    read = true;
    return from(table);
  }) as typeof client.from };
  await encryptStoredWebhookSecrets(between);
  expect(sql(`SELECT secret FROM public.webhook_endpoints WHERE id='${id}';`)).toBe(next);
});
