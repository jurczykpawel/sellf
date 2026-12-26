/** Film and pictures of the post: a "buy me a coffee" product made in the panel, its button on a blog, the support page. */

const clipboard = ['clipboard-read', 'clipboard-write'];

export default {
  data: {
    pl: {
      currency: 'PLN', name: 'Kawa dla Oli', slug: 'kawa-dla-oli', min: '5', presets: ['10', '20', '50'], home: 'https://zielony-ogrod.example.com/',
      about: 'Co tydzień piszę o ogrodzie: o różach, pomidorach i tym, co przetrwa zimę. Kawa pomaga pisać.',
      short: 'Wsparcie dla newslettera o ogrodzie', site: 'Zielony ogród', title: 'Róże przed zimą', text: 'Przed mrozami usypuję przy krzewach kopczyki z ziemi. Jeśli ten tekst Ci pomógł, możesz postawić mi kawę.',
      supporters: [['Marek Nowak', 20], ['Piotr Wiśniewski', 10], ['Tomek Zieliński', 50]],
    },
    en: {
      currency: 'USD', name: 'Coffee for Olivia', slug: 'coffee-for-olivia', min: '2', presets: ['3', '5', '10'], home: 'https://green-garden.example.com/',
      about: 'Every week I write about the garden: roses, tomatoes and what survives the winter. Coffee helps me write.',
      short: 'Support for a gardening newsletter', site: 'Green garden', title: 'Roses before winter', text: 'Before the frost I pile soil around the bushes. If this helped you, you can buy me a coffee.',
      supporters: [['Mark Newman', 5], ['Peter Walker', 3], ['Tom Green', 10]],
    },
  },

  async seed() {},

  steps: [
    {
      say: {
        pl: 'Jak czytelnicy mogą postawić Ci kawę? Ola dodaje produkt i wybiera scenariusz Wpłata.',
        en: 'How can readers buy you a coffee? Olivia adds a product and picks the Donation scenario.',
      },
      async run(r, { locale, m }) {
        await r.page.context().grantPermissions(clipboard);
        await localAddresses(r.page);
        const add = r.page.getByRole('button', { name: /Dodaj produkt|Add Product/i }).first();
        await r.go(`/${locale}/dashboard/products`, add);
        await r.page.addStyleTag({ content: '@media (min-width: 700px) { .sf-modal-overlay > div > div { zoom: .7; max-height: 128vh !important } }' });
        await r.click(add, { wide: true });
        const group = r.page.getByRole('dialog').getByRole('group', { name: m('admin.products.form.scenario.title') });
        await r.click(group.getByRole('button', { name: new RegExp(`^${m('admin.products.form.scenario.options.donation.name')}`) }), { wide: true });
      },
    },
    {
      say: {
        pl: 'Wpisuje nazwę i najniższą kwotę, pięć złotych, a potem propozycje: dziesięć, dwadzieścia i pięćdziesiąt.',
        en: 'She types a name, a minimum of two dollars, and suggestions of three, five and ten.',
      },
      shot: { name: 'krok-1-kwoty', alt: { pl: 'Nazwa „Kawa dla Oli”, cena minimalna 5 i propozycje 10, 20, 50 w formularzu produktu', en: 'The name “Coffee for Olivia”, a minimum price of 2 and suggestions 3, 5, 10 in the product form' } },
      async run(r, { data }) {
        const name = r.page.locator('#name');
        await r.type(name, data.name);
        const min = r.page.locator('#custom_price_min');
        // The fixed note beside the field quotes the dollar minimum in every currency.
        await min.evaluate((el) => el.parentElement.querySelectorAll('span.text-sf-muted').forEach((s) => (s.style.display = 'none')));
        await r.type(min, data.min);
        for (const [i, amount] of data.presets.entries()) await r.type(r.page.locator(`[data-preset-index="${i}"]`), amount);
        const block = min.locator('xpath=ancestor::div[contains(@class,"space-y-2")][1]');
        await r.look(block);
        await r.shot(this.shot.name, [name.locator('..'), block], 10, 440);
      },
    },
    {
      say: {
        pl: 'W sekcji Oferta wybiera ikonę kawy, pisze kilka słów o sobie i publikuje.',
        en: 'In the Offer section she picks the coffee icon, writes a few words about herself and publishes.',
      },
      async run(r, { data, m }) {
        const dialog = r.page.getByRole('dialog');
        await r.click(dialog.getByRole('button', { name: m('admin.products.form.sections.offer.title') }).first(), { wide: true });
        await r.type(r.page.locator('#description'), data.short);
        await r.type(r.page.locator('#long_description'), data.about);
        await r.click(dialog.getByRole('button', { name: /rocket/ }), { wide: true });
        await r.click(dialog.getByText('coffee', { exact: true }), { wide: true });
        const publish = dialog.getByRole('button', { name: /Publikuj|Publish/ });
        await r.click(publish, { act: async () => { await publish.click(); await dialog.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Czas na przycisk. W edycji produktu wybiera styl i klika Skopiuj kod.',
        en: 'Now the button. In the product editor she picks a style and clicks Copy code.',
      },
      async run(r, { data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.click(edit, { wide: true });
        const nav = r.page.getByRole('navigation', { name: m('admin.products.form.sections.nav') });
        await r.click(nav.getByRole('button', { name: new RegExp(`^${m('admin.products.form.sections.sales.title')}`) }), { wide: true });
        await r.click(r.page.getByRole('button', { name: 'Classic yellow' }), { wide: true });
        await r.click(r.page.getByRole('button', { name: m('productForm.badgeGenerator.copyButton') }), { wide: true });
        data.snippet = await r.page.evaluate(() => navigator.clipboard.readText());
      },
    },
    {
      say: {
        pl: 'Wkleja go pod tekstem o różach na swojej stronie. Czytelnik klika żółty przycisk i trafia prosto na stronę wpłat.',
        en: 'She pastes it on her gardening page. A reader clicks it and lands on her support page.',
      },
      shot: { name: 'krok-2-przycisk', alt: { pl: 'Żółty przycisk „Kawa dla Oli” pod tekstem na stronie o ogrodzie', en: 'The yellow “Coffee for Olivia” button under an article on a gardening page' } },
      async run(r, { locale, data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const added = await r.db.from('products').select('id').eq('slug', data.slug).single();
        if (added.error) throw added.error;
        const { error } = await r.db.from('payment_transactions').insert(data.supporters.map(([full_name, amount], i) => ({
          product_id: added.data.id, customer_email: `supporter${i + 1}@example.com`, amount: amount * 100, currency: data.currency, status: 'completed',
          session_id: `cs_test_tip${locale}${i}`, metadata: { full_name }, created_at: new Date(Date.now() - (i + 1) * 3600_000 * 3).toISOString(),
        })));
        if (error) throw error;
        // The default hint of the message field is Polish on the English page too.
        if (locale === 'en') await r.db.from('products').update({ custom_checkout_fields: [{ id: 'message', type: 'textarea', label: { en: 'Say something nice', pl: 'Powiedz coś miłego' }, required: false, max_length: 200, placeholder: 'Thanks for the tips!' }] }).eq('id', added.data.id);
        await r.page.route(`${data.home}**`, (route) => route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: `<!doctype html><html lang="${locale}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#f4f7f1;color:#1f2a1f;font:19px/1.55 Georgia,serif}header{background:#2f5d3a;color:#fff;padding:14px 20px;font-weight:bold}main{max-width:560px;margin:auto;padding:12px 18px 40px}h1{font-size:28px;margin:12px 0}</style></head><body><header>${data.site}</header><main><h1>${data.title}</h1><p>${data.text}</p>${data.snippet}</main></body></html>`,
        }));
        await r.page.goto(data.home);
        const button = r.page.locator('main a');
        await r.look(button);
        await r.shot(this.shot.name, [r.page.locator('header'), r.page.locator('main')], 12, 390);
        const href = await button.getAttribute('href');
        await r.click(button, { act: () => r.page.goto(href, { timeout: 180_000 }), wide: true });
      },
    },
    {
      say: {
        pl: 'Obok kwot widać ostatnich wspierających, samym imieniem, bez nazwisk. Przy kawie pojawia się: Marek postawił kawę.',
        en: 'Next to the amounts are recent supporters, first names only. With coffee it reads: Mark bought a coffee.',
      },
      shot: { name: 'krok-3-mecenasi', alt: { pl: 'Lista „Ostatni mecenasi” z imionami i kwotami wpłat', en: 'The “Recent supporters” list with first names and amounts' } },
      async run(r, { m }) {
        const list = r.page.getByRole('heading', { name: m('tipJar.recentSupporters') }).locator('..');
        await r.arrive(list);
        await r.look(list);
        await r.look(r.page.getByRole('heading', { name: m('checkout.customPrice.title') }).locator('..'));
        await r.look(list);
        await r.shot(this.shot.name, [list], 10, 390);
      },
    },
  ],
};

/** The film runs on localhost; a reader sees the address of their shop. The dialog text and the badge code are both masked. */
async function localAddresses(page) {
  await page.addInitScript(() => {
    const local = /http:\/\/localhost:\d+/g;
    const shop = 'https://shop.example.com';
    const value = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
    Object.defineProperty(HTMLTextAreaElement.prototype, 'value', { ...value, set(v) { value.set.call(this, String(v).replace(local, shop)); } });
    new MutationObserver(() => {
      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog) return;
      const walk = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); )
        if (local.test(node.data)) node.data = node.data.replace(local, shop);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
}
