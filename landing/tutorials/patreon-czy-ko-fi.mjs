/** Film and pictures of the post: a monthly membership as a listener sees it, from the price to the bonus material. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import sharp from 'sharp';

const Stripe = createRequire(new URL('../../admin-panel/package.json', import.meta.url))('stripe');
const slug = 'listeners-club';
const cdn = 'https://tomek-podcast.b-cdn.net';
// The panel starts with this secret when .env.local has none; the film signs Stripe's own events with it.
process.env.STRIPE_WEBHOOK_SECRET ||= 'whsec_film_recording';
let member;
const made = [];

export default {
  data: {
    pl: { currency: 'PLN', price: 20, name: 'Klub słuchaczy', about: 'Dodatkowe odcinki i lista źródeł co miesiąc.', video: 'Odcinek dodatkowy: kulisy', file: 'Lista źródeł', card: 'Odcinek dodatkowy' },
    en: { currency: 'USD', price: 5, name: 'Listeners club', about: 'Bonus episodes and a reading list every month.', video: 'Bonus episode: behind the scenes', file: 'Reading list', card: 'Bonus episode' },
  },

  async seed(db, { currency, price, name, about, video, file }) {
    member = `ola.${Date.now() % 100000}@example.com`;
    const items = [
      { id: 'video-1', type: 'video_embed', title: video, order: 0, is_active: true, config: { embed_url: `${cdn}/odcinek.webm` } },
      { id: 'file-1', type: 'download_link', title: file, order: 1, is_active: true, config: { download_url: 'https://drive.google.com/uc?export=download&id=reading-list', file_name: 'reading-list.pdf' } },
    ];
    const { error } = await db.from('products').insert({
      name, slug, price, currency, description: about, is_active: true, vat_rate: 23,
      product_type: 'subscription', recurring_price: price, billing_interval: 'month', billing_interval_count: 1,
      content_delivery_type: 'content', content_config: { content_items: items },
    });
    if (error) throw error;
  },

  /** The test subscriptions made for the film do not stay on the Stripe account. */
  async close() {
    for (const id of made) await new Stripe(process.env.STRIPE_SECRET_KEY).subscriptions.cancel(id).catch(() => {});
  },

  steps: [
    {
      say: {
        pl: 'Patreon czy Ko-fi? A może członkostwo na własnej stronie? Tomek ma w Sellfie klub słuchaczy z ceną miesięczną. Słuchaczka otwiera tę stronę, widzi cenę, wpisuje swój e-mail i dane karty, i dołącza do klubu.',
        en: 'Patreon or Ko-fi? Or a membership on your own page? Tom has a listeners club with a monthly price in Sellf. The listener sees the price, enters an email and a card, and joins.',
      },
      shot: { name: 'krok-1-strona', alt: { pl: 'Strona członkostwa z ceną miesięczną', en: 'A membership page with a monthly price' } },
      async run(r, { locale, data }) {
        await serveLessons(r.page, data);
        const page = r.page;
        await page.context().clearCookies({ name: /^sb-/ });
        page.setDefaultTimeout(120_000);
        // The club has no picture; its empty frame would fill half of the screen.
        await page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
          document.adoptedStyleSheets = [sheet];
        });
        const email = page.getByPlaceholder('you@example.com').first();
        const title = page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${slug}`, title);
        await r.look(title);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, email], 14, 440);
        await r.type(email, member);
        const who = page.getByPlaceholder(/Kowalski|Doe|Smith/);
        if (await who.count()) await who.first().fill('Ola Nowak');
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242');
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const terms = page.getByRole('checkbox', { name: /Zgadzam|I agree/ });
        if (await terms.count()) await terms.first().check();
        const pay = page.locator('form button[type=submit]').last();
        await r.look(pay);
        const before = page.url();
        await r.click(pay, { act: async () => { await pay.click(); await page.waitForURL((url) => url.href !== before, { timeout: 120_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Opłata pobiera się sama co miesiąc, a pieniądze idą na konto Stripe Tomka. Sellf nie bierze od tego prowizji, ale Stripe pobiera swoją opłatę za obsługę karty.',
        en: 'The charge repeats every month and the money goes to Tom’s Stripe account. Sellf takes no commission, but Stripe takes its fee.',
      },
      async run(r, { locale, data, m }) {
        const userId = await deliverStripeEvents(r.db);
        await signInMember(r, userId);
        const cancel = r.page.getByRole('button', { name: m('myPurchases.subscriptions.cancelButton'), exact: true });
        await r.go(`/${locale}/my-purchases`, cancel);
        await r.look(cancel.locator('xpath=ancestor::div[contains(@class,"border")][1]'));
      },
    },
    {
      say: {
        pl: 'Po zalogowaniu słuchaczka ma odcinek dla wspierających i listę źródeł. Czatów i postów tu nie ma, a serwer i podatki są po stronie Tomka.',
        en: 'Once signed in, the listener has the supporters’ episode and the reading list. There are no chats or posts, and Tom looks after the server and taxes.',
      },
      shot: { name: 'krok-2-material', alt: { pl: 'Materiał dla wspierających otwarty po płatności', en: 'Content for supporters opened after payment' } },
      async run(r, { locale, data }) {
        const first = r.page.getByRole('heading', { name: data.video });
        await r.go(`/${locale}/p/${slug}`, first);
        const card = first.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        const player = card.locator('player-stack');
        await player.waitFor();
        await r.click(player);
        await r.page.waitForTimeout(1500);
        const download = r.page.getByText(data.file, { exact: true }).first();
        await r.look(download);
        await r.shot(this.shot.name, [card, download.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')], 12, 390);
      },
    },
  ],
};

/** The member's account has no password; the film gives it one instead of opening the mail. */
async function signInMember(r, userId) {
  const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const password = 'example-password-2';
  await r.db.auth.admin.updateUserById(userId, { password, email_confirm: true });
  await r.page.context().clearCookies({ name: /^sb-/ });
  await setAuthSession(r.page, member, password);
}

/** A test card for the recording: our own drawing, encoded once per language. */
async function serveLessons(page, { card }) {
  const dir = resolve(import.meta.dirname, '../artifacts/tutorial');
  mkdirSync(dir, { recursive: true });
  const png = `${dir}/lesson.png`;
  const webm = `${dir}/lesson.webm`;
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#dbeafe"/>
<circle cx="980" cy="200" r="80" fill="#fbbf24"/><path d="M0 520C260 400 460 620 740 500S1100 440 1280 520V720H0z" fill="#4ade80"/>
<text x="640" y="330" font-family="Helvetica" font-size="96" font-weight="bold" fill="#1e293b" text-anchor="middle">${card}</text></svg>`)).png().toFile(png);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-i', png, '-t', '30', '-r', '10', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', webm]);
  const body = readFileSync(webm);
  await page.context().route(`${cdn}/**`, (route) => route.fulfill({ body, contentType: 'video/webm', headers: { 'access-control-allow-origin': '*' } }));
}

/** A panel on localhost gets no webhooks: fetch the member's real test events and deliver them signed, until the subscription is saved. Access follows once the email is confirmed. */
async function deliverStripeEvents(db) {
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  for (const deadline = Date.now() + 90_000; Date.now() < deadline; await new Promise((done) => setTimeout(done, 3000))) {
    const customers = (await stripe.customers.list({ email: member })).data.map((c) => c.id);
    const events = (await stripe.events.list({ limit: 100, created: { gte: Math.floor(Date.now() / 1000) - 600 } })).data
      .filter((e) => customers.includes(e.data.object.customer) && /^(customer\.subscription\.created|invoice\.paid)$/.test(e.type));
    for (const event of events.reverse()) {
      if (event.type.startsWith('customer.')) made.push(event.data.object.id);
      const payload = JSON.stringify(event);
      const signature = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET });
      const response = await fetch('http://localhost:3955/api/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': signature }, body: payload });
      console.log(`delivered ${event.type}: ${response.status}`);
    }
    const { data: id } = await db.rpc('find_user_id_by_email', { p_email: member });
    if (id && (await db.from('subscriptions').select('id').eq('user_id', id)).data?.length) return id;
  }
  throw new Error(`no subscription for ${member} after delivering the events`);
}
