import { pion } from '../scripts/tutorial/pion.mjs';
/** Film and pictures of the post: a buyer changes the quantity and adds an add-on after typing the details, which stay; the seller sees the order. */
import { seedShop, prepareGuest } from './alternatywa-dla-payhip.mjs';

export default {
  data: {
    pl: { shop: 'Sklep Piotra', slug: 'wzor-umowy', bumpSlug: 'checklista-umowy', name: 'Wzór umowy o dzieło', bump: 'Checklista', note: 'Sklep Piotra. Wzór umowy o dzieło dla zespołu.', currency: 'PLN', price: 120, extra: 40, file: true, email: 'magda@example.com', first: 'Magda', last: 'Kowal', company: ['Firma Przykładowa', 'Rynek 1', '00-001', 'Przykładowo'] },
    en: { shop: 'Peter’s Shop', slug: 'contract-template', bumpSlug: 'contract-checklist', name: 'Contract template', bump: 'Checklist', note: 'Peter’s Shop. A contract template for your team.', currency: 'USD', price: 30, extra: 10, file: true, email: 'megan@example.com', first: 'Megan', last: 'Cole', company: ['Sample Company', '1 Market Street', '00-001', 'Sampleton'] },
  },

  async seed(db, data) {
    await seedShop(db, data);
    const profile = { v: 1, modules: [{ id: 'buyer', types: ['organization'] }, { id: 'quantity', min: 1, max: 10, mode: 'checkout' }] };
    const main = await db.from('products').update({ checkout_profile: profile }).eq('slug', data.slug).select('id').single();
    if (main.error) throw main.error;
    const extra = await db.from('products').insert({ name: data.bump, slug: data.bumpSlug, price: data.extra, currency: data.currency, description: data.bump, is_active: true, is_listed: false, ...(data.currency === 'PLN' && { vat_rate: 23 }) }).select('id').single();
    if (extra.error) throw extra.error;
    const bump = await db.from('order_bumps').insert({ main_product_id: main.data.id, bump_product_id: extra.data.id, bump_title: data.bump });
    if (bump.error) throw bump.error;
  },

  steps: [
    {
      say: {
        pl: 'Piotr sprzedaje wzór umowy za sto dwadzieścia złotych od osoby. Klientka, Magda, otwiera koszyk, wpisuje dane firmy do faktury i swój e-mail.',
        en: 'Peter sells a contract template for thirty dollars per person. A buyer, Megan, opens checkout, types her company details for the invoice and then her email.',
      },
      async run(r, { locale, data }) {
        const page = r.page;
        await prepareGuest(page, data);
        await page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        });
        await page.route('**/api/gus/fetch-company-data', (route) => route.fulfill({ status: 404, json: { success: false, code: 'NOT_FOUND' } }));
        const quantity = page.locator('#checkoutQuantity');
        await r.go(`/${locale}/checkout/${data.slug}`, quantity);
        await page.locator('[id="buyer.first_name"]').fill(data.first);
        await page.locator('[id="buyer.last_name"]').fill(data.last);
        await page.locator('#nip').fill('5260250274');
        for (const [i, id] of ['companyName', 'address', 'postalCode', 'city'].entries()) await page.locator(`#${id}`).fill(data.company[i]);
        await r.look(page.locator('#companyName'));
        const email = page.getByLabel('Email', { exact: true });
        await r.type(email, data.email);
      },
    },
    {
      say: {
        pl: 'Magda przypomina sobie, że umowę dostaną trzy osoby. Zmienia jedną sztukę na trzy. Suma rośnie do trzystu sześćdziesięciu złotych, a to, co wpisała, zostaje w polach.',
        en: 'Megan remembers that three people need the template. She changes one item to three. The total goes up to ninety dollars, and what she typed is still in the fields.',
      },
      async run(r, { data, m }) {
        const plus = r.page.getByRole('button', { name: m('checkout.profile.quantityIncrease'), exact: true });
        await r.click(plus, { wide: true });
        await r.click(plus, { wide: true });
        await framed(r, data, m, 3 * data.price);
      },
    },
    {
      say: {
        pl: 'Dorzuca dodatek, czyli checklistę. Razem czterysta złotych. E-mail i dane firmy nadal są na miejscu, więc niczego nie wpisuje drugi raz.',
        en: 'She adds the checklist as an extra. That makes a hundred dollars. Her email and company details are still there, so she types nothing twice.',
      },
      shot: { name: 'email-i-suma', alt: { pl: 'Kasa z dodatkiem: razem 400 zł, a pod spodem wpisany e-mail', en: 'Checkout with the add-on: $100 total and the typed email below' } },
      async run(r, { data, m }) {
        const add = r.page.getByRole('button', { name: new RegExp(data.bump) }).first();
        // Vertical cut: the total is below the add-on, so the screen moves to it while the narrator names it.
        const total = r.page.getByTestId('order-summary-total').last();
        const act = pion ? async () => {
          await add.click();
          await total.locator('xpath=..').getByText(new RegExp(`${3 * data.price + data.extra}[.,]00`)).first().waitFor();
          await total.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        } : undefined;
        await r.click(add, { wide: true, act });
        const [sum, email] = await framed(r, data, m, 3 * data.price + data.extra);
        await r.shot(this.shot.name, [sum, email], 24, 440);
      },
    },
    {
      say: {
        pl: 'Płaci kartą, a Piotr widzi w panelu zamówienie na czterysta złotych.',
        en: 'She pays by card, and Peter sees the order for a hundred dollars in his panel.',
      },
      shot: { name: 'zamowienie', alt: { pl: 'Zamówienie Magdy na 400 zł na liście płatności', en: 'Megan’s $100 order on the payments list' } },
      async run(r, { locale, data, m, signIn }) {
        const page = r.page;
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242');
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const terms = page.getByRole('checkbox', { name: /Zgadzam|I agree/ });
        if (await terms.count()) await terms.first().check();
        const pay = page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) });
        const sent = page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(pay, { act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); }, wide: true });
        // A purchase in test mode carries a Test badge and stays out of the totals.
        const paid = await r.db.from('payment_transactions').select('id,session_id').like('session_id', 'cs_test_%');
        if (paid.error) throw paid.error;
        for (const { id, session_id } of paid.data) {
          const renamed = await r.db.from('payment_transactions').update({ session_id: session_id.replace('cs_test_', 'cs_live_') }).eq('id', id);
          if (renamed.error) throw renamed.error;
        }
        // Opening the checkout leaves an unpaid attempt; the list shows the paid order only.
        const cleanup = await r.db.from('payment_transactions').delete().eq('customer_email', 'pending@sellf.app');
        if (cleanup.error) throw cleanup.error;
        await page.unrouteAll();
        await page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const row = page.getByRole('row').filter({ hasText: data.email }).first();
        await r.go(`/${locale}/dashboard/payments`, row);
        await r.look(row);
        await r.shot(this.shot.name, [row], 8, 800);
      },
    },
  ],
};

/** The total and the typed email in one frame. */
async function framed(r, data, m, sum) {
  const total = r.page.getByTestId('order-summary-total').last().locator('xpath=..');
  await total.getByText(new RegExp(`${sum}[.,]00`)).first().waitFor({ timeout: 60_000 });
  // The card fields are covered for a moment while the shop recalculates the payment.
  await r.page.getByText(m('checkout.loadingPaymentMethods')).first().waitFor({ state: 'hidden', timeout: 60_000 });
  const email = r.page.getByLabel('Email', { exact: true });
  if ((await email.inputValue()) !== data.email) throw new Error('the typed email did not stay');
  await r.look(email);
  return [total, email];
}
