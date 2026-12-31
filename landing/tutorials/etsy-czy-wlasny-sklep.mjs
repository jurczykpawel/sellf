/** Film and pictures of the post: an own shop opened from a link on Instagram, on a phone, up to the downloaded file. */
import { pion } from '../scripts/tutorial/pion.mjs';
import sharp from 'sharp';
import { scale, viewport } from '../scripts/tutorial/record.mjs';
import { buy } from './skad-przychodza-kupujacy.mjs';

const phone = { width: pion ? viewport.width : 390, height: viewport.height };
const left = (viewport.width - phone.width) / 2;

export default {
  data: {
    pl: {
      slug: 'planer-scienny', name: 'Planer ścienny do druku', shop: 'Sklep Hani', note: 'Sklep Hani. Planer na cały rok, do wydrukowania i powieszenia na ścianie.',
      price: 45, currency: 'PLN', vat: 23, file: 'planer.pdf', host: 'twojsklep.pl', buyer: ['kasia@example.com', 'Katarzyna Kowalska'],
    },
    en: {
      slug: 'wall-planner', name: 'Printable wall planner', shop: 'Hannah’s Prints', note: 'Hannah’s Prints. A planner for the whole year, to print and hang on the wall.',
      price: 10, currency: 'EUR', file: 'planner.pdf', host: 'yourshop.com', buyer: ['kate@example.com', 'Kate Smith'],
    },
  },

  async seed(db, data) {
    await nameShop(db, data.shop, data.currency);
    await addProduct(db, data);
  },

  steps: [
    {
      say: {
        pl: 'Sprzedawać pliki do druku na Etsy czy we własnym sklepie? Hania daje na Instagramie link do swojego sklepu. Klientka otwiera go na telefonie.',
        en: 'Should you sell printables on Etsy or in your own shop? Hannah shares a link to her shop on Instagram. A buyer taps the link and opens the page on her phone.',
      },
      shot: { name: 'krok-1-strona', alt: { pl: 'Strona planera ściennego z opisem i sumą do zapłaty na telefonie', en: 'The wall planner page with its description and order total, on a phone' } },
      async run(r, { locale, data }) {
        await asPhone(r);
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        await showAddress(r.page, data.host);
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(link(locale, data), title);
        await r.look(title);
        await r.shot(this.shot.name, [title, r.page.getByTestId('order-summary-total')], 16, phone.width);
      },
    },
    {
      say: {
        pl: 'Płaci za planer kartą, bez zakładania konta, a pieniądze idą na konto Stripe Hani. Klientka dostaje na e-mail link logowania.',
        en: 'She pays for the planner by card without creating an account, and the money goes to Hannah’s Stripe account. She gets a sign-in link by email, so there is no password to remember.',
      },
      async run(r, { locale, data, m }) {
        await r.look(r.page.getByTestId('order-summary-total'));
        const sent = await buy(r.page, link(locale, data), m, ...data.buyer);
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Po zalogowaniu klika Pobierz i ma plik u siebie. Wraca po niego, kiedy chce, w zakładce Moje produkty.',
        en: 'Once signed in, she clicks Download and has the file. She can come back for it any time under My Products.',
      },
      shot: { name: 'krok-2-pobierz', alt: { pl: 'Kupiony planer z przyciskiem Pobierz na telefonie', en: 'The purchased planner with a Download button, on a phone' } },
      async run(r, { locale, data, m }) {
        await signInBuyer(r, data.buyer[0]);
        const download = r.page.getByText(m('digitalContent.download'), { exact: true });
        await r.go(`/${locale}/p/${data.slug}`, download);
        const card = download.locator('xpath=ancestor::div[contains(@class,"rounded")][1]');
        await r.look(card);
        await r.shot(this.shot.name, [card], 12, phone.width);
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/my-products`, title);
        await r.look(title);
      },
    },
    {
      say: {
        pl: 'Etsy przyprowadza nowych klientów, których jeszcze nie znasz. Własny sklep zostawia Ci więcej z każdej sprzedaży od tych, którzy przychodzą z Twojego linku.',
        en: 'Etsy brings you new buyers. Your own shop leaves you more from the ones who come from your link.',
      },
      async run(r, { locale, data }) {
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(link(locale, data), title);
        await r.look(title);
      },
    },
  ],
};

const link = (locale, { slug }) => `/${locale}/p/${slug}?utm_source=instagram&utm_medium=social`;

/** The film has no browser bar, so the address from the Instagram link is drawn on top of the product page. */
async function showAddress(page, host) {
  await page.addInitScript((shop) => {
    if (window.top !== window || !location.search.includes('utm_source')) return;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`body { padding-top: 34px !important } html::after { content: ${JSON.stringify(shop + location.pathname)}; position: fixed; z-index: 2147483647; top: 0; left: 0; right: 0; padding: 8px 12px; background: #fde68a; color: #1f2937; font: 600 12px/18px ui-monospace, monospace; white-space: nowrap; overflow: hidden }`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, host);
}

/** The film is 16:9: a phone-wide window stands in the middle of it, pictures for the text stay as the phone shows them. */
async function asPhone(r) {
  await r.page.setViewportSize(phone);
  const screenshot = r.page.screenshot.bind(r.page);
  r.page.screenshot = async (options) => {
    if (options?.clip || options?.fullPage) return screenshot(options);
    const input = await screenshot(options);
    const size = { width: viewport.width * scale, height: viewport.height * scale };
    return sharp({ create: { ...size, channels: 3, background: '#0f172a' } }).composite([{ input, left: left * scale, top: 0 }]).png().toBuffer();
  };
  const take = r.take;
  r.take = () => take().map((event) => (event.box ? { ...event, box: { ...event.box, x: event.box.x + left } } : event));
  const shot = r.shot;
  r.shot = async (...args) => {
    await shot.apply(r, args);
    await r.page.setViewportSize(phone);
  };
}

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}

/** The buyer's account has no password; the film gives it one instead of opening the mail. */
async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await setAuthSession(r.page, email, password);
}

async function nameShop(db, shop, currency) {
  const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
    if (added.error) throw added.error;
  }
}

async function addProduct(db, { slug, name, price, currency, note, file, vat }, extra = {}) {
  const content_config = { content_items: [{ id: 'file', type: 'download_link', title: name, order: 0, is_active: true, config: { download_url: 'https://drive.google.com/file/d/1aB2c3D4e5/view', file_name: file } }] };
  const { error } = await db.from('products').insert({ name, slug, price, currency, description: note, is_active: true, content_delivery_type: 'content', content_config, ...(vat ? { vat_rate: vat } : {}), ...extra });
  if (error) throw error;
}
