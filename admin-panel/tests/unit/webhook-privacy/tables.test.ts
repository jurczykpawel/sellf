/** Tables that hold secrets are read and written by the server only; the panel keeps working. */
import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, db, makeAdmin, session as request, sql } from './shop';

vi.mock('stripe', () => ({ default: class { webhookEndpoints = {
  list: async () => ({ data: [] }), del: async () => ({}), create: async () => ({ id: `we_${randomUUID().slice(0, 8)}`, secret: 'whsec_fixture' }) }; } }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'en', getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/actions/auth-email-templates', () => ({ isAuthEmailTemplatesNoticeNeeded: async () => false }));
vi.mock('@/components/dashboard/DashboardContent', () => ({ default: () => null }));
vi.mock('@/components/dashboard/AuthEmailTemplatesNotice', () => ({ default: () => null }));

const TABLES = ['webhook_endpoints', 'webhook_logs', 'webhook_endpoint_products', 'stripe_configurations'] as const;
let session: SupabaseClient;

beforeAll(async () => {
  const admin = await makeAdmin();
  const password = randomUUID();
  await (await db()).auth.admin.updateUserById(admin.userId, { password });
  session = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
  const login = await session.auth.signInWithPassword({ email: admin.email, password });
  if (login.error) throw login.error;
  // The panel code gets this real administrator session.
  request.client = session;
});

describe('secret tables and the administrator session', () => {
  it.each(TABLES)('%s: refuses reads and writes over REST', async table => {
    const column = table === 'webhook_endpoint_products' ? 'webhook_endpoint_id' : 'id';
    const none = '00000000-0000-4000-8000-000000000000';
    const attempts = [
      await session.from(table).select('*').limit(1),
      await session.from(table).insert({ [column]: none } as never),
      await session.from(table).update({ [column]: none } as never).eq(column, none),
      await session.from(table).delete().eq(column, none),
    ];
    expect(attempts.map(answer => answer.error?.code)).toEqual(['42501', '42501', '42501', '42501']);
  });

  it('still counts failed deliveries on the dashboard', async () => {
    const id = sql(`INSERT INTO public.webhook_logs(event_type,payload,status) VALUES('test.event','{}','failed') RETURNING id;`);
    cleanup(() => sql(`DELETE FROM public.webhook_logs WHERE id='${id}';`));
    const { default: DashboardPage } = await import('@/app/[locale]/dashboard/page');
    const page = await DashboardPage() as { props: { children: Array<{ props?: { failedWebhooksCount?: number } }> } };
    const failed = Number(sql(`SELECT count(*) FROM public.webhook_logs WHERE status='failed';`));
    expect(page.props.children.at(-1)!.props!.failedWebhooksCount).toBe(failed);
  });

  it('still registers the Stripe webhook from the settings page', async () => {
    const { getStripeMode } = await import('@/lib/stripe/server');
    const mode = getStripeMode();
    const before = sql(`SELECT count(*) FROM public.stripe_configurations WHERE mode='${mode}';`);
    cleanup(async () => { if (before === '0') sql(`DELETE FROM public.stripe_configurations WHERE mode='${mode}';`); });
    const { createStripeWebhookEndpoint } = await import('@/lib/actions/stripe-config');
    const result = await createStripeWebhookEndpoint();
    expect(result).toMatchObject({ success: true });
    expect(sql(`SELECT webhook_endpoint_id FROM public.stripe_configurations WHERE mode='${mode}' AND is_active;`)).toBe(result.data!.endpointId);
  });
});
