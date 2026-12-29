/** Film and pictures of the post: the seller sets a revenue goal for one course, a buyer pays, the bar grows. */
import { readFileSync } from 'node:fs';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

/** The goal card of the dashboard and its buttons. */
function controls(page, m) {
  const panel = page.getByRole('heading', { name: new RegExp(m('admin.dashboard.revenueGoal'), 'i') }).locator('../../..');
  const button = (key) => panel.getByRole('button', { name: m(key), exact: true });
  return { panel, set: button('admin.dashboard.setGoal'), save: button('common.save') };
}

let dashboard;

export default {
  data: {
    pl: { shop: 'Pracownia Ewy', slug: 'kurs-ceramiki', name: 'Kurs ceramiki', currency: 'PLN', price: 199, goal: '6000', buyer: ['magda@example.com', 'Magda Kowalska'], bar: /199\s*zł/, later: /2\s?388\s*zł/ },
    en: { shop: 'Emma’s Studio', slug: 'pottery-course', name: 'Pottery course', currency: 'USD', price: 49, goal: '1500', buyer: ['megan@example.com', 'Megan Brown'], bar: '$49', later: '$588' },
  },

  async seed(db, { shop, slug, name, currency, price }) {
    const config = { default_currency: currency, shop_name: shop };
    const named = await db.from('shop_config').update(config).not('id', 'is', null).select('id').throwOnError();
    if (!named.data.length) await db.from('shop_config').insert(config).throwOnError();
    // Confirmed the way the panel does it, so the dashboard opens without the notice about mail templates.
    const { data: owner, error } = await db.rpc('find_user_id_by_email', { p_email: 'marta@example.com' });
    if (error || !owner) throw error ?? new Error('Missing shop owner');
    const templates = readFileSync(new URL('../../admin-panel/src/lib/auth/auth-email-templates.ts', import.meta.url), 'utf8');
    await db.rpc('confirm_auth_email_templates', { p_version: templates.match(/AUTH_EMAIL_TEMPLATES_VERSION = '([^']+)'/)[1], p_performed_by: owner }).throwOnError();
    await db.from('products').insert({
      name, slug, price, currency, description: shop, is_active: true, ...(currency === 'PLN' && { vat_rate: 23 }),
      content_delivery_type: 'content', content_config: { content_items: [{ id: 'lesson', type: 'markdown_text', title: name, config: { markdown: name }, order: 0, is_active: true }] },
    }).throwOnError();
  },

  steps: [
    {
      say: {
        pl: 'Czy premiera dobije do sześciu tysięcy złotych? Ewa sprzedaje kurs ceramiki za sto dziewięćdziesiąt dziewięć złotych. Na pulpicie wybiera swój kurs zamiast Wszystkie produkty.',
        en: 'Will the launch reach fifteen hundred dollars? Emma sells a pottery course for forty nine dollars. On the dashboard she picks her course instead of All Products.',
      },
      async run(r, { locale, data }) {
        const filter = r.page.locator('div.w-\\[250px\\] input');
        await r.go(`/${locale}/dashboard`, filter);
        await r.click(filter, { wide: true });
        const option = r.page.locator('li').filter({ hasText: data.name });
        await r.click(option, { wide: true, act: async () => { await option.click(); await r.page.waitForURL(/productId=/, { timeout: 90_000 }); } });
        dashboard = r.page.url();
      },
    },
    {
      say: {
        pl: 'W karcie Cel Sprzedaży Ewa klika Ustaw Cel, wpisuje sześć tysięcy i klika Zapisz. Pasek liczy sprzedaż od tej chwili.',
        en: 'In the Revenue Goal card Emma clicks Set Goal, types fifteen hundred and clicks Save. The bar counts sales from this moment.',
      },
      shot: { name: 'cel', alt: { pl: 'Cel Sprzedaży 6000 zł dla kursu ceramiki, na start 0%', en: 'Revenue Goal of $1,500 for the pottery course, starting at 0%' } },
      async run(r, { data, m }) {
        const { panel, set, save } = controls(r.page, m);
        await r.click(set);
        await panel.getByText(data.currency, { exact: true }).waitFor();
        await r.type(panel.getByRole('textbox'), data.goal);
        await r.click(save, { wide: true, act: async () => { await save.click(); await set.waitFor({ timeout: 30_000 }); } });
        await r.look(panel);
        await r.shot(this.shot.name, [panel], 8, 440);
      },
    },
    {
      say: {
        pl: 'Magda kupuje kurs Ewy i płaci kartą.',
        en: 'Megan buys Emma’s course and pays by card.',
      },
      async run(r, { locale, data, m }) {
        const [email, fullName] = data.buyer;
        await r.page.context().clearCookies({ name: /^sb-/ });
        const field = r.page.getByPlaceholder('you@example.com').first();
        await r.go(`/${locale}/p/${data.slug}`, field);
        await waitForHydration(field);
        await r.type(field, email);
        await r.page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(fullName);
        const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
        const number = card.locator('input[name="number"]');
        await number.waitFor({ timeout: 120_000 });
        await r.type(number, '4242424242424242');
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const pay = r.page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) });
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(pay, { wide: true, act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); } });
      },
    },
    {
      say: {
        pl: 'Ewa wraca na pulpit. Pasek pokazuje sto dziewięćdziesiąt dziewięć złotych, czyli trzy procent celu.',
        en: 'Emma goes back to the dashboard. The bar shows forty nine dollars, three percent of the goal.',
      },
      async run(r, { data, m, signIn }) {
        // A test card gives a test session, which the goal skips; the film shows an ordinary order.
        const order = await r.db.from('payment_transactions').select('id, session_id').eq('customer_email', data.buyer[0]).eq('status', 'completed').single().throwOnError();
        await r.db.from('payment_transactions').update({ session_id: order.data.session_id.replace('cs_test_', 'cs_live_') }).eq('id', order.data.id).throwOnError();
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const { panel } = controls(r.page, m);
        await r.go(dashboard, panel.getByText(data.bar).first());
        await r.look(panel);
      },
    },
    {
      say: {
        pl: 'Trzeciego dnia Ewa ma dwanaście sprzedaży, czyli czterdzieści procent. Czas wysłać przypomnienie do listy.',
        en: 'On day three Emma has twelve sales, thirty nine percent. Time to send a reminder to her list.',
      },
      shot: { name: 'pasek', alt: { pl: 'Pasek celu po dwunastu sprzedażach: 2388 zł z 6000 zł, 40%', en: 'Goal bar after twelve sales: $588 of $1,500, 39%' } },
      async run(r, { data, m }) {
        const { data: product } = await r.db.from('products').select('id').eq('slug', data.slug).single().throwOnError();
        await r.db.from('payment_transactions').insert(Array.from({ length: 11 }, (_, i) => ({
          product_id: product.id, customer_email: `buyer${i}@example.com`, amount: data.price * 100,
          currency: data.currency, status: 'completed', session_id: `cs_live_goal_${data.currency}_${i}`,
        }))).throwOnError();
        const { panel } = controls(r.page, m);
        await r.go(dashboard, panel.getByText(data.later).first());
        await r.look(panel);
        await r.shot(this.shot.name, [panel], 8, 440);
      },
    },
  ],
};
