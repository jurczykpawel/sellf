/** Film and pictures of the post: a transfer order paid online from the order page, then the seller's Payments. */
import { createRequire } from 'node:module';
import { pion } from '../scripts/tutorial/pion.mjs';
import { nameShop } from './alternatywa-dla-kajabi.mjs';

// The Stripe SDK is a dependency of the admin panel, not of the landing.
const Stripe = createRequire(new URL('../../admin-panel/package.json', import.meta.url))('stripe');
const slug = 'friday-training';
let stripe;

export default {
  data: {
    pl: { locale: 'pl', email: 'kasia@example.com', name: 'Szkolenie z obsługi klienta', holder: 'Tomek Szkolenia', title: 'Zamówienie {order_number}', first: 'Kasia', last: 'Nowak' },
    en: { locale: 'en', email: 'kate@example.com', name: 'Customer service training', holder: 'Tom Training', title: 'Order {order_number}', first: 'Kate', last: 'Nowak' },
  },

  async seed(db, data) {
    // Vertical cut: Stripe's page shows the shop's name, and the seller here is not Ania.
    if (pion) await nameShop(db, (data.shop = data.holder));
    const bank = await db.from('bank_transfer_config').update({ bank_transfer_enabled: true, bank_account_holder: data.holder, bank_account_number: 'PL61109010140000071219812874', bank_transfer_title_template: data.title }).eq('id', true).select().single();
    if (bank.error) throw bank.error;
    const product = await db.from('products').insert({
      name: data.name, slug, price: 400, currency: 'PLN', description: data.name, is_active: true, vat_rate: 23,
      checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'], bank_transfer_for: ['person'] }] },
    }).select('id').single();
    if (product.error) throw product.error;
    const order = await db.rpc('bank_transfer_order', {
      p_order: { product_id: product.data.id, currency: 'PLN', customer_email: data.email, order_details: { v: 1, buyer: { type: 'person', first_name: data.first, last_name: data.last, terms_accepted: true } }, metadata: { locale: data.locale } },
      p_lines: [{ product_id: product.data.id, item_type: 'main_product', quantity: 1, unit_price: 400, total_price: 400, discounted_total: 400, currency: 'PLN' }],
    });
    if (order.error) throw order.error;
    data.orderId = order.data.transaction_id;
  },

  steps: [
    {
      say: {
        pl: 'Klientka w piątek wieczorem zamówiła szkolenie przelewem. Czy może jednak zapłacić od razu? Tak. Na stronie zamówienia, pod numerem konta, ma przycisk Zapłać online.',
        en: 'On Friday evening a buyer ordered training by bank transfer. Can they pay right away after all? Yes. On the order page, below the account number, there is a Pay online button.',
      },
      shot: { name: 'krok-1-zamowienie', alt: { pl: 'Strona zamówienia z danymi do przelewu i przyciskiem Zapłać online', en: 'Order page with transfer details and the Pay online button' } },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        r.page.setDefaultTimeout(120_000);
        // Stripe's page refuses the recorder's stylesheet under its content security policy.
        await (await r.page.context().newCDPSession(r.page)).send('Page.setBypassCSP', { enabled: true });
        const { signTransferToken } = await import('../../admin-panel/src/lib/orders/transfer-token.ts');
        data.url = `/${locale}/order/${data.orderId}/transfer?token=${signTransferToken(data.orderId)}`;
        const button = payNow(r, m);
        await r.go(data.url, r.page.getByRole('heading', { level: 1 }));
        const instructions = r.page.getByRole('region', { name: m('bankTransfer.instructions') });
        await r.look(instructions);
        await r.look(button);
        await r.shot(this.shot.name, [instructions, button.locator('xpath=..')], 8, 390);
      },
    },
    {
      say: {
        pl: 'Klika go i płaci kartą na stronie Stripe. Kwota jest ta sama co w zamówieniu, czterysta złotych, więc nie przepisuje numeru konta.',
        en: 'They click it and pay by card on Stripe’s page. The amount matches the order, four hundred złoty, and there is no account number to copy.',
      },
      async run(r, { data, m }) {
        stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
        await maskStripePage(r.page);
        await r.click(payNow(r, m), { act: async () => { await payNow(r, m).click(); await r.page.waitForURL(/checkout\.stripe\.com/, { timeout: 90_000 }); }, wide: true });
        await payOnStripe(r, data);
      },
    },
    {
      say: {
        pl: 'Potem wraca na to samo zamówienie i widzi, że jest opłacone. Przelewu już nie wysyła.',
        en: 'Then they return to the same order and see it is paid. There is no transfer to send.',
      },
      shot: { name: 'krok-2-oplacone', alt: { pl: 'Ta sama strona zamówienia ze stanem Opłacone', en: 'The same order page with the status Paid' } },
      async run(r, { data, m }) {
        const paid = r.page.getByText(m('bankTransfer.status_completed'), { exact: true }).first();
        await r.go(data.url, paid);
        await r.look(paid);
        await r.shot(this.shot.name, [r.page.getByRole('heading', { level: 1 }), paid], 16, 440);
      },
    },
    {
      say: {
        pl: 'Tomek widzi tę wpłatę w Płatnościach. Nie zagląda do banku i niczego nie oznacza ręcznie.',
        en: 'Tom sees that payment in Payments. He does not check the bank and marks nothing by hand.',
      },
      shot: { name: 'krok-3-platnosci', alt: { pl: 'Płatności sprzedawcy: opłacone zamówienie klientki', en: 'The seller’s Payments page with the paid order' } },
      async run(r, { locale, data, signIn }) {
        await signIn();
        const row = r.page.getByRole('row').filter({ hasText: data.email });
        await r.go(`/${locale}/dashboard/payments`, row);
        await r.look(row);
        // Buyer, amount and status only, so the table stays readable on a phone.
        const table = r.page.locator('table').filter({ hasText: data.email }).first();
        await table.evaluate((el) => {
          for (const line of el.querySelectorAll('tr')) [...line.children].forEach((cell, i) => (i < 1 || i > 3) && (cell.style.display = 'none'));
          el.style.cssText = 'width:100%;min-width:0';
          for (const cell of el.querySelectorAll('th,td')) cell.style.padding = '12px 8px';
        });
        await r.shot(this.shot.name, [table], 0, 480);
      },
    },
  ],
};

const payNow = (r, m) => r.page.getByRole('button', { name: new RegExp(`^${m('bankTransfer.quickPayButton').split(' {')[0]}`) });

/** Stripe's page carries the name of the test account and a test-mode notice; neither belongs in the film. */
async function maskStripePage(page) {
  const account = await stripe.accounts.retrieve();
  const names = [account.settings?.dashboard?.display_name, account.business_profile?.name].filter(Boolean);
  await page.addInitScript((secret) => {
    if (!location.hostname.endsWith('stripe.com')) return;
    const notice = /^(sandbox|test mode|tryb testowy|środowisko testowe)$/i;
    const hide = () => {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) {
        const text = node.textContent.trim();
        if (text && (notice.test(text) || secret.some((n) => text.includes(n)))) node.parentElement.style.visibility = 'hidden';
      }
      for (const img of document.querySelectorAll('header img, [data-testid*="business"] img')) img.style.visibility = 'hidden';
    };
    new MutationObserver(() => document.body && hide()).observe(document, { subtree: true, childList: true, characterData: true });
  }, names);
}

/** The two layouts of hosted Checkout, as in admin-panel/tests/stripe-live/quick-pay.spec.ts. */
async function payOnStripe(r, data) {
  const page = r.page;
  const classic = page.locator('input[name="cardNumber"]'), item = page.getByTestId('card-accordion-item');
  const frame = page.frameLocator('iframe[src*="elements-inner-habanero"]');
  await classic.or(item).or(frame.getByTestId('payment-accordion-wrapper')).first().waitFor({ timeout: 90_000 }).catch(() => {});
  const inPage = (await classic.isVisible()) || (await item.isVisible());
  const root = inPage ? page : frame;
  const number = inPage ? classic : frame.locator('input[name="number"]');
  if (!(await number.isVisible())) await (inPage ? item : frame.getByText(/^(Card|Karta)$/).first()).click();
  await r.arrive(number);
  await r.type(number, '4242424242424242');
  await root.locator(inPage ? 'input[name="cardExpiry"]' : 'input[name="expiry"]').fill('1234');
  await root.locator(inPage ? 'input[name="cardCvc"]' : 'input[name="cvc"]').fill('123');
  const name = root.locator(inPage ? 'input[name="billingName"]' : 'input[name="name"]');
  if (await name.isVisible()) await name.fill(`${data.first} ${data.last}`);
  // Saving to Link would ask for a phone number.
  const link = root.getByRole('checkbox', { name: /save|zapisz/i });
  if ((await link.count()) && (await link.first().isChecked())) await link.first().uncheck({ force: true });
  const submit = inPage ? page.getByTestId('hosted-payment-submit-button') : frame.getByTestId('payment-form-submit-button');
  await r.click(submit, { act: async () => { await submit.press('Enter'); await page.waitForURL(/\/order\/.*\/transfer\?token=/, { timeout: 120_000 }); await confirmPayment(r, data); await page.reload(); }, wide: true });
}

/** The recording stack gets no webhooks from the internet: fetch Stripe's real event and hand it to the shop, signed. */
async function confirmPayment(r, data) {
  const { data: attempt, error } = await r.db.from('order_payment_attempts').select('stripe_session_id').eq('transaction_id', data.orderId).single();
  if (error) throw error;
  let event;
  for (let i = 0; !event && i < 60; i++) {
    event = (await stripe.events.list({ type: 'checkout.session.completed', limit: 100 })).data.find((e) => e.data.object.id === attempt.stripe_session_id);
    if (!event) await r.page.waitForTimeout(1000);
  }
  if (!event) throw new Error('Stripe has no checkout.session.completed for this order');
  const payload = JSON.stringify(event);
  const signature = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET });
  const response = await r.page.request.post('/api/webhooks/stripe', { data: payload, headers: { 'content-type': 'application/json', 'stripe-signature': signature } });
  if (response.status() !== 200) throw new Error(`webhook ${response.status()}: ${await response.text()}`);
}
