/** Film and pictures of the post: a seller words the name and description the way buyers search, checks the listing, and finds the product address on the shop's sitemap. */
import { seedShop, prepareGuest } from './alternatywa-dla-payhip.mjs';

export default {
  data: {
    pl: { shop: 'Sklep Zosi', slug: 'obiady-na-tydzien', oldName: 'E-book z obiadami', oldText: 'Obiady.', name: 'Obiady na cały tydzień. E-book z przepisami', text: 'Siedem obiadów na cały tydzień z listą zakupów. E-book w PDF dla dwóch osób.', currency: 'PLN', price: 39, origin: 'https://sklep-zosi.example.com' },
    en: { shop: 'Sophie’s Kitchen', slug: 'week-of-dinners', oldName: 'Dinner e-book', oldText: 'Dinners.', name: 'A week of dinners: recipe e-book', text: 'Seven dinners for a whole week with a shopping list. A PDF e-book for two people.', currency: 'USD', price: 10, origin: 'https://sophies-kitchen.example.com' },
  },

  async seed(db, data) {
    await seedShop(db, { ...data, name: data.oldName, note: data.oldText });
  },

  steps: [
    {
      say: {
        pl: 'Zosia sprzedaje e-book z obiadami na cały tydzień i chce, żeby znalazł go Google. W edycji produktu pisze nazwę słowami, których szuka klient, a w polu Opis dopisuje, co jest w środku.',
        en: 'Sophie sells a recipe e-book with a week of dinners and wants Google to find it. In the product editor she writes the name in the words buyers search for, and in Description what is inside.',
      },
      shot: { name: 'nazwa-i-opis', alt: { pl: 'Opis e-booka w edycji produktu', en: 'The e-book’s description in the product editor' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.oldName), exact: true }).first();
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        const section = (key) => r.page.getByRole('button', { name: m(`admin.products.form.sections.${key}.title`) }).first();
        const name = r.page.locator('#name');
        await r.type(name, data.name);
        await r.click(section('offer'), { wide: true });
        const text = r.page.locator('#description');
        await r.type(text, data.text);
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        await r.shot(this.shot.name, [text.locator('xpath=..')], 16, 440);
      },
    },
    {
      say: {
        pl: 'W Sprzedaż i rozliczenia sprawdza, czy włączone jest Widoczny na stronie sklepu, i klika Aktualizuj produkt.',
        en: 'In Sales and settlement she checks that Listed on store page is on, then clicks Update Product.',
      },
      shot: { name: 'widoczny', alt: { pl: 'Zaznaczone pole Widoczny na stronie sklepu', en: 'Listed on store page box ticked' } },
      async run(r, { m }) {
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.sales.title') }).first(), { wide: true });
        const listed = r.page.locator('#is_listed');
        if (!(await listed.isChecked())) throw new Error('the product is not listed');
        const row = listed.locator('xpath=..');
        await r.look(row);
        await r.shot(this.shot.name, [r.page.locator('#is_active').locator('xpath=..'), row], 16, 440);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await r.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Tak widzi to klient. Ta nazwa i ten opis to tytuł i tekst strony, które dostaje Google.',
        en: 'This is what the buyer sees. The name and the description are the title and text of the page that Google gets.',
      },
      async run(r, { locale, data }) {
        await prepareGuest(r.page, data);
        const title = r.page.getByRole('heading', { name: data.name }).first();
        // The shop keeps a public product page for up to 60 s.
        await r.page.waitForTimeout(61_000);
        await r.go(`/${locale}/p/${data.slug}`, title);
        await r.look(title);
      },
    },
    {
      say: {
        pl: 'Na liście stron sklepu jest już adres tego e-booka. Adres listy zgłaszasz raz w Google Search Console. Kiedy produkt się pokaże, decyduje Google.',
        en: 'The list of shop pages already has the address of this e-book. You submit the address of the list once in Google Search Console. When it shows up is Google’s decision.',
      },
      shot: { name: 'adres-na-liscie', alt: { pl: 'Adres e-booka na liście stron sklepu', en: 'The e-book’s address on the shop’s list of pages' } },
      async run(r, { locale, data }) {
        const path = locale === 'pl' ? `/pl/p/${data.slug}` : `/p/${data.slug}`;
        // The browser draws XML with page links as run-on text, so the shop's own answer is shown as text, one tag per line, on the sample address.
        await r.page.route('**/sitemaps/*.xml', async (route) => {
          const response = await route.fetch();
          const body = (await response.text()).replaceAll('><', '>\n<').replaceAll(new URL(response.url()).origin, data.origin);
          const lines = body.split('\n').map((line) => `<div${line === `<loc>${data.origin}${path}</loc>` ? ' id="product" style="width:max-content;max-width:100%;background:#fff3b0"' : ''}>${line.replaceAll('<', '&lt;')}</div>`);
          await route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<body style="margin:24px;font:14px/1.7 ui-monospace,monospace;background:#fff;color:#111;word-break:break-all">${lines.join('')}</body>` });
        });
        await r.page.goto('/sitemaps/00000000-0000-0000-0000-000000000000.xml');
        const line = r.page.locator('#product');
        await line.waitFor({ timeout: 60_000 });
        await r.look(line);
        await r.shot(this.shot.name, [line], 12, 440);
        await r.look(line);
      },
    },
  ],
};
