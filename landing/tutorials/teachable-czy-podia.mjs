/** Film and picture of the post: the third way, one recorded course sold in Sellf, from the product to the buyer's shelf. */
import { resolve } from 'node:path';
import sharp from 'sharp';

const slug = 'sketching';
const buyer = 'anna@example.com';

export default {
  data: {
    pl: { currency: 'PLN', price: 199, name: 'Kurs rysunku: pierwsze szkice' },
    en: { currency: 'USD', price: 49, name: 'Drawing course: first sketches' },
  },

  async seed(db, { currency, price, name }) {
    const item = { id: 'lesson-1', type: 'video_embed', title: name, order: 0, is_active: true, config: { embed_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' } };
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: name, is_active: true, vat_rate: 23,
      content_delivery_type: 'content', content_config: { content_items: [item] } });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Teachable czy Podia dla pierwszego kursu? Jest też trzecia droga, bez abonamentu. W Sellfie kurs z nagraniami to jeden produkt z ceną.',
        en: 'Teachable or Podia for your first course? There is a third way, without a subscription. In Sellf a course of recordings is one product with a price.',
      },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.look(edit.locator('xpath=ancestor::tr[1]'));
      },
    },
    {
      say: {
        pl: 'Kursantka widzi go na Twojej stronie: nazwę, cenę i miejsce na e-mail.',
        en: 'The student sees it on your page: the name, the price and a field for their email.',
      },
      async run(r, { locale }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const field = r.page.getByPlaceholder('you@example.com');
        await r.go(`/${locale}/p/${slug}`, field);
        await r.look(field.first());
      },
    },
    {
      say: {
        pl: 'Płaci kartą, a pieniądze idą na Twoje konto Stripe. Sellf nie bierze prowizji od sprzedaży. Osobno płacisz Stripe za obsługę karty i kilka dolarów miesięcznie za serwer.',
        en: 'They pay by card, and the money goes to your Stripe account. Sellf takes no commission on the sale. You pay Stripe for card processing and a few dollars a month for a server.',
      },
      async run(r, { locale, m }) {
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(slug, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: sent });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Po zalogowaniu kurs czeka w Moich produktach. Jeśli potrzebujesz postępu, quizów albo certyfikatów, wybierz platformę kursową.',
        en: 'Once signed in, they find the course under My Products. If you need progress tracking, quizzes or certificates, choose a course platform.',
      },
      shot: { name: 'krok-1-moje-produkty', alt: { pl: 'Kupiony kurs na liście Moje produkty', en: 'The purchased course under My Products' } },
      async run(r, { locale, data }) {
        await signInBuyer(r, buyer);
        const title = r.page.getByRole('heading', { name: data.name });
        await r.go(`/${locale}/my-products`, title);
        const card = title.locator('xpath=ancestor::div[contains(@class,"rounded")][1]');
        await r.look(card);
        const size = r.page.viewportSize();
        await r.page.setViewportSize({ width: 390, height: 900 });
        await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await r.page.waitForTimeout(1000);
        const png = await card.screenshot({ animations: 'disabled' });
        await sharp(png).webp({ quality: 86 }).toFile(resolve(import.meta.dirname, `../public/assets/blog/teachable-czy-podia/${locale}/${this.shot.name}.webp`));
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
