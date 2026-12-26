/** Film and pictures of the post: the third way, a small shop of files, from the storefront to the buyer's download. */
import { resolve } from 'node:path';
import sharp from 'sharp';

const slug = 'warm-presets';
const buyer = 'anna@example.com';
const link = 'https://drive.google.com/file/d/1aB2c3D4e5/view';

export default {
  data: {
    pl: { name: 'Presety: ciepłe światło', others: ['Presety: miasto nocą', 'Szablony na relacje'], note: 'Plik ZIP do pobrania po zakupie' },
    en: { name: 'Presets: warm light', others: ['Presets: city at night', 'Story templates'], note: 'A ZIP file to download after purchase' },
  },

  async seed(db, { name, others, note }) {
    const rows = [name, ...others].map((title, i) => ({
      name: title, slug: i ? `pack-${i}` : slug, price: 15, currency: 'USD', description: note, is_active: true, vat_rate: 23,
      content_delivery_type: 'content',
      content_config: { content_items: [{ id: 'file', type: 'download_link', title: 'ZIP', order: 0, is_active: true, config: { download_url: link, file_name: 'presets.zip' } }] },
    }));
    const { error } = await db.from('products').insert(rows);
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Gumroad czy Payhip? Jest też trzecia droga, bez prowizji: własny sklep w Sellfie, z Twoimi paczkami na jednej stronie.',
        en: 'Gumroad or Payhip? There is a third way with no commission: your own shop in Sellf, with your packs on one page.',
      },
      shot: {
        name: 'krok-1-sklep',
        alt: { pl: 'Sklep z trzema plikami w Sellfie', en: 'A Sellf shop with three files' },
      },
      async run(r, { locale, data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const card = (n) => r.page.getByRole('article').filter({ hasText: n });
        await r.go(`/${locale}`, card(data.name));
        await r.look(card(data.name));
        const cards = [data.name, ...data.others].map(card);
        const group = r.page.getByText(locale === 'pl' ? 'Płatne produkty' : 'Paid products', { exact: true });
        await r.shot(this.shot.name, [group, ...cards], 16, 440);
      },
    },
    {
      say: {
        pl: 'Klientka wybiera paczkę i widzi, że kosztuje piętnaście dolarów.',
        en: 'The buyer picks a pack and sees that it costs fifteen dollars.',
      },
      async run(r, { data }) {
        const details = r.page.getByRole('article').filter({ hasText: data.name }).getByRole('link');
        const field = r.page.getByPlaceholder('you@example.com');
        await r.click(details, { act: async () => { await details.click(); await field.first().waitFor({ timeout: 120_000 });
          // The name and the price, not the empty picture above them.
          await r.page.getByRole('heading', { name: data.name }).first().evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' })); }, wide: true });
        await r.look(r.page.getByRole('heading', { name: data.name }).first());
      },
    },
    {
      say: {
        pl: 'Płaci kartą, bez zakładania konta, a pieniądze idą na Twoje konto Stripe. Na e-mail dostaje link logowania.',
        en: 'She pays by card, without creating an account first, and the money goes to your Stripe account. She gets a sign-in link by email.',
      },
      async run(r, { locale, m }) {
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(slug, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: sent });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Potem pobiera plik i wraca po niego, kiedy chce, bo zakup zostaje w Moich produktach. Sellf nie bierze prowizji od sprzedaży. Osobno płacisz Stripe za obsługę karty i kilka dolarów miesięcznie za serwer.',
        en: 'Then she downloads the file and can come back for it whenever she likes, because the purchase stays under My Products. Sellf takes no commission on the sale. You pay Stripe for card processing and a few dollars a month for a server.',
      },
      shot: {
        name: 'krok-2-pobierz',
        alt: { pl: 'Kupiona paczka z przyciskiem Pobierz', en: 'The purchased pack with a Download button' },
      },
      async run(r, { locale, m }) {
        await signInBuyer(r, buyer);
        const download = r.page.getByText(m('digitalContent.download'), { exact: true });
        await r.go(`/${locale}/p/${slug}`, download);
        const card = download.locator('xpath=ancestor::div[contains(@class,"rounded")][1]');
        await r.look(card);
        const size = r.page.viewportSize();
        await r.page.setViewportSize({ width: 390, height: 800 });
        await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await r.page.waitForTimeout(1000);
        const png = await card.screenshot({ animations: 'disabled' });
        await sharp(png).webp({ quality: 86 }).toFile(resolve(import.meta.dirname, `../public/assets/blog/gumroad-czy-payhip/${locale}/${this.shot.name}.webp`));
        await r.page.setViewportSize(size);
      },
    },
  ],
};

/** The buyer's account has no password; the film gives it one instead of opening the mail. */
async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await setAuthSession(r.page, email, password);
}
