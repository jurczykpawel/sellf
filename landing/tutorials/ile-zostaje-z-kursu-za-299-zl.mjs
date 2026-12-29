/** Film and pictures of the post: the seller sets the price with VAT, a buyer pays on a phone, the seller opens the order. */
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';
import { preparePage, setupShop } from './faktura-ze-zwolnieniem-z-vat.mjs';
import { showPayment } from './skad-przychodza-kupujacy.mjs';

/** A purchase made in the film is a test one and carries a "Test" badge; make it look like any other order. */
export async function asLiveOrders(db) {
  const { data, error } = await db.from('payment_transactions').select('id, session_id').like('session_id', 'cs_test_%');
  if (error) throw error;
  for (const row of data) {
    const saved = await db.from('payment_transactions').update({ session_id: row.session_id.replace('cs_test_', 'cs_live_') }).eq('id', row.id);
    if (saved.error) throw saved.error;
  }
}

export default {
  data: {
    pl: { shop: 'Sklep Ewy', name: 'Zdjęcia telefonem', slug: 'zdjecia-telefonem', price: '299', rate: '23', currency: 'PLN', buyer: 'Magda Nowak', email: 'magda@example.com' },
    en: { shop: 'Laura’s Shop', name: 'Phone photography', slug: 'phone-photography', price: '99', rate: '0', currency: 'USD', buyer: 'Megan Smith', email: 'megan@example.com' },
  },
  seed: setupShop,
  steps: [
    {
      say: {
        pl: 'Ile zostaje z kursu za dwieście dziewięćdziesiąt dziewięć złotych? Ewa dodaje swój kurs o zdjęciach telefonem. Wpisuje cenę, zostawia zaznaczone Cena zawiera VAT i wpisuje dwadzieścia trzy procent.',
        en: 'How much do you keep from a ninety nine dollar course? Laura adds her phone photography course and types in the price. She adds no VAT, so the rate stays at zero.',
      },
      shot: { name: 'krok-1-cena', alt: { pl: 'Cena 299 zł z zaznaczonym „Cena zawiera VAT” i stawką 23%', en: 'A price of $99 with the VAT rate left at 0' } },
      async run(r, { locale, data, m }) {
        const page = r.page;
        await preparePage(page, data.shop);
        const add = page.getByRole('button', { name: m('admin.products.add') }).first();
        await r.go(`/${locale}/dashboard/products`, add);
        await page.addStyleTag({ content: '@media (min-width:700px){.sf-modal-overlay > div > div { zoom:.7; height:128vh !important; max-height:none !important }}' });
        await r.click(add, { wide: true });
        await r.type(page.locator('#name'), data.name);
        await r.type(page.locator('#slug'), data.slug);
        const price = page.locator('#price');
        await r.type(price, data.price);
        if (await page.locator('#currency').inputValue() !== data.currency) await r.select(page.locator('#currency'), data.currency);
        const included = page.locator('#price_includes_vat');
        await included.waitFor();
        if (!await included.isChecked()) await r.click(included);
        const rate = page.locator('#vat_rate');
        await r.type(rate, data.rate);
        await r.look(rate);
        const label = page.getByText(m('admin.products.form.price'), { exact: true }).first();
        await r.shot(this.shot.name, [label, price, page.locator('label[for="price_includes_vat"]'), rate], 6, 440);
        const dialog = page.getByRole('dialog');
        const publish = dialog.getByRole('button', { name: m('admin.products.form.publish.cta') });
        await r.click(publish, { act: async () => { await publish.click(); await dialog.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Magda otwiera kurs na telefonie. Pod sumą widzi Cena netto i VAT. Płaci kartą, bez zakładania konta.',
        en: 'Megan opens the course on her phone. She sees one clear price, ninety nine dollars. She pays by card, without creating an account.',
      },
      shot: { name: 'krok-2-kasa', alt: { pl: 'Kwota 299 zł w kasie z ceną netto i VAT 23%', en: 'A total of $99 at checkout' } },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const total = r.page.getByTestId('order-summary-total').first();
        await r.go(`/${locale}/checkout/${data.slug}`, total);
        const row = total.locator('..');
        await r.look(row);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [row], 8, 390);
        const email = r.page.getByPlaceholder('you@example.com').first();
        await waitForHydration(email);
        await r.type(email, data.email);
        await r.type(r.page.getByPlaceholder(/Kowalski|Doe|Smith/), data.buyer);
        const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const pay = r.page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) });
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(pay, { act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); }, wide: true });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Ewa otwiera Płatności i klika Szczegóły. Przy zamówieniu Magdy widzi dwieście dziewięćdziesiąt dziewięć złotych. Po odjęciu VAT i opłaty Stripe zostaje jej dwieście trzydzieści siedem złotych i sześćdziesiąt groszy, przed podatkiem dochodowym.',
        en: 'Laura opens Payments and clicks Details. Megan’s order shows ninety nine dollars. The card fee shows in Stripe. On a US card it is three dollars and seventeen cents, so she keeps ninety five dollars and eighty three cents before income tax.',
      },
      shot: { name: 'krok-3-zamowienie', alt: { pl: 'Szczegóły zamówienia Magdy z kwotą 299 zł', en: 'Details of Megan’s order with the amount of $99' } },
      async run(r, { locale, data, m, signIn }) {
        await asLiveOrders(r.db);
        await signIn();
        const row = await showPayment(r, locale, data.email);
        await r.click(row.getByRole('button', { name: m('admin.payments.transactions.details'), exact: true }), { wide: true });
        const dialog = r.page.getByRole('dialog');
        const amount = dialog.getByText(new RegExp(data.price)).last();
        await r.look(amount);
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        // The top of the dialog: who paid, how much and for what. The whole dialog would be a strip three screens long.
        await r.shot(this.shot.name, [dialog.getByRole('heading').first(), dialog.getByText(data.email).first(), dialog.getByText(data.name, { exact: true }).last()], 36, 440);
      },
    },
  ],
};
