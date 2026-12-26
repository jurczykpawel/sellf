/** Film and pictures of the post: what to offer right after payment (a discounted product with a countdown). */
const slugs = { course: 'photo-course', consult: 'photo-review' };

export default {
  data: {
    pl: { currency: 'PLN', course: ['Kurs zdjęć produktowych', 99], consult: ['Konsultacja zdjęć', 200], total: '150,00' },
    en: { currency: 'USD', course: ['Product photography course', 29], consult: ['Photo review session', 60], total: '45.00' },
  },

  /** Both products exist before the camera starts; the offer is set up on film. */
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
        pl: 'Co zaproponować klientowi zaraz po płatności? Na przykład konsultację taniej. Otwórz edycję kursu, a w niej Sprzedaż i rozliczenia.',
        en: 'What do you offer a customer right after payment? For example, a review session for less. Edit the course and open Sales and settlement.',
      },
      async run(r, { locale, data, m }) {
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
        name: 'krok-1-po-zakupie',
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
        await r.shot(this.shot.name, [section], 0, 440);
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
        name: 'krok-2-licznik',
        alt: { pl: 'Koszyk konsultacji po zakupie kursu, z rabatem i odliczaniem', en: 'Review session checkout after buying the course, with a discount and a countdown' },
      },
      async run(r, { locale, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const countdown = r.page.getByText(m('oto.exclusiveOffer')).locator('xpath=ancestor::div[contains(@class,"rounded")][1]');
        const pay = new RegExp(`^${m('checkout.payButton').split(' ')[0]}`);
        await r.buy(slugs.course, { locale, pay, offer: countdown });
        await r.look(countdown);
        await r.shot(this.shot.name, [countdown, r.page.getByPlaceholder('you@example.com')], 12, 440);
      },
    },
    {
      say: {
        pl: 'Zamiast dwustu złotych płaci sto pięćdziesiąt, jeśli zdąży, zanim licznik dojdzie do zera.',
        en: 'They pay forty five dollars instead of sixty, if they make it before the countdown reaches zero.',
      },
      async run(r, { data }) {
        await r.look(r.page.getByText(data.total).last());
      },
    },
  ],
};
