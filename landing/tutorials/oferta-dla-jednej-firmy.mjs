/** Film and pictures of the post: an offer for one company, hidden from the shop and sent as a link. */
export default {
  data: {
    pl: {
      name: 'Warsztat dla zespołu Zielony Taras', slug: 'warsztat-zielony-taras-k7m2', price: '2400', currency: 'PLN', shop: 'Szkolenia Marty',
      others: [['Szkolenie: prowadzenie spotkań', 'spotkania', 390], ['Warsztat otwarty: planowanie tygodnia', 'planowanie', 290]], note: 'Szkolenie na żywo, 4 godziny',
    },
    en: {
      name: 'Team workshop for Green Terrace', slug: 'team-workshop-green-terrace-k7m2', price: '600', currency: 'USD', shop: 'Marta’s Courses',
      others: [['Course: running meetings', 'meetings', 99], ['Open workshop: planning the week', 'planning', 79]], note: 'A live course, 4 hours',
    },
  },

  async seed(db, { others, note, currency, shop }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null);
    if (named.error) throw named.error;
    const rows = others.map(([name, slug, price]) => ({ name, slug, price, currency, description: note, is_active: true, vat_rate: 23 }));
    const { error } = await db.from('products').insert(rows);
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Firma pyta: ile kosztuje warsztat dla naszego zespołu? Marta ustaliła z firmą Zielony Taras dwa tysiące czterysta złotych i chce tę cenę pokazać tylko jej. Klika Dodaj produkt.',
        en: 'A company asks: how much is a workshop for our team? Marta agreed six hundred dollars with Green Terrace, and that price is for them only. She clicks Add Product.',
      },
      async run(r, { locale, m }) {
        const add = r.page.getByRole('button', { name: m('admin.products.add') }).first();
        // The new product's address preview carries the recording machine; swapped before it is painted.
        await r.page.addInitScript(() => new MutationObserver(() => {
          const dialog = document.querySelector('[role="dialog"]');
          if (!dialog) return;
          const walk = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT);
          for (let node; (node = walk.nextNode()); )
            if (/http:\/\/localhost:\d+/.test(node.data)) node.data = node.data.replace(/http:\/\/localhost:\d+/g, 'https://shop.example.com');
        }).observe(document, { subtree: true, childList: true, characterData: true }));
        await r.go(`/${locale}/dashboard/products`, add);
        await r.page.addStyleTag({ content: '@media (min-width: 700px) { .sf-modal-overlay > div > div { zoom: .7; max-height: 128vh !important } }' });
        await r.click(add, { wide: true });
      },
    },
    {
      say: {
        pl: 'Wpisuje nazwę z nazwą firmy i uzgodnioną cenę. Do adresu dopisuje kilka przypadkowych znaków, żeby nikt go nie zgadł.',
        en: 'She types a name with the company in it and the agreed price, then adds a few random characters to the address.',
      },
      async run(r, { data }) {
        await r.type(r.page.locator('#name'), data.name);
        await r.type(r.page.locator('#price'), data.price);
        await r.type(r.page.locator('#slug'), data.slug);
      },
    },
    {
      say: {
        pl: 'Potem w sekcji Sprzedaż i rozliczenia odznacza Widoczny na stronie sklepu i publikuje.',
        en: 'Under Sales and settlement she unticks Listed on store page and publishes.',
      },
      shot: { name: 'krok-1-ustawienie', alt: { pl: 'Ustawienie produktu z odznaczonym polem Widoczny na stronie sklepu', en: 'Product setting with Listed on store page unticked' } },
      async run(r, { m }) {
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.sales.title') }).first(), { wide: true });
        const listed = r.page.locator('#is_listed');
        await r.click(listed);
        const group = r.page.getByText(m('admin.products.form.sections.groups.visibility'), { exact: true });
        await r.shot(this.shot.name, [group, r.page.locator('#is_active').locator('xpath=..'), listed.locator('xpath=..')], 14, 440);
        const dialog = r.page.getByRole('dialog');
        const publish = dialog.getByRole('button', { name: m('admin.products.form.publish.cta') });
        await r.click(publish, { act: async () => { await publish.click(); await dialog.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'W sklepie są jej stałe szkolenia. Oferty dla Zielonego Tarasu tu nie ma.',
        en: 'Her shop shows her regular courses. The offer for Green Terrace is not there.',
      },
      shot: { name: 'krok-2-sklep', alt: { pl: 'Sklep Marty z jej stałymi szkoleniami, bez oferty dla firmy', en: 'Marta’s shop with her regular courses and no company offer' } },
      async run(r, { locale, data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const cards = data.others.map(([name]) => r.page.getByRole('article').filter({ hasText: name }));
        await r.go(`/${locale}`, cards[0]);
        if (await r.page.getByText(data.name).count()) throw new Error('the hidden offer shows in the shop');
        await r.look(cards[0]);
        const heading = r.page.getByText(locale === 'pl' ? 'Płatne produkty' : 'Paid products', { exact: true });
        await r.shot(this.shot.name, [heading, ...cards], 16, 440);
      },
    },
    {
      say: {
        pl: 'A firma? Otwiera link i widzi swój warsztat z ceną. Kupić może każdy, kto ma link, więc Marta wysyła go tylko tej firmie.',
        en: 'And the company? They open the link and see their workshop and the price. Anyone with the link can buy, so Marta sends it to them only.',
      },
      shot: { name: 'krok-3-strona', alt: { pl: 'Strona zakupu z linku: warsztat dla zespołu za 2400 zł', en: 'Checkout page behind the link: team workshop for $600' } },
      async run(r, { locale, data }) {
        await hideEmptyFrame(r.page);
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${data.slug}`, title);
        const email = r.page.getByPlaceholder('you@example.com').first();
        await email.waitFor();
        await r.look(title);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, email], 60, 440);
      },
    },
  ],
};

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
}
