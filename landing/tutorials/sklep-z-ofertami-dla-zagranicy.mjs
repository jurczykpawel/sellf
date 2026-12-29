/** Film and pictures of the post: the seller switches to Stripe Tax, a Berlin agency buys with its VAT number, the number shows on the order. */
import { resolve } from 'node:path';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

// Read before the panel starts: the preload runs inside the film's panel only.
process.env.NODE_OPTIONS = `--require ${resolve(import.meta.dirname, 'vies-test-number.cjs')}`;

const vat = 'DE123456789';

export default {
  data: {
    pl: { slug: 'umowy-pl', currency: 'PLN', price: 200, name: 'Szablony umów po angielsku', email: 'biuro@example.com', buyer: 'Jan Kowalski', company: 'Agencja Przykładowa GmbH' },
    en: { slug: 'contracts-en', currency: 'EUR', price: 50, name: 'Contract templates in English', email: 'office@example.com', buyer: 'John Smith', company: 'Sample Agency GmbH' },
  },

  async seed(db, { slug, currency, price, name }) {
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: name, is_active: true, price_includes_vat: false, vat_rate: 23 });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Kupuje od Ciebie firma z Niemiec i pytasz, co z VAT? Ola otwiera Ustawienia, potem Płatności. W części Podatki i Checkout wybiera Stripe Tax.',
        en: 'A German company buys from you, so what about VAT? Olivia opens Settings, then Payments. Under Tax & Checkout she picks Stripe Tax.',
      },
      shot: { name: 'krok-1-tryb', alt: { pl: 'Ustawienia sklepu z wybranym trybem Stripe Tax', en: 'Store settings with Stripe Tax mode selected' } },
      async run(r, { locale, data, m }) {
        await maskStripeAccount(r.page, data.name);
        const tab = r.page.getByRole('button', { name: m('settings.tabs.payments'), exact: true });
        await r.go(`/${locale}/dashboard/settings`, tab);
        await r.click(tab, { wide: true });
        const mode = r.page.getByRole('button', { name: m('settings.stripeTax.taxMode.stripeTax'), exact: true });
        await mode.scrollIntoViewIfNeeded();
        await r.click(mode, { wide: true, act: async () => { await mode.click(); await r.page.getByText(m('settings.stripeTax.saveSuccess')).waitFor(); } });
        await r.shot(this.shot.name, [r.page.getByText(m('settings.stripeTax.taxMode.label'), { exact: true }), mode, r.page.getByText(m('settings.stripeTax.taxMode.stripeTaxDescription'))], 14, 440);
      },
    },
    {
      say: {
        pl: 'Agencja z Berlina zaznacza Chcę fakturę na firmę i wpisuje numer w polu NIP lub numer VAT UE. Uzupełnia nazwę i adres, a potem płaci kartą. Sklep sprawdza numer i przekazuje go do Stripe.',
        en: 'An agency in Berlin ticks I want a company invoice and types its number in NIP or EU VAT number. It fills in the name and address, then pays by card. The store checks the number and hands it to Stripe.',
      },
      shot: { name: 'krok-2-kasa', alt: { pl: 'Kasa agencji z Berlina z numerem VAT i danymi firmy', en: 'Checkout of the Berlin agency with a VAT number and company details' } },
      async run(r, { locale, data, m }) {
        const page = r.page;
        await page.context().clearCookies({ name: /^sb-/ });
        const email = page.getByPlaceholder('you@example.com').first();
        await page.goto(`/${locale}/p/${data.slug}`, { timeout: 180_000 });
        await page.getByRole('button', { name: payButton(m) }).first().waitFor({ timeout: 120_000 });
        await r.arrive(page.getByRole('heading', { name: data.name }));
        await waitForHydration(email);
        await email.fill(data.email);
        await page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(data.buyer);
        const want = page.getByRole('checkbox', { name: m('checkout.invoiceSection.wantInvoice') });
        await r.click(want, { act: () => want.check() });
        const number = page.getByLabel(m('checkout.invoiceSection.taxIdLabel'));
        await r.type(number, vat);
        await number.blur();
        for (const [key, value] of [['companyName', data.company], ['address', 'Musterstrasse 1'], ['postalCode', '10115'], ['city', 'Berlin']])
          await page.getByLabel(m(`checkout.invoiceSection.${key}`)).fill(value);
        await r.shot(this.shot.name, [page.getByTestId('invoice-section')], 12, 390);
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const pay = page.getByRole('button', { name: payButton(m) }).first();
        await r.click(pay, { wide: true, act: async () => { await pay.click(); await page.getByText(m('paymentStatus.magicLinkSent')).waitFor({ timeout: 120_000 }); } });
      },
    },
    {
      say: {
        pl: 'Ola w Płatnościach widzi nazwę agencji i numer VAT przy zamówieniu. Stripe liczy podatek, a deklarację Ola składa sama.',
        en: 'In Payments Olivia sees the agency name and the VAT number on the order. Stripe works out the tax, and she files the return.',
      },
      shot: { name: 'krok-3-zamowienie', alt: { pl: 'Szczegóły płatności z nazwą agencji i numerem VAT', en: 'Payment details with the agency name and VAT number' } },
      async run(r, { locale, data, m, signIn }) {
        const { data: orders, error } = await r.db.from('payment_transactions').select('id, session_id').eq('customer_email', data.email);
        if (error) throw error;
        // A test-mode order carries a "Test" badge; the film shows an ordinary sale.
        for (const order of orders) await r.db.from('payment_transactions').update({ session_id: order.session_id.replace('cs_test_', 'cs_live_') }).eq('id', order.id);
        await signIn();
        const row = r.page.getByRole('row').filter({ hasText: data.email });
        await r.go(`/${locale}/dashboard/payments`, row);
        await r.click(row.getByRole('button', { name: /szczegóły|details/i }), { wide: true });
        const details = r.page.getByRole('region', { name: m('admin.payments.orderDetails.title') });
        await r.look(details);
        await r.shot(this.shot.name, [details], 8, 440);
      },
    },
  ],
};

const payButton = (m) => new RegExp(`^${m('checkout.payButton').split(' ')[0]}`);

/** The panel names the Stripe account behind the test keys; the film shows the product instead. */
async function maskStripeAccount(page, name) {
  await page.addInitScript((shop) => {
    const clean = () => {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) if (/ sandbox$/i.test(node.data.trim())) node.data = shop;
    };
    new MutationObserver(() => document.body && clean()).observe(document, { subtree: true, childList: true, characterData: true });
  }, name);
}
