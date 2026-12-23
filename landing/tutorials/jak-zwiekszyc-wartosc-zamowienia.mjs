/** Film and pictures of the post: an order bump at checkout, then a discounted offer after the purchase. */
const slugs = { course: 'photo-course', addon: 'presets', consult: 'photo-review' };

export default {
  data: {
    pl: {
      currency: 'PLN',
      course: ['Kurs zdjęć produktowych', 99],
      addon: ['Szablony ustawień', 79],
      consult: ['Konsultacja zdjęć', 200],
      bump: { price: '49', title: 'Dodaj szablony ustawień', description: 'Gotowe ustawienia do zdjęć z kursu.' },
    },
    en: {
      currency: 'USD',
      course: ['Product photography course', 29],
      addon: ['Editing presets', 25],
      consult: ['Photo review session', 60],
      bump: { price: '15', title: 'Add the editing presets', description: 'Ready-made settings for the photos from the course.' },
    },
  },

  /** The three products exist before the camera starts; the bump and the funnel are set up on film. */
  async seed(db, data) {
    for (const [key, slug] of Object.entries(slugs)) {
      const [name, price] = data[key];
      const { error } = await db.from('products').insert({ name, slug, price, currency: data.currency, description: name, is_active: true, vat_rate: 23 });
      if (error) throw error;
    }
  },

  steps: [
    {
      say: {
        pl: 'Dodatek w koszyku ustawisz w minutę. W panelu otwórz Order Bumps i kliknij Utwórz Bump.',
        en: 'Setting up an order bump takes a minute. In the panel, open Order Bumps and click Create Bump.',
      },
      shot: { name: 'krok-1-lista', alt: { pl: 'Panel Order Bumps z przyciskiem Utwórz Bump', en: 'Order Bumps panel with the Create Bump button' } },
      async run(r, { locale, m }) {
        const create = r.page.getByRole('button', { name: m('admin.orderBumps.create') }).first();
        await r.go(`/${locale}/dashboard/order-bumps`, create);
        const buttons = r.page.getByRole('button', { name: m('admin.orderBumps.create') });
        await r.shot(this.shot.name, [r.page.locator('main h1'), buttons.first(), buttons.last().locator('../..')]);
        await r.click(create, { wide: true });
      },
    },
    {
      say: {
        pl: 'Jako produkt główny wybierz kurs, a jako produkt dodatkowy szablony.',
        en: 'Choose the course as the main product and the presets as the bump product.',
      },
      async run(r) {
        const select = r.page.locator('form select');
        for (const [i, slug] of [slugs.course, slugs.addon].entries()) {
          const id = await r.productId(slug);
          await r.select(select.nth(i), id);
        }
      },
    },
    {
      say: { pl: 'Wpisz tytuł dodatku i krótki opis.', en: 'Type a bump title and a short description.' },
      async run(r, { data }) {
        await r.type(r.page.locator('form input[type="text"]').first(), data.bump.title);
        await r.type(r.page.locator('form textarea'), data.bump.description);
      },
    },
    {
      say: {
        pl: 'Zaznacz specjalną cenę i wpisz czterdzieści dziewięć złotych. Potem zapisz.',
        en: 'Tick the special bump price and enter fifteen dollars. Then save.',
      },
      shot: {
        name: 'krok-2-formularz',
        alt: {
          pl: 'Formularz dodatku: kurs, szablony, tytuł, opis i cena specjalna 49 zł',
          en: 'Order bump form: course, presets, title, description and a special price of $15',
        },
      },
      async run(r, { data, m }) {
        await r.click(r.page.locator('#useCustomPrice'));
        await r.type(r.page.locator('input[name="bump_price"]'), data.bump.price);
        await r.shot(this.shot.name, [r.page.locator('form').locator('..')], 0);
        const save = r.page.getByRole('button', { name: m('admin.orderBumps.form.save') });
        const act = async () => {
          await save.click();
          await save.waitFor({ state: 'detached' });
        };
        await r.click(save, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Tak widzi to kupujący. W koszyku kursu jest sekcja Dodaj do zamówienia, z niższą ceną.',
        en: 'This is what the buyer sees: an Add to your order section on the course checkout, with the lower price.',
      },
      async run(r, { locale, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const heading = r.page.getByRole('heading', { name: m('checkout.addToYourOrder') });
        await r.go(`/${locale}/p/${slugs.course}`, heading);
        await r.look(heading.locator('..'));
      },
    },
    {
      say: {
        pl: 'Jedno kliknięcie dolicza szablony do tej samej płatności.',
        en: 'One click adds the presets to the same payment.',
      },
      shot: {
        name: 'krok-3-koszyk',
        alt: { pl: 'Koszyk kursu z dodanymi szablonami w sekcji Dodaj do zamówienia', en: 'Course checkout with the presets added under Add to your order' },
      },
      async run(r, { m, data }) {
        const section = r.page.getByRole('heading', { name: m('checkout.addToYourOrder') }).locator('..');
        await r.click(section.getByRole('button', { name: data.bump.title }));
        await r.shot(this.shot.name, [section]);
      },
    },
    {
      say: {
        pl: 'Teraz oferta po zakupie. Otwórz edycję kursu, a w niej Sprzedaż i rozliczenia.',
        en: 'Now the post-purchase offer. Edit the course and open Sales and settlement.',
      },
      async run(r, { locale, data, m, signIn }) {
        await signIn();
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.course[0]) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.sales.title') }).first(), { wide: true });
      },
    },
    {
      say: {
        pl: 'W polu Przekieruj do produktu wybierz konsultację.',
        en: 'In Redirect to Product, choose the photo review session.',
      },
      async run(r) {
        await r.select(r.page.locator('#oto-redirect-product'), slugs.consult);
      },
    },
    {
      say: {
        pl: 'Włącz zniżkę czasową: dwadzieścia pięć procent na piętnaście minut. Potem zaktualizuj produkt.',
        en: 'Turn on the time-limited discount: twenty five percent for fifteen minutes. Then update the product.',
      },
      shot: {
        name: 'krok-4-po-zakupie',
        alt: {
          pl: 'Sekcja Po zakupie: konsultacja ze zniżką 25% przez 15 minut',
          en: 'After Purchase section: the review session with a 25% discount for 15 minutes',
        },
      },
      async run(r, { m }) {
        const toggle = r.page.getByRole('checkbox', { name: m('admin.products.form.oto.addDiscount') });
        await r.click(toggle.locator('..'), { act: () => toggle.check({ force: true }) });
        await r.type(r.page.locator('#oto-discount-value'), '25');
        await r.type(r.page.locator('#oto-duration'), '15');
        // The tabs sit right above this section, so its margin comes from the section itself.
        const section = r.page.locator('#oto-redirect-product').locator('xpath=ancestor::div[h4][1]');
        await section.evaluate((el) => (el.style.padding = '16px'));
        await r.shot(this.shot.name, [section], 0);
        await section.evaluate((el) => (el.style.padding = ''));
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        const act = async () => {
          await save.click();
          await save.waitFor({ state: 'detached' });
        };
        await r.click(save, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Po zapłaceniu za kurs kupujący widzi konsultację taniej, a nad formularzem licznik.',
        en: 'After paying for the course, the buyer sees the session at a lower price, with a countdown above the form.',
      },
      shot: {
        name: 'krok-5-licznik',
        alt: { pl: 'Koszyk konsultacji po zakupie kursu, z rabatem i odliczaniem', en: 'Review session checkout after buying the course, with a discount and a countdown' },
      },
      async run(r, { locale, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const countdown = r.page.getByText(m('oto.exclusiveOffer')).locator('xpath=ancestor::div[contains(@class,"rounded")][1]');
        const pay = new RegExp(`^${m('checkout.payButton').split(' ')[0]}`);
        await r.buy(slugs.course, { locale, pay, offer: countdown });
        await r.look(countdown);
        await r.shot(this.shot.name, [countdown, r.page.getByPlaceholder('you@example.com')]);
      },
    },
  ],
};
