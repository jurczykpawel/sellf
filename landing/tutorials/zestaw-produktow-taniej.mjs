/** Film and pictures of the post: three e-books put into a bundle, the buyer's view of it, and their products. */
const slugs = ['bread', 'sourdough', 'rolls'];

export default {
  data: {
    pl: { currency: 'PLN', price: 129, bundle: 'Trzy e-booki o pieczeniu', buyer: 'ola@example.com', books: [['Domowy chleb', 49, '🍞'], ['Zakwas krok po kroku', 59, '🥖'], ['Bułki na śniadanie', 69, '🥐']] },
    en: { currency: 'USD', price: 33, bundle: 'Three baking e-books', buyer: 'olivia@example.com', books: [['Homemade bread', 12, '🍞'], ['Sourdough step by step', 15, '🥖'], ['Breakfast rolls', 18, '🥐']] },
  },

  async seed(db, { currency, books, buyer }) {
    const { error } = await db.from('products').insert(books.map(([name, price, icon], i) => ({
      name, price, icon, slug: slugs[i], currency, description: name, is_active: true, vat_rate: 23, content_delivery_type: 'content',
      content_config: { content_items: [{ id: 'text', type: 'markdown_text', title: name, config: { markdown: name }, order: 0, is_active: true }] },
    })));
    if (error) throw error;
    const user = await db.auth.admin.createUser({ email: buyer, email_confirm: true });
    if (user.error) throw user.error;
  },

  steps: [
    {
      say: {
        pl: 'Jak sprzedać trzy e-booki razem i pokazać klientowi, ile oszczędza? Magda ma już e-booki w sklepie. Otwiera Produkty i klika Nowy zestaw. Wpisuje nazwę i cenę, sto dwadzieścia dziewięć złotych.',
        en: 'How do you sell three e-books together and show buyers what they save? Megan already has the e-books in her shop. She opens Products, clicks New bundle and types a name and the price, thirty three dollars.',
      },
      async run(r, { locale, data, m }) {
        const create = r.page.locator(`button[title="${m('admin.products.addBundle')}"]`);
        // The new product's address preview carries the recording machine; swapped before it is painted.
        await r.page.addInitScript(() => new MutationObserver(() => {
          const dialog = document.querySelector('[role="dialog"]');
          if (!dialog) return;
          const walk = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT);
          for (let node; (node = walk.nextNode()); )
            if (/http:\/\/localhost:\d+/.test(node.data)) node.data = node.data.replace(/http:\/\/localhost:\d+/g, 'https://shop.example.com');
        }).observe(document, { subtree: true, childList: true, characterData: true }));
        await r.go(`/${locale}/dashboard/products`, create);
        await r.click(create, { wide: true });
        const dialog = r.page.getByRole('dialog');
        await r.type(dialog.locator('input#name'), data.bundle);
        await r.type(dialog.locator('input#price'), String(data.price));
        await dialog.locator('[data-checklist-key="price"][data-checklist-ok="true"]').waitFor();
        const next = dialog.getByRole('button', { name: m('admin.products.form.wizard.continueSetup') });
        await r.click(next, { wide: true });
      },
    },
    {
      say: {
        pl: 'W składnikach zestawu dodaje po kolei trzy e-booki. Pod listą od razu widzi, ile klient oszczędza w porównaniu z zakupem osobno. Potem publikuje zestaw.',
        en: 'Under bundle components she adds the three e-books one by one. Below the list she sees right away what a buyer saves compared with buying them separately. Then she publishes the bundle.',
      },
      shot: { name: 'krok-1-skladniki', alt: { pl: 'Trzy e-booki w składnikach zestawu i oszczędność 48,00 zł pod listą', en: 'Three e-books as bundle components with a $12.00 saving below the list' } },
      async run(r, { data, m }) {
        const dialog = r.page.getByRole('dialog');
        // The dialog's fixed height leaves the list and the saving almost no room on the film's low screen.
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { height: auto !important; max-height: none !important }' });
        const picker = dialog.getByRole('region', { name: m('admin.products.form.bundle.addLabel'), exact: true });
        const search = picker.getByRole('searchbox');
        for (const [name] of data.books) {
          await r.click(search);
          await search.fill(name);
          await r.click(picker.getByRole('button', { name: m('orderedPicker.add').replace('{name}', name), exact: true }));
        }
        const saving = dialog.getByText(new RegExp(m('admin.products.form.bundle.savings').split(' {')[0]));
        const list = picker.locator('[data-reorder-list]');
        await r.look(list);
        await r.look(saving);
        await r.shot(this.shot.name, [list, saving.locator('xpath=..')], 12, 440);
        const publish = dialog.getByRole('button', { name: m('admin.products.form.publish.cta') });
        await r.click(publish, { act: async () => { await publish.click(); await dialog.waitFor({ state: 'detached', timeout: 60_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Klient na stronie zestawu widzi listę trzech e-booków, przekreślone sto siedemdziesiąt siedem złotych i oszczędność czterdzieści osiem złotych. Płaci raz.',
        en: 'On the bundle page a buyer sees the three e-books, forty five dollars crossed out and a saving of twelve dollars. They pay once.',
      },
      shot: { name: 'krok-2-strona', alt: { pl: 'Strona zestawu: lista trzech e-booków, przekreślone 177 zł i oszczędność 48 zł', en: 'The bundle page: three e-books, $45 crossed out and a $12 saving' } },
      async run(r, { locale, data }) {
        const { data: bundle, error } = await r.db.from('products').select('id,slug').eq('name', data.bundle).single();
        if (error) throw error;
        data.bundleRow = bundle;
        await r.page.context().clearCookies({ name: /^sb-/ });
        const contents = r.page.getByTestId('bundle-contents-preview');
        await r.go(`/${locale}/p/${bundle.slug}`, contents);
        await r.look(r.page.getByTestId('bundle-savings'));
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [contents], 16, 390);
      },
    },
    {
      say: {
        pl: 'Po zakupie klient otwiera Moje produkty i ma tam zestaw oraz wszystkie trzy e-booki, więc może od razu zacząć piec.',
        en: 'After the purchase the buyer opens My Products and finds the bundle and all three e-books there, ready to start baking.',
      },
      shot: { name: 'krok-3-moje-produkty', alt: { pl: 'Moje produkty klienta: zestaw i trzy e-booki', en: 'The buyer’s My Products page: the bundle and three e-books' } },
      async run(r, { locale, data }) {
        await buy(r.db, data);
        await signInBuyer(r, data.buyer);
        const titles = [data.bundle, ...data.books.map(([name]) => name)].map((name) => r.page.getByRole('heading', { name, exact: true }));
        await r.go(`/${locale}/my-products`, titles[0]);
        for (const title of titles.slice(1)) await r.look(title);
        await r.shot(this.shot.name, titles.map((title) => title.locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]')), 8, 800);
      },
    },
  ],
};

/** The same call the Stripe webhook makes when a card payment for the bundle succeeds. */
async function buy(db, { buyer, price, currency, bundleRow }) {
  const { data: id, error: lookup } = await db.rpc('find_user_id_by_email', { p_email: buyer });
  if (lookup || !id) throw lookup ?? new Error(`no account for ${buyer}`);
  const hex = () => crypto.randomUUID().replaceAll('-', '');
  const { data, error } = await db.rpc('process_stripe_payment_completion_with_bump', {
    session_id_param: `cs_${hex()}`, product_id_param: bundleRow.id, customer_email_param: buyer, amount_total: price * 100,
    currency_param: currency.toLowerCase(), stripe_payment_intent_id: `pi_${hex()}`, user_id_param: id,
    bump_product_ids_param: null, coupon_id_param: null, amount_subtotal_param: price * 100,
  });
  if (error || !data?.success) throw error ?? new Error(`purchase failed: ${JSON.stringify(data)}`);
}

/** The buyer's account has no password; the film gives it one instead of opening the mail. */
async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await setAuthSession(r.page, email, password);
}
