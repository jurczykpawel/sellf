/** Film and pictures of the post: a company buys, the seller sees its data, and the KSeF template's own code turns the purchase into invoice data. Nothing is sent to KSeF. */
import { readFileSync } from 'node:fs';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';
import { preparePage, setupShop } from './faktura-ze-zwolnieniem-z-vat.mjs';

// Made-up numbers with a correct check digit; no register is asked, the film's shop has no GUS key.
const buyerNip = '1234563218';
const sellerNip = '1111111111';

export default {
  data: {
    pl: {
      shop: 'Umowy Artura', slug: 'szablony-umow', name: 'Szablony umów dla firm', email: 'beata@example.com', person: 'Beata Przykładowa',
      company: 'Firma Beaty sp. z o.o.', street: 'Lipowa 12', postal: '00-001', city: 'Przykładowo', template: '-PL', seller: 'Umowy Artura',
      labels: ['Sprzedawca', 'Nabywca', 'Pozycja', 'Netto', 'VAT', 'Brutto'], caption: 'Dane faktury z szablonu',
    },
    en: {
      shop: 'Arthur’s Contracts', slug: 'contract-templates', name: 'Business contract templates', email: 'beth@example.com', person: 'Beth Sample',
      company: 'Beth Sample sp. z o.o.', street: 'Lipowa 12', postal: '00-001', city: 'Sampleton', template: '', seller: 'Arthur’s Contracts',
      labels: ['Seller', 'Buyer', 'Item', 'Net', 'VAT', 'Gross'], caption: 'Invoice data from the template',
    },
  },

  async seed(db, { shop, slug, name }) {
    await setupShop(db, { shop, currency: 'PLN' });
    await db.from('products').insert({ name, slug, price: 246, currency: 'PLN', description: shop, is_active: true, vat_rate: 23 }).throwOnError();
    // Nobody answers at this address; the delivery log keeps the message the template would get.
    await db.from('webhook_endpoints').insert({ url: 'https://n8n.example.invalid/webhook/ksef', secret: 'whsec_film', events: ['purchase.completed'], is_active: true }).throwOnError();
  },

  steps: [
    {
      say: {
        pl: 'Jak wystawić fakturę w KSeF po zakupie w swoim sklepie? Artur sprzedaje firmom szablony umów za dwieście czterdzieści sześć złotych brutto. Firma Beaty właśnie je kupuje.',
        en: 'How do you issue a KSeF invoice after a sale in your shop? Arthur sells contract templates to companies for two hundred and forty-six złoty. Beth is buying them for her company.',
      },
      async run(r, { locale, data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await preparePage(r.page, data.shop);
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${data.slug}`, title);
        await r.look(title);
      },
    },
    {
      say: {
        pl: 'Zaznacza Chcę fakturę na firmę, wpisuje NIP i dane firmy, a potem płaci kartą.',
        en: 'She ticks I want a company invoice, types the tax ID and company details, then pays by card.',
      },
      shot: { name: 'kasa', alt: { pl: 'Kasa z zaznaczoną fakturą na firmę i numerem NIP', en: 'Checkout with the company invoice box ticked and a tax ID' } },
      async run(r, { data, m }) {
        const page = r.page;
        const field = page.getByPlaceholder('you@example.com').first();
        await waitForHydration(field);
        await field.fill(data.email);
        await page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(data.person);
        const want = page.getByRole('checkbox', { name: m('checkout.invoiceSection.wantInvoice') });
        await r.click(want, { act: () => want.check() });
        const country = page.locator('select#country');
        if (await country.count()) await country.selectOption('PL');
        await r.type(page.locator('#nip'), buyerNip);
        await page.locator('#nip').blur();
        await r.type(page.locator('#companyName'), data.company);
        await page.locator('#address').fill(data.street);
        await page.locator('#postalCode').fill(data.postal);
        await r.type(page.locator('#city'), data.city);
        await r.shot(this.shot.name, [page.getByTestId('invoice-section')], 12, 390);
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const pay = page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) }).first();
        const sent = page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(pay, { act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Artur w Płatnościach otwiera szczegóły i widzi firmę, NIP i adres.',
        en: 'Under Payments, Arthur opens the details and sees the company, tax ID and address.',
      },
      shot: { name: 'panel', alt: { pl: 'Szczegóły zamówienia z danymi firmy kupującej', en: 'Order details with the buying company’s data' } },
      async run(r, { locale, data, m, signIn }) {
        // A test card would badge the order "Test" next to the purchase.
        const orders = await r.db.from('payment_transactions').select('id,session_id').eq('customer_email', data.email).throwOnError();
        for (const { id, session_id } of orders.data) await r.db.from('payment_transactions').update({ session_id: session_id.replace(/^cs_test_/, 'cs_live_') }).eq('id', id).throwOnError();
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const row = r.page.getByRole('row').filter({ hasText: data.email }).first();
        await r.go(`/${locale}/dashboard/payments`, row);
        await r.click(row.getByRole('button', { name: m('admin.payments.transactions.details'), exact: true }), { wide: true });
        const details = r.page.getByRole('region', { name: m('admin.payments.orderDetails.title') });
        await r.look(details);
        await r.shot(this.shot.name, [details], 8, 440);
      },
    },
    {
      say: {
        pl: 'Z tych danych gotowy szablon sam składa fakturę: netto dwieście złotych, VAT czterdzieści sześć, brutto dwieście czterdzieści sześć. Do KSeF wysyła ją Fakturownia albo Twój szablon. W tym filmie nic tam nie idzie.',
        en: 'From these details the ready template builds the invoice: two hundred net, forty-six VAT, two hundred and forty-six gross. Fakturownia or your own template sends it to KSeF. Nothing is sent in this film.',
      },
      shot: { name: 'dane', alt: { pl: 'Dane faktury: sprzedawca, nabywca, netto 200 zł, VAT 46 zł, brutto 246 zł', en: 'Invoice data: seller, buyer, 200 zł net, 46 zł VAT, 246 zł gross' } },
      async run(r, { data }) {
        const invoice = await build(r.db, data);
        const item = invoice.items[0];
        const net = item.unitPrice * item.quantity;
        const vat = Math.round(net * item.vatRate) / 100;
        if (net !== 200 || vat !== 46 || invoice.buyer.nip !== buyerNip) throw new Error(`Unexpected invoice: ${JSON.stringify(invoice)}`);
        const [seller, buyer, position, netLabel, vatLabel, gross] = data.labels;
        const party = (label, p) => `<div style="margin-bottom:12px"><small>${label}</small><br><b>${p.name}</b><br>NIP ${p.nip}<br>${p.address.street}, ${p.address.city}</div>`;
        const sum = (label, value) => `<tr><td>${label}</td><td style="text-align:right">${value} zł</td></tr>`;
        await r.page.goto('about:blank');
        await r.page.setContent(`<meta charset="utf-8"><body style="margin:0;height:100vh;display:grid;place-items:center;background:#e5e7eb;font:15px/1.4 system-ui;color:#111827">
          <main style="width:360px;background:#fff;border-radius:14px;padding:18px 22px;box-shadow:0 2px 12px #0002">
            <h1 style="font-size:17px;margin:0 0 12px">${data.caption}<br><small style="font-weight:400">${invoice.invoiceNumber.replace('cs_test_', 'cs_live_').slice(0, 20)}… · ${invoice.issueDate}</small></h1>
            ${party(seller, invoice.seller)}${party(buyer, invoice.buyer)}
            <div style="border-top:1px solid #d1d5db;padding-top:10px"><small>${position}</small><br>${item.name}</div>
            <table style="width:100%;margin-top:8px">${sum(netLabel, net)}${sum(`${vatLabel} ${item.vatRate}%`, vat)}<tr style="font-weight:700"><td>${gross}</td><td style="text-align:right">${net + vat} zł</td></tr></table>
          </main></body>`);
        await r.look(r.page.locator('main table'));
        await r.shot(this.shot.name, [r.page.locator('main')], 6, 440);
      },
    },
  ],
};

/** What the template builds from the purchase: its own two code boxes, fed with the message the shop sent. */
async function build(db, data) {
  let payload;
  for (let i = 0; i < 60 && !payload; i++) {
    const { data: logs } = await db.from('webhook_logs').select('payload').eq('event_type', 'purchase.completed').limit(1).throwOnError();
    payload = logs[0]?.payload;
    if (!payload) await new Promise((done) => setTimeout(done, 1000));
  }
  if (!payload) throw new Error('No purchase.completed message was logged');
  // A stored message with protected values is [version, visible, sealed].
  const body = Array.isArray(payload) ? payload[1] : payload;
  const template = JSON.parse(readFileSync(new URL(`../../n8n/sellf-ksef${data.template}.json`, import.meta.url), 'utf8'));
  const code = (name) => template.nodes.find((node) => node.name === name).parameters.jsCode;
  const input = (json) => ({ first: () => ({ json }) });
  const [{ json: purchase }] = new Function('$input', code('Extract Purchase Data'))(input({ body }));
  const config = { sellerNip, sellerName: data.seller, sellerStreet: 'ul. Przykładowa 1', sellerCity: '00-001 Warszawa', defaultVatRate: 23 };
  const [{ json }] = new Function('$input', '$', code('Build KSeF Payload'))(input(purchase), () => input(config));
  if (!json.invoice) throw new Error(`The template skipped the purchase: ${JSON.stringify(json)}`);
  return json.invoice;
}
