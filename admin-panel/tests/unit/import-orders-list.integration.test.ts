import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../helpers/database-container';

it.each(['free', 'manual'])('lists an imported order only once after a %s grant', grant => {
  const admin = randomUUID(), buyer = randomUUID(), batch = randomUUID();
  const email = `${buyer}@example.com`;
  const products = Array.from({ length: 4 }, () => randomUUID());
  const access = products.map((product, index) => ({
    product, granted_at: `2025-01-0${4 - index}T00:00:00Z`, expires_at: '2025-02-01T00:00:00Z',
  }));
  const items = [
    { kind: 'order', email, ref: '1', placed_at: access[0].granted_at, currency: 'PLN', total: 100,
      status: 'paid', lines: [{ product: products[0], unit_price: 100 }], access: [access[0]] },
    ...access.slice(1).map(item => ({ kind: 'access', email, ref: item.product, ...item })),
  ];
  const sql = `BEGIN;
    SET LOCAL request.jwt.claims='{"role":"service_role"}';
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
      ('${admin}','${admin}@example.com',now()), ('${buyer}','${email}',now());
    INSERT INTO public.admin_users(user_id) VALUES ('${admin}') ON CONFLICT DO NOTHING;
    INSERT INTO public.products(id,name,slug,price,currency,is_active) VALUES
      ${products.map(id => `('${id}','${id}','${id}',1,'PLN',true)`).join(',')};
    INSERT INTO public.import_batches(id,source_system,status,created_by)
      VALUES ('${batch}','n${batch.slice(0, 24)}','open','${admin}');
    SELECT public.import_history_items('${batch}', '${JSON.stringify(items)}'::jsonb, false);
    UPDATE public.products SET price=0 WHERE id IN ('${products[0]}','${products[1]}');
    ${products.slice(0, 2).map(id => grant === 'free'
      ? `SELECT public.grant_free_for_user('${buyer}','${id}');`
      : `SELECT public.mutate_access('update','${buyer}','${id}',
          (SELECT id FROM public.user_product_access WHERE user_id='${buyer}' AND product_id='${id}'),
          '{"access_expires_at":null}', '{"type":"user","id":"${admin}"}');`).join('\n')}
    SELECT 'changed:'||count(*) FROM public.user_product_access
      WHERE user_id='${buyer}' AND independent_access IS NOT NULL AND access_expires_at IS NULL;
    SELECT 'order:'||count(*) FROM public.payment_transactions WHERE import_batch_id='${batch}';
    SELECT 'extra:'||count(*) FROM public.search_order_accesses('${email}') WHERE product_id='${products[0]}';
    WITH rows AS (
      SELECT * FROM public.search_order_accesses('') WHERE user_id='${buyer}' AND grant_source='import'
    ), first_page AS (
      SELECT * FROM rows ORDER BY access_granted_at DESC,id DESC LIMIT 2
    ), second_page AS (
      SELECT * FROM public.search_order_accesses('${email}')
      WHERE user_id='${buyer}' AND grant_source='import' AND (access_granted_at,id) <
        (SELECT access_granted_at,id FROM first_page ORDER BY access_granted_at,id LIMIT 1)
      ORDER BY access_granted_at DESC,id DESC LIMIT 2
    )
    SELECT page||product_id FROM (
      SELECT 'first:' AS page, * FROM first_page UNION ALL SELECT 'next:', * FROM second_page
    ) pages ORDER BY page,access_granted_at DESC,id DESC;
    ROLLBACK;`;
  const out = execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, encoding: 'utf8' });
  expect(out).toContain('changed:2');
  expect(out).toContain('order:1');
  expect.soft(out).toContain('extra:0');
  expect(out.split('\n').filter(line => /^(first|next):/.test(line))).toEqual([
    `first:${products[1]}`, `first:${products[2]}`, `next:${products[3]}`,
  ]);
});
