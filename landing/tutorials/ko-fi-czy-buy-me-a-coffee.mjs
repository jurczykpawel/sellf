import { pion } from '../scripts/tutorial/pion.mjs';
import { asLiveOrders } from './skad-przychodza-kupujacy.mjs';
/** Film and pictures of the post: a reader on a phone tips the author, who then reads the message in Payments. */
import sharp from 'sharp';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';
import { scale, viewport } from '../scripts/tutorial/record.mjs';

const phone = { width: pion ? viewport.width : 420, height: viewport.height };
const left = (viewport.width - phone.width) / 2;

export default {
  // Vertical cut: the seller clicks in the last column of Payments.
  columns: { payments: [2, 3, 4, 8] },
  data: {
    pl: {
      currency: 'PLN', slug: 'pizza', name: 'Pizza dla Oli', min: 5, presets: [10, 20, 50], chosen: 20, buyer: 'Marek Nowak', email: 'marek@example.com', message: 'Dzięki za porady o różach!',
      about: 'Co tydzień piszę o ogrodzie. Pizza pomaga pisać po nocach.', placeholder: 'Dzięki za porady!', supporters: [['Piotr Wiśniewski', 10], ['Tomek Zieliński', 50], ['Adam Lis', 20]],
    },
    en: {
      currency: 'USD', slug: 'pizza-en', name: 'Pizza for Olivia', min: 2, presets: [3, 5, 10], chosen: 5, buyer: 'Mark Newman', email: 'mark@example.com', message: 'Thanks for the rose tips!',
      about: 'Every week I write about the garden. Pizza helps me write at night.', placeholder: 'Thanks for the tips!', supporters: [['Peter Walker', 3], ['Tom Green', 10], ['Adam Fox', 5]],
    },
  },

  async seed(db, { slug, currency, name, min, presets, about, placeholder, supporters }) {
    const { data: product, error } = await db.from('products').insert({
      name, slug, price: 0, currency, description: name, long_description: about, icon: '🍕', is_active: true, vat_rate: 23,
      checkout_template: 'tip-jar', allow_custom_price: true, custom_price_min: min, show_price_presets: true, custom_price_presets: presets,
      custom_checkout_fields: [{ id: 'message', type: 'textarea', label: { en: 'Say something nice', pl: 'Powiedz coś miłego' }, required: false, max_length: 200, placeholder }],
    }).select('id').single();
    if (error) throw error;
    const { data: users } = await db.auth.admin.listUsers();
    const saved = await db.auth.admin.updateUserById(users.users[0].id, { user_metadata: { preferences: { displayCurrency: currency, currencyViewMode: 'grouped' } } });
    if (saved.error) throw saved.error;
    const added = await db.from('payment_transactions').insert(supporters.map(([full_name, amount], i) => ({
      product_id: product.id, customer_email: `supporter${i + 1}@example.com`, amount: amount * 100, currency, status: 'completed',
      session_id: `cs_test_pizza${currency}${i}`, metadata: { full_name }, created_at: new Date(Date.now() - (i + 1) * 3600_000 * 5).toISOString(),
    })));
    if (added.error) throw added.error;
  },

  steps: [
    {
      say: {
        pl: 'Jak postawić autorce pizzę? Marek otwiera jej stronę wpłat na telefonie. Na górze jest kilka słów o niej, a niżej widać, kto ostatnio wsparł i ile dał.',
        en: 'How do you buy an author a pizza? Mark opens her support page on his phone. A few words about her come first, then who has chipped in lately.',
      },
      shot: { name: 'krok-1-strona', alt: { pl: 'Strona wpłat na telefonie: ikona pizzy, opis autorki i lista mecenasów', en: 'The support page on a phone: pizza icon, a few words about the author and recent supporters' } },
      async run(r, { locale, m, data }) {
        data.restore = await asPhone(r);
        // The story puts the reader on a phone, and the order details name the device.
        if (pion) await r.page.setExtraHTTPHeaders({ 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
        await r.page.context().clearCookies({ name: /^sb-/ });
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${data.slug}`, title);
        const list = r.page.getByRole('heading', { name: m('tipJar.recentSupporters') }).locator('..');
        await r.look(list);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title.locator('xpath=ancestor::header[1]'), list], 12, phone.width);
      },
    },
    {
      say: {
        pl: 'Wybiera dwadzieścia złotych, choć może też wpisać własną kwotę. W polu Powiedz coś miłego dziękuje za porady o różach.',
        en: 'He picks five dollars, though he could type any amount of his own. Under Say something nice he thanks her for the rose tips.',
      },
      shot: { name: 'krok-2-kwota', alt: { pl: 'Trzy propozycje kwot i pole na własną, z wybraną kwotą, na telefonie', en: 'Three suggested amounts and an own-amount field, one chosen, on a phone' } },
      async run(r, { m, data }) {
        const block = r.page.getByRole('heading', { name: m('checkout.customPrice.title') }).locator('..');
        await waitForHydration(r.page.getByPlaceholder('you@example.com').first());
        await r.click(block.getByRole('button').filter({ hasText: String(data.chosen) }), { wide: true });
        const message = r.page.getByPlaceholder(data.placeholder);
        await r.type(message, data.message);
        await r.shot(this.shot.name, [block], 10, phone.width);
      },
    },
    {
      say: {
        pl: 'Podaje e-mail i imię, a potem płaci kartą, bez zakładania konta. Po chwili widzi potwierdzenie.',
        en: 'He types his email and name, then pays by card, without creating an account. A moment later he sees the confirmation.',
      },
      async run(r, { m, data }) {
        await r.type(r.page.getByPlaceholder('you@example.com').first(), data.email);
        await r.type(r.page.getByPlaceholder(/Kowalski|Doe|Smith/), data.buyer);
        const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const pay = r.page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) });
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(pay, { act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); }, wide: true });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Autorka otwiera w panelu Płatności, klika Szczegóły i czyta wiadomość od Marka. Kwota i podziękowanie są w jednym miejscu.',
        en: 'The author opens Payments, clicks Details and reads the message from Mark. The amount and the thank you sit together.',
      },
      shot: { name: 'krok-3-wiadomosc', alt: { pl: 'Szczegóły płatności z wiadomością od czytelnika', en: 'Payment details with the message from the reader' } },
      async run(r, { locale, m, data, signIn }) {
        await data.restore();
        await asLiveOrders(r.db);
        await signIn();
        const row = r.page.locator('tbody tr').filter({ hasText: data.email }).first();
        await r.go(`/${locale}/dashboard/payments`, row);
        await r.click(row.getByRole('button', { name: m('admin.payments.transactions.details') }), { wide: true });
        const message = r.page.getByRole('dialog').getByText(data.message, { exact: true });
        await r.look(message);
        await r.shot(this.shot.name, [r.page.getByRole('dialog').getByText(data.buyer, { exact: true }), message], 24, 440);
      },
    },
  ],
};

/** The film is 16:9: a phone-wide window stands in the middle of it, pictures for the text stay as the phone shows them. */
async function asPhone(r) {
  await r.page.setViewportSize(phone);
  const screenshot = r.page.screenshot.bind(r.page);
  const { take, shot } = r;
  r.page.screenshot = async (options) => {
    if (options?.clip || options?.fullPage) return screenshot(options);
    const input = await screenshot(options);
    const size = { width: viewport.width * scale, height: viewport.height * scale };
    return sharp({ create: { ...size, channels: 3, background: '#0f172a' } }).composite([{ input, left: left * scale, top: 0 }]).png().toBuffer();
  };
  // Events recorded so far come from the phone, so their boxes move with it; the panel step is not wrapped.
  r.take = () => take().map((event) => (event.box ? { ...event, box: { ...event.box, x: event.box.x + left } } : event));
  r.shot = async (...args) => {
    await shot.apply(r, args);
    await r.page.setViewportSize(phone);
  };
  return async () => {
    Object.assign(r, { take, shot });
    r.page.screenshot = screenshot;
    await r.page.setViewportSize(viewport);
  };
}
