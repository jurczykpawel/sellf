/** The database keeps the limit of 50 webhooks. */
import { call, cleanup, makeAdmin, makeKey, sql, tag } from './shop';
import { expect, it } from 'vitest';
import { POST } from '@/app/api/v1/webhooks/route';

it('adds one of five simultaneous requests when 49 webhooks exist', async () => {
  const key = (await makeKey((await makeAdmin()).adminId, ['webhooks:write'])).key;
  const run = tag();
  const missing = 49 - Number(sql('SELECT count(*) FROM public.webhook_endpoints'));
  expect(missing).toBeGreaterThan(0);
  cleanup(() => sql(`DELETE FROM public.webhook_endpoints WHERE url LIKE 'https://quota.example/${run}%';`));
  sql(`INSERT INTO public.webhook_endpoints(url,events,secret,is_active)
    SELECT 'https://quota.example/${run}-' || n, ARRAY['order.placed'], 'x', false FROM generate_series(1,${missing}) n;`);
  const answers = await Promise.all([1, 2, 3, 4, 5].map(n =>
    call(POST, key, { method: 'POST', body: { url: `https://quota.example/${run}-new-${n}`, events: ['order.placed'] } })));
  expect(answers.map(answer => answer.status).sort()).toEqual([201, 409, 409, 409, 409]);
  expect(answers.find(answer => answer.status === 409)!.body.error).toMatchObject({ code: 'CONFLICT',
    message: 'Webhook endpoint quota reached (50). Delete unused endpoints before creating a new one.' });
  expect(sql('SELECT count(*) FROM public.webhook_endpoints')).toBe('50');
});
