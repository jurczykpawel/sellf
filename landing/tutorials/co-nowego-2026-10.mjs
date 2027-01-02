/** Film and picture of the October releases post: a seller finds an old order by the start of the buyer's email. */
const catalog = {
  pl: { shop: 'Pracownia Leny', currency: 'PLN', products: [['poradnik-akwareli', 'Poradnik akwareli', 49], ['wzory-pocztowek', 'Wzory pocztówek', 29], ['kurs-kaligrafii', 'Kurs kaligrafii', 89]], buyer: 'marta.wilk@example.com', search: 'marta' },
  en: { shop: 'Laura’s Studio', currency: 'USD', products: [['watercolor-guide', 'Watercolor guide', 15], ['postcard-designs', 'Postcard designs', 9], ['calligraphy-course', 'Calligraphy course', 25]], buyer: 'emma.reed@example.com', search: 'emma' },
};
const others = ['anna', 'jola', 'piotr', 'kuba', 'ola', 'tomek', 'ewa', 'adam', 'zuza', 'bartek', 'hania', 'igor', 'julia', 'maks', 'nina'];

export default {
  // Vertical cut: the narrator names the amount, the date and the address, not the status.
  columns: { payments: [2, 3, 5] },
  data: catalog,

  async seed(db, { shop, currency, products, buyer }) {
    await db.from('shop_config').update({ shop_name: shop, default_currency: currency }).not('id', 'is', null).throwOnError();
    const { data: rows } = await db.from('products').insert(products.map(([slug, name, price]) => (
      { slug, name, price, currency, description: name, is_active: true }
    ))).select('id, slug, price').throwOnError();
    const bySlug = products.map(([slug]) => rows.find((row) => row.slug === slug));
    const day = 24 * 60 * 60 * 1000;
    const sale = (email, product, daysAgo, i) => ({
      product_id: product.id, customer_email: email, amount: product.price * 100, currency, status: 'completed',
      session_id: `cs_live_${currency}_${i}`, created_at: new Date(Date.now() - daysAgo * day).toISOString(),
    });
    // Orders from different days; the buyer's order is a couple of months old, beyond the first page of "recent" ones.
    const sales = others.map((name, i) => sale(`${name}@example.com`, bySlug[i % 3], 2 + i * 5, i));
    sales.push(sale(buyer, bySlug[0], 68, others.length));
    await db.from('payment_transactions').insert(sales).throwOnError();
  },

  steps: [
    {
      say: {
        pl: 'Marta pisze do Leny: kupiłam u Ciebie jakiś czas temu i nie pamiętam, z jakiego maila. Lena otwiera Płatności, żeby to sprawdzić.',
        en: 'Emma writes to Laura: I bought something from you a while ago and I do not remember which email I used. Laura opens Payments.',
      },
      async run(r, { locale, m }) {
        const search = r.page.locator('#payment-search-filter');
        await r.go(`/${locale}/dashboard/payments`, search);
        await r.look(r.page.getByRole('heading', { level: 1 }).first());
      },
    },
    {
      say: {
        pl: 'W polu Zakres dat wybiera Ostatnie 90 dni, a w polu Szukaj wpisuje początek adresu, marta. Lista przeszukuje całą historię sklepu i od razu się zawęża.',
        en: 'Under Date Range she picks Last 90 days, and in Search she types the start of the address, emma. The list searches the whole history and narrows down at once.',
      },
      async run(r, { data }) {
        await r.select(r.page.locator('#payment-date-range-filter'), '90');
        await r.type(r.page.locator('#payment-search-filter'), data.search);
        await r.page.getByText(data.buyer).first().waitFor();
        await r.page.getByText('anna@example.com').waitFor({ state: 'hidden' });
        await r.look(r.page.getByText(data.buyer).first());
      },
    },
    {
      say: {
        pl: 'Widzi zamówienie Marty: kwotę, datę i pełny adres. Odpisuje Marcie, na który adres kupiła, i sprawa jest załatwiona. To jedna z nowości październikowych wydań. Resztę opisujemy w tym wpisie.',
        en: 'She sees Emma’s order: the amount, the date and the full address. She writes back which address Emma used. It is one of the new things in the October releases. You will find the other changes further down in this post.',
      },
      shot: { name: 'szukaj', alt: { pl: 'Płatności z filtrem Ostatnie 90 dni, adresem w polu Szukaj i jednym zamówieniem', en: 'Payments filtered to the last 90 days, an address in the Search field and one order' } },
      async run(r, { data, m }) {
        const row = r.page.getByRole('row').filter({ hasText: data.buyer }).first();
        await r.look(row);
        // The table scrolls sideways, so the picture ends at the date cell and the screen is wide enough to hold it.
        const cells = row.getByRole('cell');
        await r.shot(this.shot.name, [r.page.locator('#payment-date-range-filter'), r.page.locator('#payment-search-filter'), cells.nth(0), cells.nth(4)], 24, 1300);
      },
    },
  ],
};
