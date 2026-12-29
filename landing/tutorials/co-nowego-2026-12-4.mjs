/** Film and pictures of the release post: a text material written in the panel, then read by a buyer. */
import { editProduct, nameShop, saveProduct, section } from './alternatywa-dla-kajabi.mjs';

export default {
  data: {
    pl: {
      shop: 'Pracownia Beaty', slug: 'zakwas-od-zera', name: 'Zakwas od zera', currency: 'PLN', price: 69, buyer: 'marta@example.org',
      title: 'Karmienie zakwasu', text: '## Co tydzień\n\n1. Odlej połowę zakwasu.\n2. Dodaj 50 g mąki i 50 g wody.\n3. Zostaw na blacie na 4 godziny.',
    },
    en: {
      shop: 'Grace’s Kitchen', slug: 'sourdough-from-scratch', name: 'Sourdough from scratch', currency: 'USD', price: 19, buyer: 'lily@example.org',
      title: 'Feeding your starter', text: '## Every week\n\n1. Discard half of the starter.\n2. Add 50 g of flour and 50 g of water.\n3. Leave it on the counter for 4 hours.',
    },
  },

  async seed(db, { shop, slug, name, currency, price, buyer }) {
    await nameShop(db, shop);
    const product = await db.from('products').insert({
      name, slug, price, currency, is_active: true, icon: '🍞', description: `${shop}. ${name}.`, ...(currency === 'PLN' && { vat_rate: 23 }),
      content_delivery_type: 'content', content_config: { content_items: [] },
    }).select('id').single();
    if (product.error) throw product.error;
    const user = await db.auth.admin.createUser({ email: buyer, email_confirm: true });
    if (user.error) throw user.error;
    await db.from('user_product_access').insert({ user_id: user.data.user.id, product_id: product.data.id }).throwOnError();
  },

  steps: [
    {
      say: {
        pl: 'Beata sprzedaje kurs chleba na zakwasie i chce dać kupującym krótką instrukcję. Otwiera produkt, w sekcji Co dostaje klient klika Dodaj element treści i wybiera Tekst (Markdown).',
        en: 'Grace sells a sourdough course and wants to give buyers a short guide. She opens the product, and under What the buyer gets she clicks Add Content Item and picks Text (Markdown).',
      },
      async run(r, ctx) {
        const { m } = ctx;
        await editProduct(r, ctx);
        await section(r, m, 'delivery');
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.addContentItem') }));
        const item = r.page.getByTestId('content-item').last();
        await r.select(item.getByRole('combobox', { name: m('admin.products.form.contentType') }), 'markdown_text');
      },
    },
    {
      say: {
        pl: 'Wpisuje tytuł i kilka zdań, od razu widzi pod spodem podgląd, a potem klika Aktualizuj produkt.',
        en: 'She types a title and a few sentences, sees a preview at once, then clicks Update Product.',
      },
      shot: { name: 'tekst-w-panelu', alt: { pl: 'Element treści z rodzajem Tekst (Markdown), tytułem, treścią i podglądem', en: 'A content item of type Text (Markdown) with a title, text and preview' } },
      async run(r, { data, m }) {
        const item = r.page.getByTestId('content-item').last();
        await r.type(item.getByPlaceholder(m('admin.products.form.title'), { exact: true }), data.title);
        const field = item.getByRole('textbox', { name: m('admin.products.form.markdownContent') });
        await field.fill(data.text);
        await r.look(item.getByTestId('markdown-preview'));
        await r.shot(this.shot.name, [item], 8, 440);
        await saveProduct(r, m);
      },
    },
    {
      say: {
        pl: 'Marta kupiła kurs. Otwiera jego stronę i czyta instrukcję na ekranie, bez pobierania pliku. Zajrzy do niej przy każdym karmieniu zakwasu.',
        en: 'Lily bought the course. She opens its page and reads the guide on screen, with nothing to download. It is there every time she feeds her starter.',
      },
      shot: { name: 'instrukcja-u-klienta', alt: { pl: 'Strona produktu kupującej z instrukcją karmienia zakwasu', en: 'The buyer’s product page with the sourdough feeding guide' } },
      async run(r, { locale, data }) {
        await signInBuyer(r, data.buyer);
        const step = r.page.getByText(data.text.split('\n')[2].replace('1. ', ''));
        await r.go(`/${locale}/p/${data.slug}`, step);
        await r.look(step);
        await r.shot(this.shot.name, [r.page.getByText(data.title).first(), step.locator('xpath=ancestor::ol[1]')], 24, 440);
      },
    },
    {
      say: {
        pl: 'To jedna z nowości z grudniowych wydań Sellfa. Resztę, od zestawów po zgodę, opisujemy w tym wpisie.',
        en: 'That is one of the new things in the December releases. The rest, from bundles to consent, is in this post.',
      },
      async run(r, { data }) {
        await r.look(r.page.getByText(data.title).first());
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
  await r.page.context().clearCookies({ name: /^sb-/ });
  await setAuthSession(r.page, email, password);
}
