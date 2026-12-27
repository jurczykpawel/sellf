const grade = (data, n) => data.grade + ' ' + n;
const slug = (data, n) => data.grade.toLowerCase() + '-' + n;
const card = (page, name) => page.getByRole('article').filter({ hasText: name });

export default {
  data: {
    pl: { grade: 'Klasa', names: ['Dodawanie do 10', 'Pierwsze sylaby', 'Mnożenie do 30'], shop: 'Karty Hani', currency: 'PLN', price: 19 },
    en: { grade: 'Grade', names: ['Addition to 10', 'First syllables', 'Multiplication to 30'], shop: 'Hannah’s worksheets', currency: 'USD', price: 5 },
  },
  async seed(db, data) {
    await nameShop(db, data);
    const categories = await db.from('categories').insert([1, 2].map(n => ({ name: grade(data, n), slug: slug(data, n) }))).select('id,slug');
    if (categories.error) throw categories.error;
    const products = await db.from('products').insert(data.names.map((name, i) => ({
      name, slug: 'pdf-' + i, currency: data.currency, price: data.price, is_active: true,
      description: grade(data, i === 2 ? 2 : 1) + ' · PDF',
      content_delivery_type: 'content',
      content_config: { content_items: [{ id: 'pdf', type: 'download_link', title: name, order: 0, is_active: true,
        config: { download_url: 'https://drive.google.com/file/d/1aB2c3D4e5/view', file_name: 'pdf-' + i + '.pdf' } }] },
    }))).select('id,slug');
    if (products.error) throw products.error;
    const { error } = await db.from('product_categories').insert(products.data.map(product => ({
      product_id: product.id,
      category_id: categories.data.find(c => c.slug === slug(data, product.slug === 'pdf-2' ? 2 : 1)).id,
    })));
    if (error) throw error;
  },
  steps: [
    {
      say: {
        pl: 'Jak pokazać rodzicom tylko karty dla pierwszaków? Hania ma w Sellfie dwie kategorie, dla pierwszej i drugiej klasy.',
        en: 'How do I show parents just the first grade worksheets? Hannah already has two categories in Sellf, one for each grade.',
      },
      async run(r, { locale, data }) {
        await r.go('/' + locale + '/dashboard/categories', r.page.getByRole('cell', { name: grade(data, 2), exact: true }));
        await r.look(r.page.getByRole('table').filter({ hasText: grade(data, 1) }));
      },
    },
    {
      say: {
        pl: 'Dodaje trzecią. Wpisuje Klasa trzy i zerka na pole Slug. Widzisz ten myślnik? Tak samo zapisze klasę pierwszą w adresie sklepu.',
        en: 'She adds Grade Three. Look at the slug that appears below the name. She’ll use the same pattern for Grade One in the shop address.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Klasa 3 w polu Nazwa i klasa-3 w polu Slug', en: 'Grade 3 name and grade-3 slug' } },
      async run(r, { m, data }) {
        const button = key => r.page.getByRole('button', { name: m('common.' + key), exact: true });
        await r.click(button('create'));
        const name = r.page.getByLabel(m('common.name'), { exact: true });
        await r.type(name, grade(data, 3));
        const field = r.page.getByLabel(m('admin.categories.slug'), { exact: true });
        if (await field.inputValue() !== slug(data, 3)) throw new Error('Unexpected category slug');
        await r.look(field);
        await r.shot(this.shot.name, [name.locator('..'), field.locator('..')], 16, 440);
        await r.click(button('save'), { act: async () => {
          await button('save').click();
          await field.waitFor({ state: 'detached' });
        }, wide: true });
        await r.look(r.page.getByRole('cell', { name: grade(data, 3), exact: true }));
      },
    },
    {
      say: {
        pl: 'Tak wygląda cały sklep na telefonie. Obok dodawania i sylab jest też mnożenie dla starszych dzieci.',
        en: 'Here’s the full shop on a phone. Parents see multiplication for older children alongside addition and reading.',
      },
      async run(r, { locale, data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        await showAddress(r.page, locale === 'pl' ? 'hania.example' : 'hannah.example');
        await r.go('/' + locale + '/store', card(r.page, data.names[2]));
        await r.arrive(card(r.page, data.names[0]).locator('..'));
      },
    },
    {
      say: {
        pl: 'A teraz spójrz na końcówkę adresu. Po tym linku zostają tylko dwa zestawy dla pierwszaków. Ten adres Hania wkleja do wiadomości dla rodziców.',
        en: 'Now look at the end of the address. This link shows just the two first grade packs. Hannah shares it in the class newsletter.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Dodawanie do 10 i Pierwsze sylaby w sklepie Hani', en: 'Addition to 10 and First syllables in Hannah’s shop' } },
      async run(r, { locale, data }) {
        const cards = data.names.map(name => card(r.page, name));
        await r.go('/' + locale + '/store?category=' + slug(data, 1), cards[0].locator('..'));
        await cards[1].waitFor();
        if (await cards[2].count()) throw new Error('Grade filter did not apply');
        await r.look(cards[0]);
        await r.look(cards[1]);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByText(/^(Płatne produkty|Paid products)$/), ...cards.slice(0, 2)], 14, 440);
      },
    },
    {
      say: {
        pl: 'Mama wybiera dodawanie do dziesięciu. Za zestaw zapłaci dziewiętnaście złotych.',
        en: 'A parent opens Addition to Ten. The worksheet pack costs five dollars.',
      },
      async run(r, { data }) {
        const details = card(r.page, data.names[0]).getByRole('link');
        await r.click(details, { wide: true, act: async () => {
          await details.click();
          await r.page.getByPlaceholder('you@example.com').first().waitFor({ timeout: 120_000 });
          await r.page.getByRole('heading', { name: data.names[0] }).first().evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        } });
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
      },
    },
  ],
};

// Keep a phone-width column inside the recorder’s fixed 800 × 450 frame.
async function showAddress(page, host) {
  await page.addInitScript((shop) => {
    if (window.top !== window || !location.pathname.endsWith('/store')) return;
    const sheet = new CSSStyleSheet();
    const address = `${shop}${location.pathname}${location.search}`;
    sheet.replaceSync(`body { max-width:440px;margin:auto; padding-top: 34px !important } header { top: 34px !important } html::after { content: ${JSON.stringify(address)}; position: fixed; z-index: 2147483647; top: 0; left: 50%; transform: translateX(-50%); width:min(440px,100%); padding: 8px 12px; background: #fde68a; color: #1f2937; font: 600 12px/18px ui-monospace, monospace; white-space: nowrap; overflow: hidden }`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, host);
}

async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}

async function nameShop(db, { shop, currency }) {
  const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
    if (added.error) throw added.error;
  }
}
