import { showPayment } from './skad-przychodza-kupujacy.mjs';
import { nameShop, prepareBuyer, payHere, openPurchase } from './sprzedaz-modeli-3d.mjs';

const slug = 'sourdough';
const url = 'https://drive.google.com/uc?export=download&id=sourdough';

export default {
  data: {
    pl: { shop: 'Piekarnia Ewy', name: 'Chleb na zakwasie', file: 'Poradnik w PDF', fileName: 'chleb-na-zakwasie.pdf', currency: 'PLN', presets: [29, 39, 59] },
    en: { shop: 'Eve’s Bakery', name: 'Sourdough Bread', file: 'Baking guide PDF', fileName: 'sourdough-bread.pdf', currency: 'USD', presets: [9, 14, 19] },
  },

  async seed(db, data) {
    await nameShop(db, data);
    const { name, currency, presets, shop, file, fileName } = data;
    const { error } = await db.from('products').insert({
      name, slug, currency, description: shop + ' · ' + file, is_active: true, ...(currency === 'PLN' && { vat_rate: 23 }),
      price: presets[0], allow_custom_price: true, custom_price_min: presets[0], show_price_presets: true, custom_price_presets: presets,
      content_delivery_type: 'content', content_config: { content_items: [
        { id: 'bread', type: 'download_link', title: file, order: 0, is_active: true, config: { download_url: url, file_name: fileName } },
      ] },
    });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Czy mogę sprzedać poradnik za dwadzieścia dziewięć złotych i pozwolić czytelnikom zapłacić więcej? Ewa napisała poradnik o pieczeniu chleba. Zobacz, co widzi Anna, kiedy otwiera link pod przepisem.',
        en: 'Can I sell my book for nine dollars and let readers pay more if they want to? Eve wrote a guide to baking sourdough. Here’s what Anna sees when she opens the link under a recipe.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Trzy kwoty za poradnik i pole na własną cenę', en: 'Three suggested amounts and a field for a custom price' } },
      async run(r, { data, m, locale }) {
        await prepareBuyer(r.page, data.shop);
        const block = r.page.getByRole('heading', { name: m('checkout.customPrice.title') }).locator('..');
        await r.go(`/${locale}/p/${slug}`, block);
        await r.look(r.page.getByRole('heading', { name: data.name }).first());
        await r.look(block);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [block], 12, 440);
      },
    },
    {
      say: {
        pl: 'Ma trzy kwoty do wyboru. Może też wpisać własną. Od roku piecze z Ewą, więc wybiera trzydzieści dziewięć złotych i płaci kartą.',
        en: 'There are three buttons and a space for her own amount. Anna has been baking with Eve for a year. She picks fourteen dollars and pays by card.',
      },
      async run(r, ctx) {
        const block = r.page.getByRole('heading', { name: ctx.m('checkout.customPrice.title') }).locator('..');
        await r.click(block.getByRole('button').filter({ hasText: String(ctx.data.presets[1]) }), { wide: true });
        await payHere(r, ctx);
      },
    },
    {
      say: {
        pl: 'Na maila przychodzi link. Anna go otwiera i pobiera poradnik. Za każdą z tych kwot dostałaby tę samą książkę.',
        en: 'Anna opens the link in her email and downloads the guide. Any of those prices would get her the same book.',
      },
      async run(r, { data, locale }) {
        await openPurchase(r, locale, slug, data.file);
        const context = r.page.context();
        const sample = await context.newPage();
        await sample.setContent(`<h1>${data.name}</h1><p>${data.shop}</p>`);
        const body = await sample.pdf();
        await sample.close();
        await context.route(url, route => route.fulfill({
          contentType: 'application/pdf', body, headers: { 'content-disposition': `attachment; filename="${data.fileName}"` },
        }));
        const link = r.page.locator('a[download]').filter({ hasText: locale === 'pl' ? 'Pobierz' : 'Download' }).first();
        await r.look(link.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]'));
        await r.click(link, { wide: true, act: async () => {
          const [download] = await Promise.all([r.page.waitForEvent('download'), link.click()]);
          const failure = await download.failure();
          if (failure) throw new Error(failure);
        } });
      },
    },
    {
      say: {
        pl: 'A gdzie Ewa sprawdzi, ile dostała? Otwiera Płatności. Obok adresu Anny widzi trzydzieści dziewięć złotych. To dziesięć złotych więcej, niż ustawiła jako minimum.',
        en: 'Where does Eve check the amount? She opens Payments. Next to Anna’s email she sees fourteen dollars, five above her minimum.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Wpłata 39 zł i adres e-mail Anny', en: 'Anna’s email and her $14 payment' } },
      async run(r, { signIn, locale, data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const row = await showPayment(r, locale, 'anna@example.com');
        const email = row.locator('td').filter({ hasText: 'anna@example.com' });
        const amount = row.locator('td').nth(2);
        await amount.getByText(new RegExp('^\\D*' + data.presets[1] + '\\D')).first().waitFor();
        await r.look(email);
        await r.look(amount);
        await r.shot(this.shot.name, [email, amount], 10);
      },
    },
  ],
};
