import { pion } from '../scripts/tutorial/pion.mjs';
/** Film and pictures of the post: two tagged links, purchases from both, the Sales sources report and the source box of one order. */
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

export default {
  // Vertical cut: the seller clicks in the last column of Payments.
  columns: { payments: [2, 3, 4, 8] },
  data: {
    pl: {
      slug: 'planer', currency: 'PLN', price: 49, name: 'Planer do druku', shop: 'Sklep Leny', note: 'Sklep Leny. Tygodniowy planer do wydrukowania.', host: 'twojsklep.pl', campaign: 'premiera',
      buyer: ['anna@example.com', 'Anna Nowak'], others: [['kasia@example.com', 'Katarzyna Kowalska'], ['ewa@example.com', 'Ewa Kowalska']],
    },
    en: {
      slug: 'planner', currency: 'USD', price: 19, name: 'Printable planner', shop: 'Emma’s Shop', note: 'Emma’s Shop. A weekly planner to print.', host: 'yourshop.com', campaign: 'launch',
      buyer: ['kate@example.com', 'Kate Smith'], others: [['olivia@example.com', 'Olivia Smith'], ['mia@example.com', 'Mia Doe']],
    },
  },

  async seed(db, { slug, currency, price, name, shop, note }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null);
    if (named.error) throw named.error;
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: note, is_active: true, vat_rate: 23 });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Lena sprzedaje planer. Czy kupujący przychodzą z Instagrama, czy z newslettera? Daje dwa linki, każdy z własnym dopiskiem. Klientka otwiera ten z Instagrama.',
        en: 'Emma sells a planner. Do her buyers come from Instagram or from the newsletter? She shares two links, each with its own tag. A buyer opens the Instagram one.',
      },
      async run(r, { locale, data, m }) {
        await hideEmptyFrame(r.page);
        // The recording browser calls itself headless, and the order would show its device as "Bot".
        const agent = await r.page.evaluate(() => navigator.userAgent);
        await r.page.setExtraHTTPHeaders({ 'user-agent': agent.replace('HeadlessChrome', 'Chrome') });
        await showAddress(r.page, data.host);
        // The shop owner signs out first: a signed-in buyer gets an extra confirmation at checkout.
        await r.page.context().clearCookies({ name: /^sb-/ });
        // The newsletter buyers come first and off camera. Each one is forgotten before the next, like a different browser.
        for (const [email, name] of data.others) {
          await buy(r.page, link(locale, data, 'newsletter', 'email'), m, email, name);
          await r.page.evaluate(() => localStorage.clear());
          await r.page.context().clearCookies({ name: /^sb-/ });
        }
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(link(locale, data, 'instagram', 'social'), title);
        await r.look(title);
      },
    },
    {
      say: {
        pl: 'Płaci kartą, bez zakładania konta. Sellf zapisuje przy zamówieniu, że przyszła z Instagrama.',
        en: 'She pays by card without creating an account. Sellf saves with the order that she came from Instagram.',
      },
      async run(r, { locale, data, m }) {
        const sent = await buy(r.page, link(locale, data, 'instagram', 'social'), m, ...data.buyer);
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Dwie inne osoby kupiły z newslettera. Lena otwiera Źródła sprzedaży. Przy każdym widzi źródło, kampanię, liczbę zamówień i przychód netto.',
        en: 'Two other people bought from the newsletter. Emma opens Sales sources. Each row shows the source, the campaign, the orders and the net revenue.',
      },
      shot: { name: 'krok-1-zrodla', alt: { pl: 'Raport Źródła sprzedaży z wierszami z newslettera i z Instagrama', en: 'The Sales sources report with rows from the newsletter and from Instagram' } },
      async run(r, { locale, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        // A phone gets the report as a list of cards instead of the table.
        const row = r.page.locator(pion ? 'main ul > li' : 'tbody tr').filter({ hasText: 'instagram' });
        await r.go(`/${locale}/dashboard/attribution`, row);
        await r.look(pion ? row : r.page.locator('table'));
        await r.shot(this.shot.name, [r.page.getByRole('list', { name: m('attributionReport.title') })], 12, 390);
      },
    },
    {
      say: {
        pl: 'W Płatnościach otwiera szczegóły jednego zamówienia. W polu Skąd przyszedł kupujący ma źródło instagram i kampanię premiera.',
        en: 'In Payments she opens the details of one order. The Where the buyer came from box shows the source instagram and the campaign launch.',
      },
      shot: { name: 'krok-2-skad', alt: { pl: 'Pole Skąd przyszedł kupujący ze źródłem instagram i kampanią premiera', en: 'The Where the buyer came from box with source instagram and campaign launch' } },
      async run(r, { locale, data, m }) {
        const row = await showPayment(r, locale, data.buyer[0]);
        const details = row.getByRole('button', { name: m('admin.payments.transactions.details'), exact: true });
        await r.click(details, { wide: true });
        const box = r.page.getByRole('region', { name: m('admin.payments.attribution.title') });
        await box.getByText('instagram').first().waitFor({ timeout: 60_000 });
        await r.look(box);
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        await r.shot(this.shot.name, [box], 8, 440);
      },
    },
    {
      say: {
        pl: 'Teraz wie, który link sprzedaje, i tam kieruje następny tydzień.',
        en: 'Now she knows which link sells, and puts next week there.',
      },
      async run(r, { locale, signIn }) {
        await signIn();
        const row = r.page.locator(pion ? 'main ul > li' : 'tbody tr').filter({ hasText: 'newsletter' });
        await r.go(`/${locale}/dashboard/attribution`, row);
        await r.look(row);
      },
    },
  ],
};

/** A purchase made in the film is a test one and carries a "Test" badge; make it look like any other order. */
export async function asLiveOrders(db) {
  const { data, error } = await db.from('payment_transactions').select('id, session_id').like('session_id', 'cs_test_%');
  if (error) throw error;
  for (const row of data) {
    const saved = await db.from('payment_transactions').update({ session_id: row.session_id.replace('cs_test_', 'cs_live_') }).eq('id', row.id);
    if (saved.error) throw saved.error;
  }
}

/** Payments narrowed by its own search to one buyer, which also leaves out the unfinished checkout attempts. */
export async function showPayment(r, locale, email, { asTest = false } = {}) {
  if (!asTest) await asLiveOrders(r.db);
  await r.page.goto(`/${locale}/dashboard/payments`, { timeout: 180_000 });
  const search = r.page.locator('#payment-search-filter');
  await waitForHydration(search);
  await search.fill(email);
  const rows = r.page.locator('tbody tr');
  await rows.filter({ hasText: 'pending@' }).first().waitFor({ state: 'detached', timeout: 60_000 });
  const row = rows.filter({ hasText: email }).first();
  await r.arrive(row);
  return row;
}

const link = (locale, { slug, campaign }, source, medium) => `/${locale}/p/${slug}?utm_source=${source}&utm_medium=${medium}&utm_campaign=${campaign}`;

/** A guest pays with the Stripe test card on the page the tagged link opens. */
export async function buy(page, path, m, email, name) {
  await page.goto(path, { timeout: 180_000 });
  const field = page.getByPlaceholder('you@example.com').first();
  await waitForHydration(field);
  await field.fill(email);
  await page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(name);
  const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
  await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
  await card.locator('input[name="expiry"]').fill('12/34');
  await card.locator('input[name="cvc"]').fill('123');
  await page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) }).click();
  const sent = page.getByText(m('paymentStatus.magicLinkSent'));
  await sent.waitFor({ state: 'visible', timeout: 120_000 });
  await page.waitForTimeout(900);
  return sent;
}

/** The film has no browser bar, so the tagged address is drawn on top of the product page. */
async function showAddress(page, host) {
  await page.addInitScript((shop) => {
    if (window.top !== window || !location.search.includes('utm_source')) return;
    const sheet = new CSSStyleSheet();
    const address = `${shop}${location.pathname}${location.search}`;
    sheet.replaceSync(`body { padding-top: 34px !important } html::after { content: ${JSON.stringify(address)}; position: fixed; z-index: 2147483647; top: 0; left: 0; right: 0; padding: 8px 12px; background: #fde68a; color: #1f2937; font: 600 12px/18px ui-monospace, monospace; white-space: nowrap; overflow: hidden }`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, host);
}

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}
