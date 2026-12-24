/** Film and pictures of the post: a sale price for the first fifty buyers, the counter, and the regular price after. */
const slug = 'bartek-course';

export default {
  data: {
    pl: { currency: 'PLN', price: 200, sale: 149, name: 'Kurs naprawy rowerów' },
    en: { currency: 'USD', price: 50, sale: 39, name: 'Bike repair course' },
  },

  async seed(db, { currency, price, name }) {
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: name, is_active: true, vat_rate: 23 });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Jak dać niższą cenę pierwszym pięćdziesięciu osobom, bez kodu? Bartek otwiera edycję kursu, a w niej Sprzedaż i rozliczenia. Wpisuje cenę promocyjną, sto czterdzieści dziewięć złotych, i limit pięćdziesięciu sztuk. Potem zapisuje produkt.',
        en: 'How do you give the first fifty buyers a lower price without a code? Barry edits his course and opens Sales and settlement. He types a sale price of thirty nine dollars and a limit of fifty units. Then he saves the product.',
      },
      shot: { name: 'krok-1-pola', alt: { pl: 'Pola Cena promocyjna 149 i Limit ilości 50 w produkcie', en: 'The Sale Price 39 and Quantity Limit 50 fields on the product' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.sales.title') }).first(), { wide: true });
        const sale = r.page.locator('#sale_price');
        const limit = r.page.locator('#sale_quantity_limit');
        await r.type(sale, String(data.sale));
        await r.type(limit, '50');
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        await r.shot(this.shot.name, [sale.locator('xpath=ancestor::div[label][1]'), limit.locator('xpath=ancestor::div[label][1]')], 12, 440);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await r.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Klient otwiera stronę kursu. Widzi przekreśloną zwykłą cenę, nową cenę i informację, ile tańszych sztuk zostało. Nie wpisuje żadnego kodu i płaci kartą.',
        en: 'A buyer opens the course page. They see the regular price crossed out, the new price and how many lower priced units are left. There is no code to type.',
      },
      shot: { name: 'krok-2-strona', alt: { pl: 'Strona kursu z przekreśloną ceną 200 zł, ceną 149 zł i licznikiem sztuk', en: 'The course page with $50 crossed out, $39 and the units left' } },
      async run(r, { locale }) {
        await sold(r.db, 38);
        await r.page.context().clearCookies({ name: /^sb-/ });
        const left = r.page.getByTestId('sale-quantity-remaining');
        await r.go(`/${locale}/p/${slug}`, left);
        await r.look(left);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByRole('heading', { level: 1 }).first(), left], 16, 390);
      },
    },
    {
      say: {
        pl: 'Po pięćdziesiątej sprzedaży ta sama strona sama pokazuje zwykłą cenę, dwieście złotych. Bartek niczego nie wyłącza i nie pilnuje zegarka.',
        en: 'After the fiftieth sale the same page shows the regular price of fifty dollars. Barry switches nothing off and watches no clock.',
      },
      shot: { name: 'krok-3-po-limicie', alt: { pl: 'Strona kursu ze zwykłą ceną 200 zł po wyczerpaniu limitu', en: 'The course page with the regular $50 price after the limit' } },
      async run(r, { locale, data, m }) {
        await sold(r.db, 50);
        // The shop keeps a public product page for 60 s.
        await r.page.waitForTimeout(65_000);
        const name = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${slug}`, name);
        await r.page.getByTestId('sale-quantity-remaining').waitFor({ state: 'detached', timeout: 30_000 });
        const total = r.page.getByText(m('checkout.total'), { exact: true }).last().locator('xpath=ancestor::div[contains(@class,"justify-between")][1]');
        await r.look(total);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [name, total], 16, 390);
      },
    },
  ],
};

/** The counter normally grows with each paid order; the film sets it directly. */
async function sold(db, count) {
  const { error } = await db.from('products').update({ sale_quantity_sold: count }).eq('slug', slug);
  if (error) throw error;
}
