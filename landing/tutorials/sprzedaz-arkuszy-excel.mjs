const slug = 'quotes';
const email = 'anna@example.com';
const password = 'example-password-2';
const file = version => `https://drive.google.com/uc?export=download&id=quote${version}`;

export default {
  data: {
    pl: { name: 'Wycena zleceń', shop: 'Sklep Bartka', price: 49, currency: 'PLN' },
    en: { name: 'Job quote calculator', shop: 'Ben’s store', price: 15, currency: 'USD' },
  },

  async seed(db, { name, shop, price, currency }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
    const item = {
      id: 'quote', type: 'download_link', title: name + ' 1.0', order: 0,
      is_active: true, config: { download_url: file(10) },
    };
    const product = await db.from('products').insert({
      name, slug, price, currency, description: shop, is_active: true,
      content_delivery_type: 'content', content_config: { content_items: [item] },
    }).select('id').single();
    if (product.error) throw product.error;
    const buyer = await db.auth.admin.createUser({ email, password, email_confirm: true });
    if (buyer.error) throw buyer.error;
    const access = await db.from('user_product_access').insert({
      user_id: buyer.data.user.id, product_id: product.data.id,
    });
    if (access.error) throw access.error;
  },

  steps: [
    {
      say: {
        pl: 'Jak dać poprawiony arkusz komuś, kto już za niego zapłacił? Anna kupiła u Bartka wycenę zleceń za czterdzieści dziewięć złotych. Na stronie zakupu widzi wersję jeden zero.',
        en: 'How do I get a corrected spreadsheet to someone who already paid for it? Anna bought Ben’s job quote calculator for fifteen dollars. Her purchase page shows version one point zero.',
      },
      async run(r, context) {
        await showPurchase(r, context, '1.0', file(10));
      },
    },
    {
      say: {
        pl: 'Bartek poprawił formułę, która liczy, ile puszek farby trzeba kupić. Otwiera ten sam produkt w Sellfie i sprawdza, co dostaje klient.',
        en: 'Ben fixed the formula that tells painters how many cans of paint to buy. He opens the original product in Sellf and checks what the buyer gets.',
      },
      async run(r, { locale, signIn, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.delivery.title') }).first(), { wide: true });
      },
    },
    {
      say: {
        pl: 'Zmienia numer wersji w tytule na jeden jeden. Wkleja link do poprawionego pliku i klika Aktualizuj produkt.',
        en: 'He changes the title to version one point one, pastes the new file link and clicks Update Product.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Wycena zleceń 1.1 i nowy adres pliku', en: 'Job quote calculator 1.1 and the new file URL' } },
      async run(r, { data, m }) {
        const item = r.page.getByTestId('content-item');
        const title = item.getByPlaceholder(m('admin.products.form.title'), { exact: true });
        const url = item.locator('#content_url_0');
        await r.type(title, data.name + ' 1.1');
        await r.type(url, file(11));
        await url.blur();
        const row = title.locator('..');
        const previous = await row.evaluate(el => {
          const css = el.style.cssText;
          el.style.cssText = 'display:grid;grid-template-columns:1fr;gap:6px';
          return css;
        });
        await r.shot(this.shot.name, [item], 12, 440);
        await row.evaluate((el, css) => el.style.cssText = css, previous);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await save.click({ trial: true });
        await r.click(save, { wide: true, act: async () => {
          await save.click();
          await save.waitFor({ state: 'detached' });
        } });
      },
    },
    {
      say: {
        pl: 'Anna odświeża stronę swojego zakupu. Pod przyciskiem Pobierz ma już poprawiony arkusz. Za tę wersję nie płaci drugi raz.',
        en: 'Anna refreshes her purchase page. The Download button now gives her the corrected workbook at no extra charge.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Wycena zleceń 1.1 z przyciskiem Pobierz', en: 'Job quote calculator 1.1 with the Download button' } },
      async run(r, context) {
        const card = await showPurchase(r, context, '1.1', file(11));
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [card], 12, 440);
      },
    },
  ],
};

async function showPurchase(r, { locale, data, m }, version, address) {
  const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  await r.page.context().clearCookies({ name: /^sb-/ });
  await setAuthSession(r.page, email, password);
  const title = r.page.getByText(data.name + ' ' + version, { exact: true });
  await r.go(`/${locale}/p/${slug}`, title);
  const card = title.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
  const link = card.getByRole('link', { name: m('digitalContent.download'), exact: true });
  if (await link.getAttribute('href') !== address) throw new Error('Unexpected workbook link');
  await r.look(r.page.getByRole('heading', { name: data.name }).first());
  await r.look(card);
  return card;
}
