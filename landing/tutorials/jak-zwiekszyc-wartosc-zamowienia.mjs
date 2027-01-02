/** Film and pictures of the post: how to sell a second product before the buyer pays (an order bump at checkout). */
const slugs = { course: 'photo-course', addon: 'presets' };

export default {
  data: {
    pl: {
      currency: 'PLN',
      course: ['Kurs zdjęć produktowych', 99],
      addon: ['Szablony ustawień', 79],
      bump: { price: '49', title: 'Dodaj szablony ustawień', description: 'Gotowe ustawienia do zdjęć z kursu.' },
    },
    en: {
      currency: 'USD',
      course: ['Product photography course', 29],
      addon: ['Editing presets', 25],
      bump: { price: '15', title: 'Add the editing presets', description: 'Ready-made settings for the photos from the course.' },
    },
  },

  /** Both products exist before the camera starts; the bump is set up on film. */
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
        pl: 'Jak sprzedać drugi produkt, zanim klient zapłaci? Dodaj go w koszyku. Otwórz Order Bumps i kliknij Utwórz Bump.',
        en: 'How do you sell a second product before the buyer pays? Add it at checkout. Open Order Bumps and click Create Bump.',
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
  ],
};
