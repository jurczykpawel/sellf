/** Film and pictures of the post: selling an e-book (a download link on the product, then what the buyer gets). */
import { resolve } from 'node:path';
import sharp from 'sharp';

const slug = 'ebook';
const buyer = 'anna@example.com';
const link = 'https://drive.google.com/file/d/1aB2c3D4e5/view';

export default {
  data: {
    pl: { currency: 'PLN', price: 49, name: 'E-book: szablony ofert', item: 'E-book w PDF' },
    en: { currency: 'USD', price: 19, name: 'E-book: proposal templates', item: 'E-book (PDF)' },
  },

  async seed(db, { currency, price, name }) {
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: name, is_active: true, vat_rate: 23 });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Masz e-booka w PDF i własną stronę. Jak go sprzedać, żeby klient dostał plik od razu po zapłacie? Otwórz produkt, a w nim Co dostaje klient.',
        en: 'You have a PDF e-book and your own website. How do you sell it, so the buyer gets the file right after paying? Edit the product and open What the buyer gets.',
      },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.delivery.title') }).first(), { wide: true });
      },
    },
    {
      say: {
        pl: 'Plik trzymasz na swoim dysku w chmurze. Dodaj link do pobrania, wpisz tytuł i wklej adres. Potem zaktualizuj produkt.',
        en: 'The file stays on your cloud drive. Add a download link, type a title and paste the address. Then update the product.',
      },
      shot: {
        name: 'krok-1-plik',
        alt: { pl: 'Element treści w produkcie: link do pobrania', en: 'Content item of a product: a download link' },
      },
      async run(r, { locale, data, m }) {
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.addContentItem') }));
        const type = r.page.getByRole('combobox', { name: m('admin.products.form.contentType') });
        await r.select(type, 'download_link');
        const title = r.page.getByPlaceholder(m('admin.products.form.title'), { exact: true }).last();
        await r.type(title, data.item);
        const url = r.page.locator('#content_url_0');
        await r.type(url, link);
        await url.blur();
        await shootStacked(r, this.shot.name, type.locator('..'), locale);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        const act = async () => {
          await save.click();
          await save.waitFor({ state: 'detached' });
        };
        await r.click(save, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Klientka płaci kartą na stronie produktu. Pieniądze idą na Twoje konto Stripe, a ona dostaje na e-mail link logowania.',
        en: 'The buyer pays by card on the product page. The money goes to your Stripe account, and they get a sign-in link by email.',
      },
      async run(r, { locale, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        const pay = new RegExp(`^${m('checkout.payButton').split(' ')[0]}`);
        await r.buy(slug, { locale, pay, offer: sent });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Po zalogowaniu widzi swojego e-booka z przyciskiem Pobierz. Zakup zostaje też w zakładce Moje produkty.',
        en: 'Once signed in, they see the e-book with a Download button. The purchase also stays under My Products.',
      },
      shot: {
        name: 'krok-2-pobierz',
        alt: { pl: 'Strona kupionego e-booka z przyciskiem Pobierz', en: 'The purchased e-book page with a Download button' },
      },
      async run(r, { locale, m }) {
        await signInBuyer(r, buyer);
        const download = r.page.getByText(m('digitalContent.download'), { exact: true });
        await r.go(`/${locale}/p/${slug}`, download);
        const card = download.locator('xpath=ancestor::div[contains(@class,"rounded")][1]');
        await r.look(card);
        // A phone-wide window: the card and its button stay large in the text.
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
  // A taller window, so the whole stacked row fits the dialog's scroll area.
  const size = r.page.viewportSize();
  await r.page.setViewportSize({ width: size.width, height: 1400 });
  const style = await row.evaluate((el) => {
    const before = el.style.cssText;
    el.style.cssText = 'display:flex;flex-direction:column;align-items:stretch;gap:8px;width:340px;padding:12px';
    // Centred, so the dialog's sticky footer does not cover the last field.
    el.scrollIntoView({ block: 'center' });
    return before;
  });
  await save(row, name, locale);
  await row.evaluate((el, css) => (el.style.cssText = css), style);
  await r.page.setViewportSize(size);
}

async function save(target, name, locale) {
  const png = await target.screenshot({ animations: 'disabled' });
  await sharp(png).webp({ quality: 86 }).toFile(resolve(import.meta.dirname, `../public/assets/blog/sprzedaz-plikow-i-ebookow/${locale}/${name}.webp`));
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
