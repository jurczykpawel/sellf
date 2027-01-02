import { pion } from '../scripts/tutorial/pion.mjs';
/** Film and pictures of the release post: a company paid for three seats, one person drops out and the seller refunds a third. */
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

// Always ahead of the day of recording.
const starts = `${new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10)}T17:00:00+01:00`;

export default {
  // Vertical cut: the seller clicks in the last column of Payments.
  columns: { payments: [2, 3, 4, 8] },
  data: {
    pl: { slug: 'warsztat-ceramiki', name: 'Warsztat ceramiki', currency: 'PLN', price: 150, refund: '150', buyer: 'kadry@example.com', person: 'Ewa Kowal', shop: 'Pracownia Oli' },
    en: { slug: 'pottery-workshop', name: 'Pottery workshop', currency: 'USD', price: 50, refund: '50', buyer: 'hr@example.com', person: 'Emma Cole', shop: 'Olivia’s Studio' },
  },

  async seed(db, { slug, name, currency, price, shop }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
    const product = await db.from('products').insert({
      name, slug, price, currency, description: `${shop}. ${name}.`, is_active: true, event_mode: true, ...(currency === 'PLN' && { vat_rate: 23 }),
      checkout_profile: { v: 1, modules: [{ id: 'quantity', min: 1, max: 5, mode: 'checkout' }] },
    }).select('id').single();
    if (product.error) throw product.error;
    const session = await db.from('product_sessions').insert({ product_id: product.data.id, starts_at: starts, title: name, capacity: 12 }).select('id').single();
    if (session.error) throw session.error;
    const tier = await db.from('product_price_tiers').insert({ session_id: session.data.id, price, sort: 0 });
    if (tier.error) throw tier.error;
  },

  steps: [
    {
      say: {
        pl: 'Jak oddać część pieniędzy? Firma zapłaciła czterysta pięćdziesiąt złotych za trzy miejsca na warsztacie ceramiki. Jedna osoba rezygnuje. Ola otwiera Płatności i przy tym zamówieniu klika Zwrot.',
        en: 'How do you give part of the money back? A company paid one hundred and fifty dollars for three seats at a pottery workshop. One person drops out. Olivia opens Payments and clicks Refund next to that order.',
      },
      async run(r, { locale, data, m, signIn }) {
        // The company buys off camera.
        await r.page.context().clearCookies({ name: /^sb-/ });
        await buyThree(r, locale, data, m);
        // A test payment would carry a Test badge and stay out of the totals.
        const own = await r.db.from('payment_transactions').select('id, session_id').eq('customer_email', data.buyer).single();
        if (own.error) throw own.error;
        const live = await r.db.from('payment_transactions').update({ session_id: own.data.session_id.replace('cs_test_', 'cs_live_') }).eq('id', own.data.id);
        if (live.error) throw live.error;
        const { error } = await r.db.from('payment_transactions').delete().eq('customer_email', 'pending@sellf.app');
        if (error) throw error;
        await signIn();
        const row = r.page.locator('tbody tr').filter({ hasText: data.buyer });
        await r.go(`/${locale}/dashboard/payments`, row);
        await r.click(row.getByRole('button', { name: m('admin.payments.transactions.refund'), exact: true }), { wide: true });
      },
    },
    {
      say: {
        pl: 'Wybiera powód Prośba klienta, wpisuje sto pięćdziesiąt złotych, czyli jedną trzecią, i potwierdza zwrot.',
        en: 'She picks Customer Request, types fifty dollars, which is one third, and confirms the refund.',
      },
      shot: { name: 'krok-1-zwrot', alt: { pl: 'Okno zwrotu z powodem Prośba klienta i wpisaną kwotą 150 zł', en: 'Refund window with Customer Request and $50 entered' } },
      async run(r, { data, m }) {
        const dialog = r.page.getByRole('dialog');
        await r.select(dialog.locator('#sf-refund-reason'), 'requested_by_customer');
        const amount = dialog.locator('#sf-refund-amount');
        await r.type(amount, data.refund);
        const confirm = dialog.getByRole('button', { name: new RegExp(`^${m('admin.payments.refund.partialRefundSentence').split(' ')[0]} `) });
        await r.shot(this.shot.name, [dialog.getByRole('heading').first(), amount, confirm], 16, 440);
        await r.click(confirm, { act: async () => { await confirm.click(); await dialog.waitFor({ state: 'detached', timeout: 90_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Pieniądze wracają na kartę firmy. Przy zamówieniu widać, że częściowo zwrócono sto pięćdziesiąt złotych, a w szczegółach, ile jeszcze zostało.',
        en: 'The money goes back to the company’s card. The order now says fifty dollars were partially refunded, and its details show how much is left.',
      },
      shot: { name: 'krok-2-zamowienie', alt: { pl: 'Szczegóły częściowo zwróconego zamówienia z kwotą zwrotu i kwotą, która została', en: 'Details of the partially refunded order with the refunded and remaining amounts' } },
      async run(r, { locale, data, m }) {
        const row = r.page.locator('tbody tr').filter({ hasText: data.buyer });
        await r.go(`/${locale}/dashboard/payments`, row);
        await r.look(row);
        await r.click(row.getByRole('button', { name: m('admin.payments.transactions.details'), exact: true }), { wide: true });
        const total = r.page.getByRole('dialog').getByText(m('admin.payments.transactions.refundedTotal'), { exact: true }).first();
        const sums = total.locator('xpath=ancestor::div[2]');
        await r.look(sums);
        await r.shot(this.shot.name, [sums], 16, 440);
      },
    },
    {
      say: {
        pl: 'Ola sprawdza jeszcze termin. Wszystkie trzy miejsca nadal są sprzedane, bo częściowy zwrot nie zwalnia miejsca. Dostęp też zostaje.',
        en: 'Olivia also checks the session. All three seats still count as sold, because a partial refund does not free a seat. Access stays too.',
      },
      shot: { name: 'krok-3-miejsca', alt: { pl: 'Termin warsztatu po zwrocie: trzy miejsca nadal sprzedane', en: 'The workshop session after the refund: three seats still sold' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        const clicks = [edit, ...['admin.products.form.sections.schedule.title', 'events.preview'].map((key) => r.page.getByRole('button', { name: m(key) }).first())];
        const sold = r.page.getByText(new RegExp(`${m('events.sold')}`)).last();
        if (pion) {
          // Vertical cut: the count is on screen while the narrator says it, so the way to it happens off camera.
          await r.page.goto(`/${locale}/dashboard/products`, { timeout: 180_000 });
          await waitForHydration(edit);
          for (const button of clicks) await button.click();
          await sold.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
          await r.arrive(sold);
        } else {
          await r.go(`/${locale}/dashboard/products`, edit);
          for (const button of clicks) await r.click(button, { wide: true });
        }
        await r.look(sold);
        await r.shot(this.shot.name, [r.page.getByText(m('events.preview'), { exact: true }).last(), sold], 16, 440);
      },
    },
  ],
};

async function buyThree(r, locale, data, m) {
  const page = r.page;
  await page.goto(`/${locale}/checkout/${data.slug}`, { timeout: 180_000 });
  const quantity = page.locator('#checkoutQuantity');
  await waitForHydration(quantity);
  await quantity.fill('3');
  await quantity.blur();
  const email = page.locator('[id="buyer.email"]');
  await email.fill(data.buyer);
  await email.press('Tab');
  const name = page.getByPlaceholder(/Kowalski|Doe|Smith/);
  if (await name.count()) await name.fill(data.person);
  const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
  await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
  await card.locator('input[name="expiry"]').fill('12/34');
  await card.locator('input[name="cvc"]').fill('123');
  const terms = page.getByRole('checkbox', { name: /Zgadzam|I agree/ });
  if (await terms.count()) await terms.first().check();
  await page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) }).click();
  await page.getByText(m('paymentStatus.magicLinkSent')).waitFor({ timeout: 120_000 });
}
