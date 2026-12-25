/** Film and pictures of the post: a workshop page with its date and free seats, and the attendee list after three purchases. */
import { buy } from './skad-przychodza-kupujacy.mjs';

// Always ahead of the day of recording.
const day = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);

export default {
  data: {
    pl: {
      slug: 'warsztat-ceramiczny', currency: 'PLN', price: 120, name: 'Warsztat ceramiczny', shop: 'Pracownia Kasi', title: 'Kubek od zera', venue: 'Pracownia Kasi, Lublin', zone: 'Europe/Warsaw',
      buyers: [['anna@example.com', 'Anna Nowak'], ['ola@example.com', 'Aleksandra Kowalska'], ['piotr@example.com', 'Piotr Nowak']],
    },
    en: {
      slug: 'pottery-workshop', currency: 'USD', price: 30, name: 'Pottery workshop', shop: 'Claire’s Studio', title: 'Make your first mug', venue: 'Claire’s Studio, Austin', zone: 'America/Chicago',
      buyers: [['olivia@example.com', 'Olivia Brown'], ['jack@example.com', 'Jack Miller'], ['mia@example.com', 'Mia Davis']],
    },
  },

  async seed(db, { slug, currency, price, name, shop, title, venue, zone }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
    const product = await db.from('products').insert({ name, slug, price, currency, description: `${shop}. ${title}.`, is_active: true, event_mode: true, allow_repeat_purchase: true, ...(currency === 'PLN' && { vat_rate: 23 }) }).select('id').single();
    if (product.error) throw product.error;
    const session = await db.from('product_sessions').insert({ product_id: product.data.id, title, venue, timezone: zone, starts_at: `${day}T15:00:00Z`, ends_at: `${day}T18:00:00Z`, capacity: 30 }).select('id').single();
    if (session.error) throw session.error;
    const tier = await db.from('product_price_tiers').insert({ session_id: session.data.id, price, seats: 30, sort: 0 });
    if (tier.error) throw tier.error;
  },

  steps: [
    {
      say: {
        pl: '„Jak sprzedawać bilety na warsztaty bez Eventbrite?” Kasia prowadzi warsztat ceramiczny dla trzydziestu osób. Bilet kosztuje sto dwadzieścia złotych i sprzedaje go we własnym sklepie.',
        en: '“How do I sell workshop tickets without Eventbrite?” Claire runs a pottery workshop for thirty people. A ticket costs thirty dollars, and she sells it in her own store.',
      },
      async run(r, { locale, data, m }) {
        await hideEmptyFrame(r.page);
        // Three tickets are bought off camera, each by a new visitor.
        await r.page.context().clearCookies({ name: /^sb-/ });
        for (const [email, name] of data.buyers) {
          await buy(r.page, `/${locale}/p/${data.slug}`, m, email, name);
          await r.page.evaluate(() => localStorage.clear());
          await r.page.context().clearCookies({ name: /^sb-/ });
        }
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${data.slug}`, title);
        await r.look(title);
      },
    },
    {
      say: {
        pl: 'Klientka widzi na stronie termin, miejsce i liczbę wolnych miejsc. Płaci kartą, bez zakładania konta, i dostaje e-mail z dostępem.',
        en: 'The buyer sees the date, the place and the seats left on the page. She pays by card and gets an email with access.',
      },
      shot: { name: 'krok-1-strona', alt: { pl: 'Strona warsztatu ceramicznego z terminem i liczbą wolnych miejsc', en: 'Pottery workshop page with the date and the seats left' } },
      async run(r, { data }) {
        const sessions = r.page.getByTestId('event-sessions');
        await r.look(sessions);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.name }).first(), sessions], 24, 390);
      },
    },
    {
      say: {
        pl: 'Kasia otwiera w panelu zamówienia przy tym terminie i ma listę Zamówienia i uczestnicy. Przy wejściu sprawdza na niej nazwiska.',
        en: 'In the panel Claire opens the orders for this session and gets Orders and participants. She checks names on it at the door.',
      },
      shot: { name: 'krok-2-lista', alt: { pl: 'Lista zamówień i uczestników przy terminie warsztatu', en: 'Orders and participants list for the workshop session' } },
      async run(r, { locale, data, m, signIn }) {
        await signIn();
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.page.addStyleTag({ content: '@media (min-width: 700px) { .sf-modal-overlay > div > div { zoom: .7; max-height: 128vh !important } }' });
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.schedule.title') }).first(), { wide: true });
        const preview = r.page.getByRole('button', { name: m('events.preview'), exact: true });
        await r.click(preview, { wide: true });
        const heading = r.page.getByRole('heading', { name: m('events.orders'), exact: true });
        const table = heading.locator('xpath=following-sibling::div[1]');
        await r.look(table);
        await r.shot(this.shot.name, [heading, table], 12, 1100);
      },
    },
    {
      say: {
        pl: 'Eventbrite przyprowadza ludzi ze swojego katalogu. Własny sklep opłaca się, gdy zapisują się Twoi odbiorcy.',
        en: 'Eventbrite brings people from its directory. Your own store pays off when your own audience signs up.',
      },
      async run(r, { m }) {
        await r.look(r.page.getByRole('heading', { name: m('events.orders'), exact: true }));
      },
    },
  ],
};

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}
