/** Film and picture of the post: a link asked for in one browser and opened in another one, without cookies. */
import { recorder, scale, viewport } from '../scripts/tutorial/record.mjs';
import { resolve } from 'node:path';

const slug = 'materials';
const email = 'anna@example.com';
// The second browser's recorder, kept between the steps that film it.
let other;

export default {
  data: {
    pl: {
      currency: 'PLN',
      name: 'Materiały przed szkoleniem z Excela',
      lead: 'Przeczytaj przed zajęciami',
      text: 'Przynieś laptopa z Excelem. Na zajęciach zrobimy razem tabelę przestawną z danych sprzedaży.',
    },
    en: {
      currency: 'USD',
      name: 'Excel training: pre-reading',
      lead: 'Read before the class',
      text: 'Bring a laptop with Excel. In class we build a pivot table from sales data together.',
    },
  },

  async seed(db, { currency, name, lead, text }) {
    const item = { id: 'intro', type: 'markdown_text', title: lead, config: { markdown: text }, order: 0, is_active: true };
    const { error } = await db.from('products').insert({ name, slug, price: 0, currency, description: lead, is_active: true, vat_rate: 23,
      content_delivery_type: 'content', content_config: { content_items: [item] } });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: '„Kliknęłam link i pisze, że wygasł, a dostałam go minutę temu”. Firmowa poczta często otwiera link pierwsza, żeby go sprawdzić.',
        en: '“I clicked the link and it says it expired, but I got it a minute ago.” A company mail system often opens the link first, to check it.',
      },
      async run(r, { locale, data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await r.go(`/${locale}/p/${slug}`, r.page.getByRole('heading', { name: data.name }).first());
      },
    },
    {
      say: {
        pl: 'Klientka wpisuje swój adres i prosi o link do materiałów.',
        en: 'The customer types her email address and asks for a link to the materials.',
      },
      async run(r, { m }) {
        const field = r.page.locator('#email');
        await r.type(field, email);
        const send = r.page.getByRole('button', { name: m('productView.sendMagicLink') });
        const act = async () => {
          await send.click();
          await r.page.getByText(m('productView.checkEmailForMagicLink')).waitFor({ timeout: 60_000 });
        };
        await r.click(send, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Otwiera go w innej przeglądarce. Widzi przycisk Zaloguj się. Automat sprawdzający pocztę go nie naciska, więc link nadal działa.',
        en: 'She opens it in another browser and sees a Sign in button. A mail scanner does not press it, so the link still works.',
      },
      shot: {
        name: 'krok-1-przycisk',
        alt: { pl: 'Strona z przyciskiem Zaloguj się po otwarciu linku w innej przeglądarce', en: 'The page with a Sign in button after opening the link in another browser' },
      },
      async run(r, { locale, m }) {
        // The stack of the film has its own mailbox; the helper reads the address when it is imported.
        process.env.MAILPIT_URL = 'http://127.0.0.1:45624';
        const { waitForEmail, extractMagicLink } = await import('../../admin-panel/tests/helpers/mailpit.ts');
        const link = extractMagicLink((await waitForEmail(email, { timeout: 60_000 })).HTML);
        // The second browser: its own context, none of the first one's cookies.
        const context = await r.page.context().browser().newContext({ viewport, deviceScaleFactor: scale, locale, timezoneId: 'Europe/Warsaw', baseURL: new URL(r.page.url()).origin });
        const { acceptAllCookies } = await import('../../admin-panel/tests/helpers/consent.ts');
        const page = await context.newPage();
        await acceptAllCookies(page);
        other = recorder(page, { shotsDir: resolve(import.meta.dirname, `../public/assets/blog/maile-logowania-w-firmowej-poczcie/${locale}`), db: r.db });
        await page.goto(link);
        const button = page.getByRole('button', { name: m('auth.emailLinkConfirm.button') });
        await other.look(page.locator('body'));
        await other.shot(this.shot.name, [page.getByRole('heading', { name: m('auth.emailLinkConfirm.title') }), button, page.getByText(m('auth.emailLinkConfirm.hint'))], 24, 440);
        splice(r, other);
      },
    },
    {
      say: {
        pl: 'Klika i otwiera materiały. Ty nie musisz niczego wysyłać drugi raz.',
        en: 'One click and the materials are open. You do not need to send anything again.',
      },
      async run(r, { data, m }) {
        const button = other.page.getByRole('button', { name: m('auth.emailLinkConfirm.button') });
        const open = other.page.getByText(m('paymentStatus.openPurchase'), { exact: true });
        await other.click(wholePage(button), { act: () => button.click(), wide: true });
        await other.arrive(open);
        const text = other.page.getByText(data.text);
        await other.click(open, { act: async () => { await open.click(); await text.waitFor({ timeout: 120_000 }); }, wide: true });
        await other.look(text);
        splice(r, other);
      },
    },
    {
      say: {
        pl: 'Przed startem zrób taką próbę: zamów link na laptopie, a otwórz go na telefonie.',
        en: 'Before you start selling, try it: ask for a link on your laptop and open it on your phone.',
      },
      async run(r, { data }) {
        await other.look(other.page.getByText(data.text));
        splice(r, other);
      },
    },
  ],
};

/** The film takes its frames from `r`; hand it the ones recorded in the second browser. */
function splice(r, other) {
  const take = r.take;
  r.take = () => {
    r.take = take;
    return [...take.call(r), ...other.take()];
  };
}

/** Cursor on the button, camera on the whole page: a box as tall as the frame, centred on the button. */
function wholePage(button) {
  const boundingBox = async () => {
    const { x, y, width, height } = await button.boundingBox();
    return { x: x + width / 2 - 120, y: y + height / 2 - 173, width: 240, height: 346 };
  };
  return { first: () => ({ waitFor: (o) => button.waitFor(o), evaluate: (f) => button.evaluate(f), boundingBox }) };
}
