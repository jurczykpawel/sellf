/**
 * A course the buyer subscribes to and also holds through a bundle an administrator granted by hand: when the
 * subscription ends first, the Stripe handler keeps the course until the end of the bundle (W468a).
 * @see supabase/migrations/20261220120000_release_2026_12_4.sql (release_subscription_bundle_component)
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { revokeUserProductAccessForSubscription } from '@/app/api/webhooks/stripe/subscription-handlers';
import { getTestDatabaseContainer } from '../helpers/database-container';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
const db = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const created: { users: string[]; products: string[] } = { users: [], products: [] };

function sql(body: string): string {
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atq'], {
    input: body, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

/** A buyer subscribed to a course, then granted for 60 days a bundle that contains it. */
function subscribedAndGranted() {
  const key = randomUUID().slice(0, 8);
  const ids = { buyer: randomUUID(), admin: randomUUID(), bundle: randomUUID(), course: randomUUID(), sub: randomUUID() };
  created.users.push(ids.buyer, ids.admin);
  created.products.push(ids.bundle, ids.course);
  sql(`SET request.jwt.claims='{"role":"service_role"}';
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
      ('${ids.buyer}','w468a-buyer-${key}@example.com',now()),('${ids.admin}','w468a-admin-${key}@example.com',now());
    INSERT INTO public.admin_users(user_id) VALUES('${ids.admin}');
    INSERT INTO public.products(id,name,slug,price,currency,is_bundle) VALUES
      ('${ids.bundle}','Bundle','w468a-bundle-${key}',40,'PLN',true),('${ids.course}','Course','w468a-course-${key}',10,'PLN',false);
    INSERT INTO public.bundle_items(bundle_product_id,component_product_id,display_order) VALUES('${ids.bundle}','${ids.course}',0);
    INSERT INTO public.subscriptions(id,user_id,product_id,stripe_customer_id,stripe_subscription_id,status,current_period_end)
      VALUES('${ids.sub}','${ids.buyer}','${ids.course}','cus_w468a_${key}','sub_w468a_${key}','active',now()+interval '10 days');
    INSERT INTO public.user_product_access(user_id,product_id,subscription_id,grant_source)
      VALUES('${ids.buyer}','${ids.course}','${ids.sub}','subscription');
    SELECT count(*) FROM public.mutate_access('grant','${ids.buyer}','${ids.bundle}',NULL,
      jsonb_build_object('access_expires_at',now()+interval '60 days'),'{"type":"user","id":"${ids.admin}"}'::jsonb);`);
  return ids;
}

/** Days until the course access ends, or 'none' when the buyer lost it. */
const courseDaysLeft = (ids: { buyer: string; course: string }) => sql(`SELECT coalesce(round(extract(epoch FROM access_expires_at - now()) / 86400)::text, 'open')
  FROM public.user_product_access WHERE user_id='${ids.buyer}' AND product_id='${ids.course}' UNION ALL SELECT 'none' LIMIT 1`);

afterAll(() => {
  if (!created.users.length) return;
  sql(`DELETE FROM public.user_product_access WHERE user_id IN ('${created.users.join("','")}');
    DELETE FROM public.subscriptions WHERE user_id IN ('${created.users.join("','")}');
    DELETE FROM public.bundle_items WHERE bundle_product_id IN ('${created.products.join("','")}');
    DELETE FROM public.products WHERE id IN ('${created.products.join("','")}');
    DELETE FROM public.admin_users WHERE user_id IN ('${created.users.join("','")}');
    DELETE FROM auth.users WHERE id IN ('${created.users.join("','")}');`);
});

describe('subscription end of a course a bundle granted by hand also gives @W468a', () => {
  it('keeps the course until the bundle term after a cancellation with a shorter paid period', async () => {
    const ids = subscribedAndGranted();
    const paidUntil = new Date(Date.now() + 10 * 86_400_000).toISOString();
    sql(`UPDATE public.subscriptions SET status='canceled', paid_access_expires_at='${paidUntil}' WHERE id='${ids.sub}';`);
    await expect(revokeUserProductAccessForSubscription(db, ids.buyer, ids.course, ids.sub, paidUntil)).resolves.toEqual({ ok: true });
    expect(courseDaysLeft(ids)).toBe('60');
  });

  it('keeps the course until the bundle term when the subscription ends unpaid', async () => {
    const ids = subscribedAndGranted();
    sql(`UPDATE public.subscriptions SET status='unpaid' WHERE id='${ids.sub}';`);
    await expect(revokeUserProductAccessForSubscription(db, ids.buyer, ids.course, ids.sub)).resolves.toEqual({ ok: true });
    expect(courseDaysLeft(ids)).toBe('60');
  });
});
