/** Film and pictures of the release post: the sale counter is full, the seller resets it and buyers see the lower price again. */
import { prepareGuest } from './alternatywa-dla-payhip.mjs';

export default {
  data: {
    pl: { slug: 'kurs-szydelkowania', currency: 'PLN', price: 200, sale: 149, shop: 'Pracownia Marty', name: 'Kurs szydełkowania' },
    en: { slug: 'crochet-course', currency: 'USD', price: 50, sale: 39, shop: 'Martha’s Crochet', name: 'Crochet course' },
  },

  async seed(db, { slug, currency, price, sale, shop, name }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
    const { error } = await db.from('products').insert({
      name, slug, price, currency, description: `${shop}.`, is_active: true, ...(currency === 'PLN' && { vat_rate: 23 }),
      sale_price: sale, sale_quantity_limit: 50, sale_quantity_sold: 50,
    });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Marta sprzedała pięćdziesiąt kursów szydełkowania po sto czterdzieści dziewięć złotych. Promocja się skończyła i strona kursu pokazuje zwykłą cenę, dwieście złotych.',
        en: 'Martha sold fifty crochet courses for thirty nine dollars. The sale is over, and the course page now shows the regular price of fifty dollars.',
      },
      async run(r, { locale, data }) {
        await prepareGuest(r.page, data);
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${data.slug}`, title);
        await r.look(title);
      },
    },
    {
      say: {
        pl: 'Marta chce powtórzyć promocję. Otwiera kurs, a w nim Sprzedaż i rozliczenia. W polu Sprzedane po cenie promocyjnej widzi pięćdziesiąt na pięćdziesiąt.',
        en: 'Martha wants to run the sale again. She edits the course and opens Sales and settlement. Under Sold at Sale Price she sees fifty out of fifty.',
      },
      shot: { name: 'krok-1-licznik', alt: { pl: 'Pole Sprzedane po cenie promocyjnej z wynikiem 50 na 50 i przyciskiem Wyzeruj licznik', en: 'The Sold at Sale Price field showing 50 of 50 with a Reset counter button' } },
      async run(r, { locale, data, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.page.addStyleTag({ content: '@media (min-width: 700px) { .sf-modal-overlay > div > div { zoom: .7; max-height: 128vh !important } }' });
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.sales.title') }).first(), { wide: true });
        const block = counter(r, m);
        await r.look(block);
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        await r.shot(this.shot.name, [block], 12, 440);
      },
    },
    {
      say: {
        pl: 'Klika Wyzeruj licznik i potwierdza. Licznik pokazuje zero, a limit pięćdziesięciu sztuk liczy się od nowa.',
        en: 'She clicks Reset counter and confirms. The counter shows zero, and the limit of fifty units starts again.',
      },
      shot: { name: 'krok-2-wyzerowany', alt: { pl: 'Komunikat o wyzerowaniu licznika promocji', en: 'Message confirming that the sale counter was reset' } },
      async run(r, { m }) {
        const reset = r.page.getByRole('button', { name: m('admin.products.form.resetSaleCounter'), exact: true });
        const done = r.page.getByText(m('admin.products.form.resetSaleCounterDone'), { exact: true });
        r.page.once('dialog', (dialog) => dialog.accept());
        await r.click(reset, { act: async () => { await reset.click(); await done.waitFor({ timeout: 60_000 }); }, wide: true });
        await r.look(done);
        await r.shot(this.shot.name, [counter(r, m), done], 12, 440);
      },
    },
    {
      say: {
        pl: 'Klient otwiera stronę kursu i znów widzi sto czterdzieści dziewięć złotych oraz informację, że zostało pięćdziesiąt sztuk w tej cenie. Marta niczego więcej nie ustawia.',
        en: 'A buyer opens the course page, sees thirty nine dollars again and a note that fifty units are left. Martha sets nothing else.',
      },
      shot: { name: 'krok-3-znowu-promocja', alt: { pl: 'Strona kursu z przekreśloną ceną 200 zł, ceną 149 zł i 50 sztukami w tej cenie', en: 'Course page with $50 crossed out, $39 and 50 units left at this price' } },
      async run(r, { locale, data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        // The shop keeps a public product page for 60 s.
        await r.page.waitForTimeout(65_000);
        const left = r.page.getByTestId('sale-quantity-remaining');
        await r.go(`/${locale}/p/${data.slug}`, left);
        await r.look(left);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByRole('heading', { level: 1 }).first(), left], 16, 390);
      },
    },
  ],
};

/** The block with the number sold, the limit and the reset button. */
const counter = (r, m) => r.page.getByText(m('admin.products.form.saleQuantitySoldLabel'), { exact: true }).locator('xpath=..');
