import { pion } from '../scripts/tutorial/pion.mjs';
/** Film and pictures of the post: a price changes while a client pays; she pays the price she saw and the order is completed. */
import { recorder, scale, viewport } from '../scripts/tutorial/record.mjs';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';
import { seedShop } from './reklamy-i-zgoda-na-ciasteczka.mjs';

/** The seller works in a second browser, so the client's open checkout stays where it is. */
let owner;
async function sellerView(r, locale) {
  if (!owner) {
    const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
    const { acceptAllCookies } = await import('../../admin-panel/tests/helpers/consent.ts');
    const context = await r.page.context().browser().newContext({ viewport, deviceScaleFactor: scale, locale: locale === 'en' ? 'en-US' : locale, timezoneId: 'Europe/Warsaw', baseURL: new URL(r.page.url()).origin });
    await context.route('**/api/v1/system/update-check*', (route) => route.fulfill({ status: 503 }));
    // Vertical cut: the product form previews the address of the recording machine.
    if (pion) await context.addInitScript(() => new MutationObserver(() => {
      const walk = document.createTreeWalker(document.body ?? document, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) if (/http:\/\/localhost:\d+/.test(node.data)) node.data = node.data.replace(/http:\/\/localhost:\d+/g, 'https://shop.example.com');
    }).observe(document, { subtree: true, childList: true }));
    const page = await context.newPage();
    await acceptAllCookies(page);
    await setAuthSession(page, 'marta@example.com', 'example-password-1');
    owner = recorder(page, { shotsDir: r.shots, db: r.db });
  }
  const take = r.take;
  r.take = () => { r.take = take; return owner.take(); };
  return owner;
}

export default {
  data: {
    pl: { lang: 'pl', shop: 'Sklep Marka', currency: 'PLN', slug: 'szablon-ofert', name: 'Szablon ofert', price: 120, lower: 99, email: 'ola@example.com', buyer: 'Ola Kowalska', products: [{ slug: 'szablon-ofert', name: 'Szablon ofert', price: 120 }] },
    en: { lang: 'en', shop: 'Mark’s Shop', currency: 'USD', slug: 'proposal-template', name: 'Proposal template', price: 30, lower: 25, email: 'olivia@example.com', buyer: 'Olivia Smith', products: [{ slug: 'proposal-template', name: 'Proposal template', price: 30 }] },
  },
  seed: seedShop,
  steps: [
    {
      say: {
        pl: 'Marek sprzedaje szablon ofert za sto dwadzieścia złotych. Jego klientka Ola otwiera kasę i wpisuje dane swojej karty.',
        en: 'Mark sells a proposal template for thirty dollars. His client Olivia opens the checkout and types in her card details.',
      },
      shot: { name: 'kasa-120', alt: { pl: 'Kasa klientki z ceną szablonu 120 zł', en: 'Client checkout with the template price of $30' } },
      async run(r, { locale, data }) {
        // Both languages are recorded in one process: the seller's window of the previous one has a stale session.
        await owner?.page.context().close();
        owner = undefined;
        r.shots = `${import.meta.dirname}/../public/assets/blog/platnosc-gdy-sklep-nie-odpowiadal/${locale}`;
        await r.page.context().clearCookies({ name: /^sb-/ });
        await r.page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
          document.adoptedStyleSheets = [sheet];
        });
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${data.slug}`, title);
        const email = r.page.getByPlaceholder('you@example.com').first();
        await waitForHydration(email);
        await r.type(email, data.email);
        await r.type(r.page.getByPlaceholder(/Kowalski|Doe|Smith/), data.buyer);
        const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const pay = r.page.getByRole('button', { name: /^(Zapłać|Pay) / }).first();
        await r.look(pay);
        // Title, price and the client's address; the whole form is too tall for a picture.
        await r.shot(this.shot.name, [title, email], 20, 440);
      },
    },
    {
      say: {
        pl: 'W tym czasie Marek otwiera Produkty, zmienia cenę na dziewięćdziesiąt dziewięć złotych i zapisuje produkt.',
        en: 'Meanwhile Mark opens Products, changes the price to twenty five dollars and saves the product.',
      },
      shot: { name: 'nowa-cena', alt: { pl: 'Pole ceny produktu po zmianie na 99 zł', en: 'The product price field changed to $25' } },
      async run(r, { locale, data, m }) {
        const o = await sellerView(r, locale);
        const edit = o.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await o.go(`/${locale}/dashboard/products`, edit);
        await o.click(edit, { wide: true });
        const price = o.page.locator('#price');
        await o.type(price, String(data.lower));
        // The label and the field with its currency, without the VAT notes below.
        await o.shot('nowa-cena', [o.page.locator('label[for="price"]'), price.locator('xpath=..')], 8, 440);
        const save = o.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await o.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Ola płaci sto dwadzieścia złotych, czyli tyle, ile zobaczyła przy otwarciu kasy. Sklep potwierdza jej zakup.',
        en: 'Olivia pays thirty dollars, the price she saw when she opened the checkout. The shop confirms her purchase.',
      },
      async run(r) {
        const pay = r.page.getByRole('button', { name: /^(Zapłać|Pay) / }).first();
        await r.click(pay, { act: async () => { await pay.click(); await r.page.waitForURL(/payment-status|success/, { timeout: 120_000 }); }, wide: true });
        await r.page.waitForTimeout(5000);
        await r.look(r.page.getByRole('heading').first());
      },
    },
    {
      say: {
        pl: 'Marek zagląda do Płatności. Zamówienie Oli ma status Zakończona i kwotę sto dwadzieścia złotych. Nic nie musi robić.',
        en: 'Mark looks at Payments. Olivia’s order is Completed, for thirty dollars. He does not have to do anything.',
      },
      shot: { name: 'zamowienie-120', alt: { pl: 'Zakończone zamówienie klientki na 120 zł w Płatnościach', en: 'Completed client order for $30 in Payments' } },
      async run(r, { locale, data }) {
        const o = await sellerView(r, locale);
        const { data: orders, error } = await r.db.from('payment_transactions').select('id, session_id, amount, status').eq('customer_email', data.email);
        if (error || orders.length !== 1 || orders[0].status !== 'completed' || orders[0].amount !== data.price * 100) throw new Error(`Unexpected order: ${JSON.stringify(orders ?? error)}`);
        // A test-key order carries the "Test" badge; a live-looking id keeps the list as a seller sees it.
        const renamed = await r.db.from('payment_transactions').update({ session_id: orders[0].session_id.replace('cs_test_', 'cs_live_') }).eq('id', orders[0].id);
        if (renamed.error) throw renamed.error;
        const row = o.page.locator('tbody tr').filter({ hasText: data.email }).first();
        await o.go(`/${locale}/dashboard/payments`, row);
        if (await o.page.getByTestId('payments-reconciliation').count()) throw new Error('The list to decide is shown');
        await o.look(row);
        await o.shot('zamowienie-120', [row.locator('td').first(), row.locator('td').nth(3)], 8, 1100);
      },
    },
    {
      say: {
        pl: 'Gdy coś się jednak nie zgadza, sklep pokazuje taką płatność na górze tej strony i czeka na decyzję.',
        en: 'If something does not add up, the shop shows that payment at the top of this page and waits for a decision.',
      },
      async run(r, { locale, m }) {
        const o = await sellerView(r, locale);
        await o.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await o.look(o.page.getByRole('heading', { name: m('admin.payments.titleSentence'), exact: true }).first());
      },
    },
  ],
};
