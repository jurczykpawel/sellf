import { asLiveOrders } from './skad-przychodza-kupujacy.mjs';
/** Film and pictures of the post: letting buyers choose the price, one buyer choosing, the amounts in Payments. */
import { resolve } from 'node:path';
import sharp from 'sharp';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

const slug = 'recipes';

export default {
  data: {
    pl: { currency: 'PLN', price: 40, min: 10, presets: [20, 40, 60], chosen: 60, name: 'Zbiór przepisów w PDF', earlier: [20, 20, 40, 40, 20, 40, 60, 20, 40, 40, 20, 40, 60] },
    en: { currency: 'USD', price: 20, min: 5, presets: [10, 20, 30], chosen: 30, name: 'A recipe collection', earlier: [10, 10, 20, 20, 10, 20, 30, 10, 20, 20, 10, 20, 30] },
  },

  async seed(db, { currency, price, name, earlier }) {
    const { data: product, error } = await db.from('products').insert({ name, slug, price, currency, description: name, is_active: true, vat_rate: 23 }).select('id').single();
    if (error) throw error;
    const { data: users } = await db.auth.admin.listUsers();
    const saved = await db.auth.admin.updateUserById(users.users[0].id, { user_metadata: { preferences: { displayCurrency: currency, currencyViewMode: 'grouped' } } });
    if (saved.error) throw saved.error;
    const day = 24 * 3600 * 1000;
    const added = await db.from('payment_transactions').insert(earlier.map((amount, i) => ({
      product_id: product.id, customer_email: `${currency === 'PLN' ? 'klient' : 'buyer'}${i + 1}@example.com`, amount: amount * 100, currency, status: 'completed', session_id: `cs_test_film${i}`,
      created_at: new Date(Date.now() - (i + 1) * day / 2).toISOString(),
    })));
    if (added.error) throw added.error;
  },

  steps: [
    {
      say: {
        pl: 'Nie wiesz, ile ma kosztować Twój zbiór przepisów? Niech klienci sami to pokażą. W produkcie zaznaczasz: Pozwól klientowi wybrać cenę.',
        en: 'Not sure what your recipe collection should cost? Let your buyers show you. In the product, tick Allow customer to choose price.',
      },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        // The editor fills the form a moment after it opens and would overwrite what is typed.
        await r.page.waitForFunction((label) => [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === label && !b.disabled), m('admin.products.form.updateProduct'));
        await r.click(r.page.locator('#allow_custom_price'), { wide: true });
        // The fixed note under the field quotes the dollar minimum in every currency.
        await r.page.locator('#custom_price_min').evaluate((el) => el.parentElement.querySelectorAll('span.text-sf-muted').forEach((s) => (s.style.display = 'none')));
      },
    },
    {
      say: {
        pl: 'Ustawiasz najniższą kwotę, dziesięć złotych, i trzy propozycje: dwadzieścia, czterdzieści i sześćdziesiąt. Zapisujesz.',
        en: 'Set a lowest amount of five dollars and three suggestions: ten, twenty and thirty. Then save.',
      },
      shot: { name: 'krok-1-ustawienie', alt: { pl: 'Zaznaczone „Pozwól klientowi wybrać cenę”, cena minimalna 10 i propozycje 20, 40, 60', en: 'Allow customer to choose price ticked, a minimum of 5 and suggestions 10, 20, 30' } },
      async run(r, { data, m }) {
        const min = r.page.locator('#custom_price_min');
        await r.type(min, String(data.min));
        for (const [i, amount] of data.presets.entries()) await r.type(r.page.locator(`[data-preset-index="${i}"]`), String(amount));
        const block = r.page.locator('#allow_custom_price').locator('xpath=ancestor::div[contains(@class,"mt-4")][1]');
        await r.look(block);
        await r.shot(this.shot.name, [block], 12, 390);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await r.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Klientka widzi trzy przyciski i pole na własną kwotę. Wybiera sześćdziesiąt złotych i płaci kartą, bez zakładania konta.',
        en: 'The buyer sees three buttons and a field for their own amount. They pick thirty dollars and pay by card, with no account needed.',
      },
      shot: { name: 'krok-2-kwota', alt: { pl: 'Blok Wybierz kwotę z trzema propozycjami i polem na własną', en: 'The Choose Your Amount block with three suggestions and an own-amount field' } },
      async run(r, { locale, data, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const email = r.page.getByPlaceholder('you@example.com').first();
        const block = r.page.getByRole('heading', { name: m('checkout.customPrice.title') }).locator('..');
        await r.go(`/${locale}/p/${slug}`, block);
        await waitForHydration(email);
        await r.shot(this.shot.name, [block], 12, 460);
        const preset = block.getByRole('button').filter({ hasText: String(data.chosen) });
        await r.click(preset, { wide: true });
        await r.type(email, 'anna@example.com');
        await r.page.getByPlaceholder(/Kowalski|Doe|Smith/).fill('Anna Nowak');
        const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const pay = r.page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) });
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(pay, { act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); }, wide: true });
        await r.look(sent.locator('..'));
        await signIn();
      },
    },
    {
      say: {
        pl: 'W Płatnościach widzisz, ile kto wpłacił. Po kilkunastu zakupach wiesz, która kwota trafia najczęściej.',
        en: 'In Payments you see what each person paid. After a dozen sales you know which amount comes up most, and you can settle on a price.',
      },
      shot: { name: 'krok-3-platnosci', alt: { pl: 'Lista płatności z różnymi kwotami od kupujących', en: 'The payments list with different amounts from buyers' } },
      async run(r, { locale }) {
        // The visit in step 3 left an unpaid attempt.
        const { error } = await r.db.from('payment_transactions').delete().eq('customer_email', 'pending@sellf.app');
        if (error) throw error;
        await asLiveOrders(r.db);
        const customer = r.page.locator('tbody').getByText('anna@example.com').first();
        await r.go(`/${locale}/dashboard/payments`, customer);
        await r.look(customer.locator('xpath=ancestor::tr[1]'));
        await r.look(r.page.locator('tbody'));
        // Only the buyer and the amount, so the picture reads on a phone; a tab of its own keeps the narrow table out of the film.
        const tab = await r.page.context().newPage();
        await tab.goto(`/${locale}/dashboard/payments`, { timeout: 180_000 });
        const rows = tab.locator('tbody');
        await rows.getByText('anna@example.com').first().waitFor({ timeout: 120_000 });
        await tab.addStyleTag({ content: 'nextjs-portal,[data-sonner-toaster]{display:none!important}table{width:360px!important;min-width:0!important}td:nth-child(1),td:nth-child(n+4),th{display:none!important}td{padding:10px 8px!important;white-space:normal!important}tbody tr:nth-child(n+6){display:none!important}' });
        const png = await rows.screenshot({ animations: 'disabled' });
        await sharp(png).webp({ quality: 86 }).toFile(resolve(import.meta.dirname, `../public/assets/blog/zaplac-ile-chcesz/${locale}/${this.shot.name}.webp`));
        await tab.close();
      },
    },
  ],
};
