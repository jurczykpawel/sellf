export async function setupShop(db, { shop, currency }) {
  const values = { shop_name: shop, default_currency: currency, tax_mode: 'local', is_vat_exempt: false, vat_exempt_note: null };
  const named = await db.from('shop_config').update(values).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const { error } = await db.from('shop_config').insert(values);
    if (error) throw error;
  }
}

export async function preparePage(page, shop) {
  await page.addInitScript((name) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display:none !important }');
    // The buyer's pages in the width of a phone.
    if (/^(\/\w+)?\/(p|checkout)\//.test(location.pathname)) sheet.insertRule('body { max-width:440px; margin:auto }');
    document.adoptedStyleSheets = [sheet];
    new MutationObserver(() => {
      if (!document.body) return;
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) {
        if (/^(test mode|sandbox|tryb testowy|środowisko testowe)$/i.test(node.data.trim())) node.parentElement.style.visibility = 'hidden';
        if (/ sandbox$/i.test(node.data.trim())) node.data = name;
        if (/http:\/\/localhost:\d+/.test(node.data)) node.data = node.data.replace(/http:\/\/localhost:\d+/g, 'https://shop.example.com');
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, shop);
}

export default {
  data: {
    pl: { shop: 'Kuchnia Oli', name: 'Przepisy Oli', slug: 'przepisy-oli', price: '49', currency: 'PLN', note: 'art. 113 ust. 1 ustawy o VAT' },
    en: { shop: 'Emma’s Kitchen', name: 'Emma’s recipes', slug: 'emmas-recipes', price: '15', currency: 'EUR', note: 'Small business VAT exemption' },
  },
  seed: setupShop,
  steps: [
    {
      say: {
        pl: 'Jak sprzedać e-book za czterdzieści dziewięć złotych, żeby sklep nie doliczył VAT-u? Ola korzysta ze zwolnienia. W ustawieniach otwiera Płatności, zaznacza zwolnienie sklepu i wpisuje podstawę.',
        en: 'How do I sell a recipe book for fifteen euros without adding VAT at checkout? Emma qualifies for a small business exemption. Under Payments she ticks the box for her shop and types in the reason.',
      },
      shot: { name: 'sklep', alt: { pl: 'Zwolnienie sklepu i podstawa', en: 'Shop exemption and basis' } },
      async run(r, { locale, data }) {
        const page = r.page;
        await preparePage(page, data.shop);
        const tab = page.getByRole('button', { name: /^(Płatności|Payments)$/ }).first();
        await r.go(`/${locale}/dashboard/settings`, tab);
        await r.click(tab, { wide: true });
        const box = page.locator('#shop-vat-exempt');
        const note = page.locator('#vat-exempt-note');
        // The panel ticks the box only once the shop is saved, so `check()` would give up too early.
        await r.click(box, { act: async () => { await box.click(); await page.locator('#shop-vat-exempt:checked:enabled').waitFor(); } });
        await r.type(note, data.note);
        await note.blur();
        await page.locator('#vat-exempt-note:enabled').waitFor();
        await r.look(note);
        await r.shot(this.shot.name, [box.locator('..'), note], 6, 440);
      },
    },
    {
      say: {
        pl: 'Teraz dodaje książkę z przepisami. Spójrz obok ceny. Zwolnienie jest już zaznaczone, a pod spodem masz ten sam przepis. W starszych produktach musisz zaznaczyć zwolnienie osobno.',
        en: 'Now she adds the book. Look beside the price. The box is already ticked and the reason is there too. You’ll need to update older books individually.',
      },
      shot: { name: 'produkt', alt: { pl: 'Cena i zwolnienie nowego produktu', en: 'New product price and exemption' } },
      async run(r, { locale, data, m }) {
        const page = r.page;
        const add = page.getByRole('button', { name: m('admin.products.add') }).first();
        await r.go(`/${locale}/dashboard/products`, add);
        await page.addStyleTag({ content: '@media (min-width:700px){.sf-modal-overlay > div > div { zoom:.7; height:128vh !important; max-height:none !important }}' });
        await r.click(add, { wide: true });
        const note = page.locator('#vat_exempt_note');
        await r.type(page.locator('#name'), data.name);
        await r.type(page.locator('#slug'), data.slug);
        const price = page.locator('#price');
        await r.type(price, data.price);
        // The tax row shows up once the product has a price.
        await note.waitFor();
        if (await note.inputValue() !== data.note || !await page.locator('#vat_exempt').isChecked()) throw new Error('Missing product exemption');
        if (await page.locator('#currency').inputValue() !== data.currency) await r.select(page.locator('#currency'), data.currency);
        await r.look(note);
        await r.shot(this.shot.name, [price, page.locator('label[for="vat_exempt"]'), note], 6, 440);
        const dialog = page.getByRole('dialog');
        const publish = dialog.getByRole('button', { name: m('admin.products.form.publish.cta') });
        await r.click(publish, { act: async () => { await publish.click(); await dialog.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'A co widzi klientka na telefonie? W kasie ma do zapłaty dokładnie czterdzieści dziewięć złotych. Obok kwoty widzi informację o zwolnieniu, a w nawiasie jego podstawę. Na fakturę wpisujesz ją osobno w ustawieniach faktur.',
        en: 'What does the buyer see on her phone? The total is still fifteen euros. Right beside it she can see why there’s no VAT. Enter the wording for invoices separately under Invoicing.',
      },
      shot: { name: 'kasa', alt: { pl: 'Kwota i podstawa zwolnienia w kasie', en: 'Total and exemption at checkout' } },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const total = r.page.getByTestId('order-summary-total').first();
        await r.go(`/${locale}/checkout/${data.slug}`, total);
        const row = total.locator('..');
        await row.getByText(`${m('checkout.vatExempt')} (${data.note})`, { exact: true }).waitFor();
        await r.look(r.page.getByRole('heading', { name: data.name }).first());
        await r.look(row);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [row], 8, 390);
      },
    },
  ],
};
