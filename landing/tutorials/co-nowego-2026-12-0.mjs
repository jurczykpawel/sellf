/** Film and pictures of the post: a new product starts from "What are you selling?", an event gets a date and the buyer sees its page. */
// Always ahead of the day of recording.
const day = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
const section = (r, m) => r.page.getByRole('region', { name: m('events.title') });
const field = (scope, label) => scope.getByLabel(label, { exact: true });

export default {
  data: {
    pl: { name: 'Warsztaty ceramiczne', price: '180', currency: 'PLN', zone: 'Europe/Warsaw', title: 'Kubek na kole', venue: 'Pracownia Igi' },
    en: { name: 'Pottery workshop', price: '45', currency: 'USD', zone: 'America/New_York', title: 'Throw your first mug', venue: 'Isla’s studio' },
  },

  async seed() {},

  steps: [
    {
      say: {
        pl: 'Iga chce przyjmować zapisy na warsztaty z ceramiki. Klika Dodaj produkt, a na pytanie Co sprzedajesz? wybiera Wydarzenie. Formularz od razu przygotowuje pola na termin i miejsca.',
        en: 'Isla wants sign-ups for a pottery workshop. She clicks Add Product, and to the question What are you selling? she answers Event. The form gets the date and seat fields ready.',
      },
      shot: { name: 'krok-1-wybor', alt: { pl: 'Pytanie „Co sprzedajesz?” i sześć wyborów w formularzu nowego produktu', en: 'The question “What are you selling?” with six choices in the new product form' } },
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
        await r.page.addStyleTag({ content: '@media (min-width: 700px) { .sf-modal-overlay > div > div { zoom: .7; height: 128vh !important; max-height: none !important } }' });
        await r.click(add, { wide: true });
        const group = r.page.getByRole('dialog').getByRole('group', { name: m('admin.products.form.scenario.title') });
        await r.look(group);
        await r.shot(this.shot.name, [group], 12, 440);
        await r.click(group.getByRole('button', { name: new RegExp(`^${m('admin.products.form.scenario.options.event.name')}`) }), { wide: true });
      },
    },
    {
      say: {
        pl: 'Wpisuje nazwę i cenę, sto osiemdziesiąt złotych. W sekcji Terminy i miejsca dodaje termin, godziny, adres pracowni i dwanaście miejsc.',
        en: 'She types the name and the price, forty five dollars. Under Dates and seats she adds a date, the hours, the studio and twelve seats.',
      },
      shot: { name: 'krok-2-termin', alt: { pl: 'Termin warsztatów: początek, koniec, strefa czasowa, tytuł, miejsce i 12 miejsc', en: 'Workshop date: start, end, time zone, title, venue and 12 seats' } },
      async run(r, { data, m }) {
        await r.type(r.page.locator('#name'), data.name);
        await r.type(r.page.locator('#price'), data.price);
        await r.select(r.page.locator('#currency'), data.currency);
        const add = r.page.getByRole('button', { name: m('events.addSession'), exact: true });
        if (!(await add.isVisible())) await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.schedule.title') }).first(), { wide: true });
        await r.click(add, { wide: true });
        const region = section(r, m);
        // The zone first: changing it later moves the hours already entered.
        await field(region, m('events.timezone')).fill(data.zone);
        for (const [key, value] of [['starts_at', `${day}T17:00`], ['ends_at', `${day}T20:00`]]) {
          const input = field(region, m(`events.${key}`));
          await r.click(input, { act: () => input.fill(value) });
        }
        await field(region, m('events.titleField')).fill(data.title);
        await field(region, m('events.venue')).fill(data.venue);
        await r.type(field(region, m('events.capacity')), '12');
        const tierPrice = r.page.getByRole('group', { name: `${m('events.tier')} 1`, exact: true }).getByLabel(m('events.price'), { exact: true });
        if ((await tierPrice.count()) && !(await tierPrice.inputValue())) await r.type(tierPrice, data.price);
        const keys = ['starts_at', 'ends_at', 'timezone', 'titleField', 'venue', 'capacity'];
        await r.shot(this.shot.name, keys.map((key) => field(region, m(`events.${key}`)).locator('xpath=..')), 14, 440);
      },
    },
    {
      say: {
        pl: 'Klika Publikuj i otwiera stronę, którą zobaczy klient. Jest termin warsztatów, cena i można się od razu zapisać.',
        en: 'She clicks Publish and opens the page her buyers will see. The workshop date and the price are there, ready for sign-ups. All that is left is to share the link.',
      },
      shot: { name: 'krok-3-strona', alt: { pl: 'Strona warsztatów ceramicznych z terminem do wyboru', en: 'The pottery workshop page with a date to choose' } },
      async run(r, { locale, data }) {
        const dialog = r.page.getByRole('dialog');
        const publish = dialog.getByRole('button', { name: /Publikuj|Publish/ });
        await r.click(publish, { act: async () => { await publish.click(); await dialog.waitFor({ state: 'detached' }); }, wide: true });
        const { data: product, error } = await r.db.from('products').select('slug').eq('name', data.name).single();
        if (error) throw error;
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        const sessions = r.page.getByTestId('event-sessions');
        await r.go(`/${locale}/p/${product.slug}`, sessions);
        await r.look(sessions);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.name }).first(), sessions], 24, 440);
      },
    },
    {
      say: {
        pl: 'To jedna z nowości Sellfa dwa tysiące dwadzieścia sześć, dwanaście: dodając produkt, zaczynasz od pytania, co sprzedajesz.',
        en: 'That is one of the changes in Sellf 2026.12: you start a new product by saying what you sell.',
      },
      async run(r) {
        await r.page.waitForTimeout(500);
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
