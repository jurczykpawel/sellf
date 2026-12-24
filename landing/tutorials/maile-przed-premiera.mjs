/** Film and pictures of the post: a free chapter that collects addresses before the launch. */
const slug = 'free-chapter';
const email = 'anna@example.com';

export default {
  data: {
    pl: {
      currency: 'PLN',
      name: 'Rozdział 1: światło z okna',
      lead: 'Jak ustawić produkt przy oknie',
      text: 'Ustaw stół bokiem do okna. Światło z boku pokaże fakturę, a biała kartka po drugiej stronie rozjaśni cienie.',
    },
    en: {
      currency: 'USD',
      name: 'Chapter 1: window light',
      lead: 'How to place a product by the window',
      text: 'Put the table side-on to the window. Side light shows texture, and a white card opposite softens the shadows.',
    },
  },

  async seed(db, data) {
    const item = { id: 'chapter', type: 'markdown_text', title: data.lead, config: { markdown: data.text }, order: 0, is_active: true };
    const product = { name: data.name, slug, price: 0, currency: data.currency, description: data.lead, is_active: true, vat_rate: 23 };
    const { error } = await db.from('products').insert({ ...product, content_delivery_type: 'content', content_config: { content_items: [item] } });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Jak zebrać maile przed premierą kursu? Daj pierwszy rozdział za darmo, w scenariuszu Darmowy materiał, czyli za zero złotych.',
        en: 'How do you collect emails before a course launch? Give away the first chapter as Free material, priced at zero dollars.',
      },
      shot: {
        name: 'krok-1-cena',
        alt: { pl: 'Wybór „Co sprzedajesz?” ze scenariuszem Darmowy materiał', en: '“What are you selling?” with the Free material scenario' },
      },
      async run(r, { locale, data, m }) {
        const scenario = (key) => m(`admin.products.form.scenario.${key}`);
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: scenario('changeLabel') }), { wide: true });
        const choices = r.page.getByRole('group', { name: scenario('title') });
        const free = choices.getByRole('button', { name: scenario('options.free.name') });
        await r.look(free);
        await r.shot(this.shot.name, [choices], 14, 440);
        await r.click(choices.getByRole('button', { name: scenario('cancel') }));
      },
    },
    {
      say: {
        pl: 'W sekcji Co dostaje klient dodaj treść rozdziału.',
        en: 'In What the buyer gets, add the content of the chapter.',
      },
      shot: {
        name: 'krok-2-tresc',
        alt: { pl: 'Treść rozdziału w sekcji Co dostaje klient', en: 'The chapter content in What the buyer gets' },
      },
      async run(r, { data, m }) {
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.delivery.title') }).first(), { wide: true });
        const text = r.page.getByRole('dialog').locator('textarea[id^="content_url_"]');
        const title = r.page.getByRole('dialog').locator(`input[value="${data.lead}"]`);
        await r.look(text);
        await r.shot(this.shot.name, [title, text], 14, 440);
      },
    },
    {
      say: {
        pl: 'Na stronie produktu odwiedzający wpisuje swój adres i klika Wyślij magiczny link.',
        en: 'On the product page the visitor types an email address and clicks Send Magic Link.',
      },
      shot: {
        name: 'krok-3-formularz',
        alt: { pl: 'Strona darmowego rozdziału z polem adresu i przyciskiem magicznego linku', en: 'Free chapter page with an email field and the magic link button' },
      },
      async run(r, { locale, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const field = r.page.locator('#email');
        await r.go(`/${locale}/p/${slug}`, field);
        await r.type(field, email);
        const send = r.page.getByRole('button', { name: m('productView.sendMagicLink') });
        await r.shot(this.shot.name, [field.locator('xpath=ancestor::form[1]/..')], 8, 440);
        const act = async () => {
          await send.click();
          await r.page.getByText(m('productView.checkEmailForMagicLink')).waitFor({ timeout: 60_000 });
        };
        await r.click(send, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Po kliknięciu linku w wiadomości od razu czyta rozdział, a Ty masz działający adres na dzień premiery.',
        en: 'One click on the link in the message opens the chapter, and you have a working address for launch day.',
      },
      shot: {
        name: 'krok-4-rozdzial',
        alt: { pl: 'Otwarty darmowy rozdział po wejściu z linku', en: 'The free chapter open after following the link' },
      },
      async run(r, { data, m }) {
        // The stack of the film has its own mailbox; the helper reads the address when it is imported.
        process.env.MAILPIT_URL = 'http://127.0.0.1:45624';
        const { waitForEmail, extractMagicLink, openMagicLink } = await import('../../admin-panel/tests/helpers/mailpit.ts');
        const mail = await waitForEmail(email, { timeout: 60_000 });
        await openMagicLink(r.page, extractMagicLink(mail.HTML));
        const open = r.page.getByText(m('paymentStatus.openPurchase'), { exact: true });
        await r.arrive(open);
        const chapter = r.page.getByText(data.text);
        const act = async () => {
          await open.click();
          await chapter.waitFor({ timeout: 120_000 });
        };
        await r.click(open, { act, wide: true });
        await r.look(chapter);
        const card = chapter.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        await r.shot(this.shot.name, [card], 14, 440);
      },
    },
    {
      say: {
        pl: 'Nie ma hasła do wymyślania. Każdy adres na liście potwierdziło kliknięcie, więc w dniu premiery masz do kogo napisać.',
        en: 'There is no password to invent. Every address on your list was confirmed with a click, so on launch day you have people to write to.',
      },
      async run(r, { data }) {
        await r.look(r.page.getByRole('heading', { name: data.name }).first());
      },
    },
  ],
};
