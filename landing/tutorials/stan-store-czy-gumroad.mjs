/** Film and pictures of the post: the third way, a shop opened from a link in bio on a phone, with a discount code from the link. */
import { resolve } from 'node:path';
import sharp from 'sharp';
import { scale, viewport } from '../scripts/tutorial/record.mjs';

const slug = 'planner';
const code = 'BIO10';
const buyer = 'anna@example.com';
const link = 'https://drive.google.com/file/d/1aB2c3D4e5/view';
const phone = { width: 390, height: viewport.height };
const left = (viewport.width - phone.width) / 2;

export default {
  data: {
    pl: { name: 'Planer tygodnia w PDF', shop: 'Planery Oli' },
    en: { name: 'Weekly planner (PDF)', shop: 'Olivia’s Planners' },
  },

  async seed(db, { name, shop }) {
    const set = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null);
    if (set.error) throw set.error;
    const { data: product, error } = await db.from('products').insert({
      name, slug, price: 20, currency: 'USD', description: name, icon: '🗓️', is_active: true, vat_rate: 23,
      content_delivery_type: 'content',
      content_config: { content_items: [{ id: 'file', type: 'download_link', title: 'PDF', order: 0, is_active: true, config: { download_url: link, file_name: 'planner.pdf' } }] },
    }).select('id').single();
    if (error) throw error;
    const coupon = await db.from('coupons').insert({ code, discount_type: 'percentage', discount_value: 10, allowed_product_ids: [product.id] });
    if (coupon.error) throw coupon.error;
  },

  steps: [
    {
      say: {
        pl: 'Chcesz sprzedawać z linku w bio bez prowizji? Obok Stan Store i Gumroad jest trzecia droga: własny sklep w Sellfie. To sklep Oli, na telefonie.',
        en: 'Want to sell from a link in your bio without a commission? Besides Stan Store and Gumroad there is a third way: your own shop in Sellf. This is Olivia’s, on a phone.',
      },
      async run(r, { locale, data }) {
        await asPhone(r);
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        const card = r.page.getByRole('article').filter({ hasText: data.name });
        await r.go(`/${locale}`, card);
        await r.look(card);
      },
    },
    {
      say: {
        pl: 'W bio Ola ma link z kodem na końcu. Klientka od razu widzi niższą cenę za planer i niczego nie przepisuje.',
        en: 'In her bio Olivia puts a link with a code at the end. The buyer sees the lower price of the planner at once and types nothing.',
      },
      shot: { name: 'krok-1-kod', alt: { pl: 'Strona planera z zastosowanym kodem z linku i niższą ceną na telefonie', en: 'The planner page with a code from the link applied and a lower price, on a phone' } },
      async run(r, { locale, data, m }) {
        const applied = r.page.getByText(m('checkout.discountApplied').replace('{discount}', '10%'));
        await r.go(`/${locale}/p/${slug}?coupon=${code}`, applied);
        await r.look(applied.locator('xpath=..'));
        // On a phone the discounted total wraps under its label, so it is shown on its own.
        const total = r.page.getByTestId('order-summary-total');
        await r.look(total);
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.name }).first(), applied.locator('xpath=..'), total], 16, phone.width);
      },
    },
    {
      say: {
        pl: 'Płaci kartą, bez zakładania konta, a pieniądze idą na Twoje konto Stripe. Na e-mail dostaje link logowania.',
        en: 'She pays by card without creating an account, and the money goes to your Stripe account. She gets a sign-in link by email.',
      },
      async run(r, { locale, m }) {
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(`${slug}?coupon=${code}`, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: sent });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Potem pobiera planer i wraca po niego, kiedy chce. Kody rabatowe są w darmowej wersji Sellfa, a serwer i podatki są po Twojej stronie.',
        en: 'Then she downloads the planner and can come back for it any time. Discount codes are in the free version of Sellf, while the server and taxes are your job.',
      },
      shot: { name: 'krok-2-pobierz', alt: { pl: 'Kupiony planer z przyciskiem Pobierz na telefonie', en: 'The purchased planner with a Download button, on a phone' } },
      async run(r, { locale, m }) {
        await signInBuyer(r, buyer);
        const download = r.page.getByText(m('digitalContent.download'), { exact: true });
        await r.go(`/${locale}/p/${slug}`, download);
        const card = download.locator('xpath=ancestor::div[contains(@class,"rounded")][1]');
        await r.look(card);
        await r.shot(this.shot.name, [card], 12, phone.width);
      },
    },
  ],
};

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
    document.adoptedStyleSheets = [sheet];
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
