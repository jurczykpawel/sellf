/** Film and pictures of the post: the third way, a new product with a file from the "Add product" button to the buyer's download. */
import { resolve } from 'node:path';
import sharp from 'sharp';

const post = 'woocommerce-czy-shopify-produkty-cyfrowe';
const buyer = 'anna@example.com';
const link = 'https://drive.google.com/file/d/1aB2c3D4e5/view';
let slug;

export default {
  data: {
    pl: { currency: 'PLN', price: '49', name: 'E-book: obiady w 30 minut', item: 'E-book w PDF' },
    en: { currency: 'USD', price: '15', name: 'E-book: 30-minute dinners', item: 'E-book (PDF)' },
  },

  async seed(db, { currency }) {
    const { data, error } = await db.from('shop_config').select('id').single();
    if (error) throw error;
    const set = await db.from('shop_config').update({ default_currency: currency }).eq('id', data.id);
    if (set.error) throw set.error;
  },

  steps: [
    {
      say: {
        pl: 'WooCommerce czy Shopify, gdy chcesz tylko sprzedać plik? Jest trzecia droga. W Sellfie klikasz Dodaj produkt, wpisujesz nazwę i cenę.',
        en: 'WooCommerce or Shopify, when all you want is to sell a file? There is a third way. In Sellf you click Add product, then type a name and a price.',
      },
      async run(r, { locale, data, m }) {
        const add = r.page.getByRole('button', { name: m('admin.products.addProduct') });
        await r.go(`/${locale}/dashboard/products`, add);
        const name = r.page.locator('input#name');
        await r.click(add, { act: async () => { await add.click(); await name.waitFor(); }, wide: true });
        await r.type(name, data.name);
        await r.type(r.page.locator('input#price'), data.price);
      },
    },
    {
      say: {
        pl: 'Potem dodajesz link do pobrania, wklejasz adres swojego pliku i publikujesz.',
        en: 'Then you add a download link, paste the address of your file and publish.',
      },
      shot: { name: 'krok-1-produkt', alt: { pl: 'Nowy produkt w Sellfie z linkiem do pliku', en: 'A new product in Sellf with a link to the file' } },
      async run(r, { locale, data, m }) {
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.delivery.title') }).first(), { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.addContentItem') }));
        const type = r.page.getByRole('combobox', { name: m('admin.products.form.contentType') });
        await r.select(type, 'download_link');
        await r.type(r.page.getByPlaceholder(m('admin.products.form.title'), { exact: true }).last(), data.item);
        const url = r.page.locator('#content_url_0');
        await r.type(url, link);
        await url.blur();
        await shootStacked(r, this.shot.name, type.locator('..'), locale);
        const publish = r.page.getByRole('button', { name: m('admin.products.form.publish.cta') });
        await r.click(publish, { act: async () => { await publish.click(); await url.waitFor({ state: 'detached' }); }, wide: true });
        const { data: row, error } = await r.db.from('products').select('slug').eq('name', data.name).single();
        if (error) throw error;
        slug = row.slug;
      },
    },
    {
      say: {
        pl: 'Klientka płaci kartą na stronie produktu i dostaje na e-mail link logowania.',
        en: 'The buyer pays by card on the product page and gets a sign-in link by email.',
      },
      async run(r, { locale, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(slug, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: sent });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Po zalogowaniu pobiera plik. Sellf nie bierze prowizji, płacisz Stripe za kartę, a sklep stawiasz u siebie.',
        en: 'Once signed in, she downloads the file. Sellf takes no commission, you pay Stripe for the card, and you host the shop yourself.',
      },
      shot: { name: 'krok-2-dostep', alt: { pl: 'Kupiony e-book z przyciskiem Pobierz', en: 'A bought e-book with a Download button' } },
      async run(r, { locale, m }) {
        await signInBuyer(r, buyer);
        const download = r.page.getByText(m('digitalContent.download'), { exact: true });
        await r.go(`/${locale}/p/${slug}`, download);
        const card = download.locator('xpath=ancestor::div[contains(@class,"rounded")][1]');
        await r.look(card);
        const size = r.page.viewportSize();
        await r.page.setViewportSize({ width: 390, height: 800 });
        await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await r.page.waitForTimeout(500);
        await save(card, this.shot.name, locale);
        await r.page.setViewportSize(size);
      },
    },
  ],
};

/** The material's row stacked like on a phone: as one line it is a strip too small to read in the text. */
async function shootStacked(r, name, row, locale) {
  const size = r.page.viewportSize();
  await r.page.setViewportSize({ width: size.width, height: 1400 });
  const style = await row.evaluate((el) => {
    const before = el.style.cssText;
    el.style.cssText = 'display:flex;flex-direction:column;align-items:stretch;gap:8px;width:340px;padding:12px';
    el.scrollIntoView({ block: 'center' });
    return before;
  });
  await save(row, name, locale);
  await row.evaluate((el, css) => (el.style.cssText = css), style);
  await r.page.setViewportSize(size);
}

async function save(target, name, locale) {
  const png = await target.screenshot({ animations: 'disabled' });
  await sharp(png).webp({ quality: 86 }).toFile(resolve(import.meta.dirname, `../public/assets/blog/${post}/${locale}/${name}.webp`));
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
