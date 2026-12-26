/** Film and pictures of the post: selling workshop seats with a seat pool and two price tiers. */
// Always ahead of the day of recording.
const day = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
const section = (r, m) => r.page.getByRole('region', { name: m('events.title') });
const field = (scope, label) => scope.getByLabel(label, { exact: true });
const tier = (r, m, n) => r.page.getByRole('group', { name: `${m('events.tier')} ${n}`, exact: true });

export default {
  data: {
    pl: { name: 'Warsztaty florystyczne', currency: 'PLN', prices: ['47', '67'], zone: 'Europe/Warsaw', title: 'Bukiety sezonowe', venue: 'Pracownia Ewy' },
    en: { name: 'Floral design workshop', currency: 'USD', prices: ['15', '20'], zone: 'America/New_York', title: 'Seasonal bouquets', venue: 'Ewa’s studio' },
  },

  /** Everything is set up on film. */
  async seed() {},

  steps: [
    {
      say: {
        pl: 'Jak sprzedać trzydzieści miejsc taniej, a resztę drożej? Ewa dodaje produkt Warsztaty florystyczne za czterdzieści siedem złotych.',
        en: 'How do you sell thirty seats cheaper and the rest at a higher price? Ewa adds a floral design workshop for fifteen dollars.',
      },
      async run(r, { locale, data }) {
        const add = r.page.getByRole('button', { name: /Dodaj produkt|Add Product/i }).first();
        await r.go(`/${locale}/dashboard/products`, add);
        await r.click(add, { wide: true });
        await r.type(r.page.locator('#name'), data.name);
        await r.type(r.page.locator('#price'), data.prices[0]);
        await r.select(r.page.locator('#currency'), data.currency);
        await r.type(r.page.locator('#vat_rate'), '23');
      },
    },
    {
      say: {
        pl: 'W sekcji Terminy i miejsca włącza Tryb wydarzenia, dodaje termin i wpisuje pulę czterdziestu pięciu miejsc.',
        en: 'In Dates and seats she turns on Event mode, adds a session and enters a pool of forty five seats.',
      },
      shot: {
        name: 'krok-1-termin',
        alt: {
          pl: 'Termin warsztatów: początek, koniec, strefa czasowa, tytuł, miejsce i pula 45 miejsc',
          en: 'Workshop session: start, end, time zone, title, venue and a pool of 45 seats',
        },
      },
      async run(r, { data, m }) {
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.schedule.title') }).first(), { wide: true });
        const region = section(r, m);
        const enabled = field(r.page, m('events.enabled'));
        await r.click(enabled, { act: () => enabled.check() });
        await r.click(r.page.getByRole('button', { name: m('events.addSession'), exact: true }), { wide: true });
        // The zone first: changing it later moves the hours already entered.
        await field(region, m('events.timezone')).fill(data.zone);
        for (const [key, value] of [['starts_at', `${day}T10:00`], ['ends_at', `${day}T14:00`]]) {
          const input = field(region, m(`events.${key}`));
          await r.click(input, { act: () => input.fill(value) });
        }
        await field(region, m('events.titleField')).fill(data.title);
        await field(region, m('events.venue')).fill(data.venue);
        await r.type(field(region, m('events.capacity')), '45');
        const keys = ['starts_at', 'ends_at', 'timezone', 'titleField', 'venue', 'capacity'];
        await r.shot(this.shot.name, keys.map((key) => field(region, m(`events.${key}`)).locator('xpath=..')), 14, 440);
      },
    },
    {
      say: {
        pl: 'W pierwszym progu ustawia czterdzieści siedem złotych na trzydzieści miejsc. Dodaje drugi próg za sześćdziesiąt siedem złotych i publikuje.',
        en: 'The first tier is fifteen dollars for thirty seats. She adds a second tier at twenty dollars and publishes.',
      },
      shot: {
        name: 'krok-2-progi',
        alt: { pl: 'Dwa progi cenowe: 47 zł na 30 miejsc i 67 zł bez limitu', en: 'Two price tiers: $15 for 30 seats and $20 with no limit' },
      },
      async run(r, { data, m }) {
        await r.type(field(tier(r, m, 1), m('events.price')), data.prices[0]);
        await r.type(field(tier(r, m, 1), m('events.seats')), '30');
        await r.click(r.page.getByRole('button', { name: m('events.addTier'), exact: true }));
        await r.type(field(tier(r, m, 2), m('events.price')), data.prices[1]);
        const fields = [1, 2].flatMap((n) => [tier(r, m, n), field(tier(r, m, n), m('events.price')), field(tier(r, m, n), m('events.seats'))]);
        await r.shot(this.shot.name, fields, 10, 440);
        const dialog = r.page.getByRole('dialog');
        const save = dialog.getByRole('button', { name: /Publikuj|Publish/i });
        const act = async () => {
          await save.click();
          await dialog.waitFor({ state: 'detached' });
        };
        await r.click(save, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Kupujący widzi, że zostało trzydzieści miejsc w tej cenie, a potem będzie sześćdziesiąt siedem złotych.',
        en: 'The buyer sees thirty seats left at this price, and twenty dollars after that.',
      },
      shot: {
        name: 'krok-3-koszyk',
        alt: {
          pl: 'Koszyk warsztatów: cena 47 zł, „Zostało 30 miejsc w tej cenie” i „Potem 67 zł”',
          en: 'Workshop checkout: $15, “30 seats left at this price” and “Then $20”',
        },
      },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const { data: product, error } = await r.db.from('products').select('slug').eq('name', data.name).single();
        if (error) throw error;
        const sessions = r.page.getByTestId('event-sessions');
        await r.go(`/${locale}/p/${product.slug}`, sessions);
        await r.look(sessions);
        await r.shot(this.shot.name, [sessions], 16, 440);
      },
    },
    {
      say: {
        pl: 'Ewa nie liczy zapisów ręcznie. Po trzydziestu miejscach Sellf sam sprzedaje po wyższej cenie.',
        en: 'Ewa does not count sign-ups by hand. After thirty seats, Sellf sells at the higher price on its own.',
      },
      async run(r, { m }) {
        await r.look(r.page.getByText(new RegExp(`^${m('events.next')} `)).first());
      },
    },
  ],
};
