/** Film and pictures of the post: a seat counter pasted on a cruise organiser's own page, before and after a sale. */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

const port = 3956;
const site = `http://localhost:${port}`;
const shop = 'http://localhost:3955';
// Always ahead of the day of recording.
const day = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
let server;
let page;

export default {
  data: {
    pl: { lang: 'pl', post: 'wolne-miejsca-na-mojej-stronie.md', slug: 'rejs', currency: 'PLN', prices: [390, 450], name: 'Weekendowy rejs po jeziorze', boat: 'Rejsy Tomka', title: 'Weekend na żaglach', venue: 'Przystań w Giżycku', zone: 'Europe/Warsaw', text: 'Dwa dni na jachcie, nocleg na pokładzie i wspólne ognisko.', buyer: ['kasia@example.com', 'Katarzyna Nowak'] },
    en: { lang: 'en', post: 'en/wolne-miejsca-na-mojej-stronie.md', slug: 'cruise', currency: 'USD', prices: [100, 115], name: 'Weekend lake cruise', boat: 'Tom’s Cruises', title: 'A weekend under sail', venue: 'Lake Tahoe marina', zone: 'America/Los_Angeles', text: 'Two days on a sailing boat, a night on board and a campfire.', buyer: ['kate@example.com', 'Kate Smith'] },
  },

  async seed(db, data) {
    const product = await db.from('products').insert({ name: data.name, slug: data.slug, price: data.prices[0], currency: data.currency, description: `${data.boat}. ${data.text}`, is_active: true, event_mode: true, allow_repeat_purchase: true, ...(data.currency === 'PLN' && { vat_rate: 23 }) }).select('id').single();
    if (product.error) throw product.error;
    const session = await db.from('product_sessions').insert({ product_id: product.data.id, title: data.title, venue: data.venue, timezone: data.zone, starts_at: `${day}T15:00:00Z`, ends_at: `${day}T20:00:00Z`, capacity: 12 }).select('id').single();
    if (session.error) throw session.error;
    const tiers = await db.from('product_price_tiers').insert([{ session_id: session.data.id, price: data.prices[0], seats: 6, sort: 0 }, { session_id: session.data.id, price: data.prices[1], sort: 1 }]).select('id,sort');
    if (tiers.error) throw tiers.error;
    // Two seats sold before the film starts, so the counter opens at four.
    const sold = await db.from('payment_transactions').insert([1, 2].map((n) => ({ product_id: product.data.id, customer_email: `guest${n}@example.com`, amount: data.prices[0] * 100, currency: data.currency, status: 'completed', session_id: `cs_live_${data.slug}${n}` }))).select('id');
    if (sold.error) throw sold.error;
    const seats = await db.from('seat_reservations').insert(sold.data.map((t) => ({ session_id: session.data.id, tier_id: tiers.data.find((x) => x.sort === 0).id, transaction_id: t.id, quantity: 1, status: 'confirmed' })));
    if (seats.error) throw seats.error;
    const admin = await db.from('admin_users').select('user_id').single();
    if (admin.error) throw admin.error;
    const settings = await db.from('seller_embed_settings').upsert({ seller_id: admin.data.user_id, allowed_embed_origins: [site] });
    if (settings.error) throw settings.error;
    page = data;
    serve();
  },

  close: () => server?.close(),

  steps: [
    {
      say: {
        pl: 'Jak pokazać na swojej stronie, ile miejsc zostało i ile kosztują? Tomek organizuje weekendowe rejsy po jeziorze. Licznik na jego stronie mówi: cztery miejsca po trzysta dziewięćdziesiąt złotych, potem czterysta pięćdziesiąt.',
        en: 'How do you show on your website how many seats are left and what they cost? Tom runs weekend cruises on a lake. The counter on his page says four seats at one hundred dollars, then one hundred and fifteen.',
      },
      shot: { name: 'krok-1-licznik', alt: { pl: 'Strona rejsu z licznikiem: 4 miejsca po 390 zł, potem 450 zł', en: 'A cruise page with the counter: 4 seats at $100, then $115' } },
      async run(r) {
        await hideEmptyFrame(r.page);
        await r.page.context().clearCookies({ name: /^sb-/ });
        await r.page.goto(`${site}/`);
        const counter = r.page.locator('a[href*="session="]');
        await counter.waitFor({ timeout: 120_000 });
        await r.look(r.page.locator('h1'));
        await r.look(counter);
        await r.shot(this.shot.name, [r.page.locator('h1'), counter], 16, 390);
      },
    },
    {
      say: {
        pl: 'Kasia klika licznik i od razu trafia do sklepu, na ten sam termin. Widzi, że zostały cztery miejsca w tej cenie.',
        en: 'Kate clicks the counter and lands in the store, on that exact date. She sees four seats left at this price.',
      },
      shot: { name: 'krok-2-koszyk', alt: { pl: 'Koszyk rejsu z wybranym terminem, ceną 390 zł i 4 miejscami w tej cenie', en: 'Cruise checkout with the date selected, the $100 price and 4 seats left at this price' } },
      async run(r, { locale }) {
        await r.page.context().addCookies([{ name: 'NEXT_LOCALE', value: locale, url: shop }]);
        const counter = r.page.locator('a[href*="session="]');
        const sessions = r.page.getByTestId('event-sessions');
        await r.click(counter, { act: async () => { await counter.click(); await sessions.locator('input:checked').waitFor({ timeout: 180_000 }); }, wide: true });
        await r.arrive(sessions);
        await r.look(sessions);
        await r.shot(this.shot.name, [sessions], 16, 440);
      },
    },
    {
      say: {
        pl: 'Płaci kartą, bez zakładania konta, i ma swoje miejsce.',
        en: 'She pays by card, without creating an account first, and the seat is hers.',
      },
      async run(r, { data, m }) {
        const email = r.page.getByLabel(data.lang === 'pl' ? 'E-mail nabywcy' : 'Buyer email');
        await waitForHydration(email);
        await r.type(email, data.buyer[0]);
        // An event's card fields appear once the address is confirmed.
        await email.press('Enter');
        await r.type(r.page.getByPlaceholder(/Kowalski|Doe|Smith/), data.buyer[1]);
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
        pl: 'Tomek odświeża swoją stronę i widzi trzy miejsca. Nic nie przepisywał, bo strona pyta sklep przy każdym otwarciu.',
        en: 'Tom refreshes his page and sees three seats. He typed nothing, because the page asks the store every time it opens.',
      },
      shot: { name: 'krok-3-po-zakupie', alt: { pl: 'Ta sama strona po zakupie: 3 miejsca po 390 zł, potem 450 zł', en: 'The same page after the sale: 3 seats at $100, then $115' } },
      async run(r) {
        await r.page.goto(`${site}/`);
        const counter = r.page.locator('a[href*="session="]').filter({ hasText: '3 ' });
        await counter.waitFor({ timeout: 120_000 });
        await r.look(counter);
        await r.shot(this.shot.name, [r.page.locator('h1'), counter], 16, 390);
      },
    },
    {
      say: {
        pl: 'Kod licznika wkleja się raz. Gdy sklep nie odpowie, zostaje zwykły link Sprawdź wolne miejsca.',
        en: 'You paste the counter code once. If the store does not answer, a plain Check free seats link stays.',
      },
      async run(r) {
        await r.look(r.page.locator('#miejsca, #seats'));
      },
    },
  ],
};

/** The organiser's page: a made-up site with the very snippet of the post, pointed at the shop of the film. */
function serve() {
  if (server) return;
  server = createServer((_, response) => {
    const post = readFileSync(resolve(import.meta.dirname, '../src/content/blog', page.post), 'utf8');
    const snippet = post.match(/```html\n([\s\S]*?)```/)[1].replace(/https:\/\/\w+\.example\.com/, shop);
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html lang="${page.lang}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${page.boat}</title>
<style>body{margin:0;background:#eef5f9;color:#14303f;font:18px/1.5 Georgia,serif}header{background:#14597a;color:#fff;padding:14px max(20px,calc(50% - 264px));font-weight:bold}main{max-width:560px;margin:auto;padding:12px 16px 40px}h1{font-size:28px;margin:12px 0}#miejsca a,#seats a{display:block;background:#fff;border-radius:12px;padding:14px 18px;margin:10px 0;color:#14597a;font-weight:bold}</style></head>
<body><header>${page.boat}</header><main><h1>${page.title}</h1><p>${page.text}</p>${snippet}</main></body></html>`);
  }).listen(port);
}

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}
