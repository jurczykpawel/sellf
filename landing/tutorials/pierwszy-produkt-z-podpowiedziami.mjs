/** Film and pictures of the post: the first digital product, from "Add Product" through "What are you selling?" to the buyer's page. */
const link = 'https://drive.google.com/file/d/1aB2c3D4e5/view';

export default {
  data: {
    pl: { price: '39', name: 'E-book z przepisami Kasi', item: 'E-book w PDF' },
    en: { price: '12', name: 'Kate’s recipe e-book', item: 'E-book (PDF)' },
  },

  async seed() {},

  steps: [
    {
      say: {
        pl: 'Od czego zacząć, dodając pierwszy produkt cyfrowy do sklepu? Przygotuj nazwę, cenę i link do pliku. Potem kliknij Dodaj produkt.',
        en: 'Where do you start when you add your first digital product to a shop? Get a name, a price and a link to the file. Then click Add Product.',
      },
      async run(r, { locale }) {
        const add = r.page.getByRole('button', { name: /Dodaj produkt|Add Product/i }).first();
        // The new product's address preview carries the recording machine; swapped before it is painted.
        await r.page.addInitScript(() => new MutationObserver(() => {
          const dialog = document.querySelector('[role="dialog"]');
          if (!dialog) return;
          const walk = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT);
          for (let node; (node = walk.nextNode()); )
            if (/http:\/\/localhost:\d+/.test(node.data)) node.data = node.data.replace(/http:\/\/localhost:\d+/g, 'https://shop.example.com');
        }).observe(document, { subtree: true, childList: true, characterData: true }));
        await r.go(`/${locale}/dashboard/products`, add);
        // In a 450 px high film the dialog would leave a strip for the six choices; a smaller dialog shows them whole.
        await r.page.addStyleTag({ content: '@media (min-width: 700px) { .sf-modal-overlay > div > div { zoom: .7; max-height: 128vh !important } }' });
        await r.click(add, { wide: true });
      },
    },
    {
      say: {
        pl: 'Formularz pyta: co sprzedajesz? Kasia sprzedaje e-book, więc klika Materiał do pobrania lub kurs, a pola ustawiają się same.',
        en: 'The form asks: what are you selling? Kate sells an e-book, so she clicks Download or course, and the fields set themselves.',
      },
      shot: { name: 'krok-1-wybor', alt: { pl: 'Pytanie „Co sprzedajesz?” i sześć wyborów w formularzu nowego produktu', en: 'The question “What are you selling?” with six choices in the new product form' } },
      async run(r, { m }) {
        const group = r.page.getByRole('dialog').getByRole('group', { name: m('admin.products.form.scenario.title') });
        await r.look(group);
        await r.shot(this.shot.name, [group], 12, 440);
        await r.click(group.getByRole('button', { name: new RegExp(`^${m('admin.products.form.scenario.options.download.name')}`) }), { wide: true });
      },
    },
    {
      say: {
        pl: 'Wpisuje nazwę i cenę, trzydzieści dziewięć złotych. W sekcji Co dostaje klient wkleja link, a zdanie Kupujący otrzyma od razu się zmienia.',
        en: 'She types the name and the price, twelve dollars. Under What the buyer gets she pastes the link, and the Buyer gets line changes right away.',
      },
      async run(r, { data, m }) {
        await r.type(r.page.locator('#name'), data.name);
        await r.type(r.page.locator('#price'), data.price);
        const summary = r.page.locator('[data-buyer-summary]');
        await r.look(summary);
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.delivery.title') }).first(), { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.addContentItem') }));
        await r.select(r.page.getByRole('combobox', { name: m('admin.products.form.contentType') }), 'download_link');
        await r.type(r.page.getByPlaceholder(m('admin.products.form.title'), { exact: true }).last(), data.item);
        const url = r.page.locator('#content_url_0');
        await r.type(url, link);
        await url.blur();
        await r.look(summary);
      },
    },
    {
      say: {
        pl: 'Zmieniła zdanie? Gdy kliknie inny wybór, najpierw zobaczy listę zmian. Nic się nie zmienia bez jej zgody.',
        en: 'Changed her mind? When she clicks another choice, she first sees a list of changes. Nothing changes without her yes.',
      },
      shot: { name: 'krok-2-zmiany', alt: { pl: 'Lista zmian przed przełączeniem na darmowy materiał, z przyciskami „Tak, zmień” i „Nie zmieniaj”', en: 'The list of changes before switching to free material, with the “Yes, switch” and “Don’t switch” buttons' } },
      async run(r, { m }) {
        const S = (key) => m(`admin.products.form.scenario.${key}`);
        await r.click(r.page.getByRole('button', { name: S('changeLabel') }));
        await r.click(r.page.getByRole('button', { name: new RegExp(`^${S('options.free.name')}`) }), { wide: true });
        const preview = r.page.getByRole('region', { name: S('confirm.title').replace('{name}', S('options.free.name')) });
        await r.look(preview);
        await r.shot(this.shot.name, [preview], 8, 440);
        await r.click(preview.getByRole('button', { name: S('confirm.cancel') }), { wide: true });
      },
    },
    {
      say: {
        pl: 'Kasia publikuje i sprawdza stronę oczami klienta. Jest nazwa, cena i płatność, więc można kupować.',
        en: 'Kate publishes and checks the page as her buyer sees it. The name, the price and the payment are there, ready to buy.',
      },
      async run(r, { locale, data }) {
        const dialog = r.page.getByRole('dialog');
        const publish = dialog.getByRole('button', { name: /Publikuj|Publish/ });
        await r.click(publish, { act: async () => { await publish.click(); await dialog.waitFor({ state: 'detached' }); }, wide: true });
        const { data: product, error } = await r.db.from('products').select('slug').eq('name', data.name).single();
        if (error) throw error;
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        const heading = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${product.slug}`, heading);
        await r.look(heading);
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
