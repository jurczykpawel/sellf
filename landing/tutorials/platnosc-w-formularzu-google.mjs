import { pion } from '../scripts/tutorial/pion.mjs';
import { asLiveOrders } from './skad-przychodza-kupujacy.mjs';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';
import { showPayment } from './skad-przychodza-kupujacy.mjs';
import { nameShop, phone } from './sprzedaz-bitow.mjs';

const day = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
const sessions = page => page.getByTestId('event-sessions');

export default {
  // Vertical cut: the seller clicks in the last column of Payments.
  columns: { payments: [2, 3, 4, 8] },
  data: {
    pl: {
      slug: 'chleb', name: 'Chleb na zakwasie', title: 'Warsztat pieczenia chleba', venue: 'Lublin', zone: 'Europe/Warsaw',
      currency: 'PLN', price: 120, shop: 'Piekarnia Basi', email: 'ola@example.com', buyer: 'Ola Nowak',
      question: 'Masz alergię pokarmową?', answer: 'Tak, na sezam',
    },
    en: {
      slug: 'sourdough', name: 'Sourdough bread workshop', title: 'Bread baking class', venue: 'Austin', zone: 'America/Chicago',
      currency: 'USD', price: 30, shop: 'Beth’s Bakery', email: 'olive@example.com', buyer: 'Olive Brown',
      question: 'Do you have a food allergy?', answer: 'Yes, sesame',
    },
  },

  async seed(db, data) {
    await nameShop(db, data);
    const { name, slug, currency, price, shop, title, venue, zone, question } = data;
    const product = await db.from('products').insert({
      name, slug, currency, price, description: shop + '. ' + title + '.', is_active: true,
      event_mode: true, allow_repeat_purchase: true, ...(currency === 'PLN' && { vat_rate: 23 }),
      checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'] }] },
      custom_checkout_fields: [{ id: 'allergy', label: question, type: 'text', required: false, max_length: 100 }],
    }).select('id').single();
    if (product.error) throw product.error;
    const product_id = product.data.id;
    const session = await db.from('product_sessions').insert({
      product_id, title, venue, timezone: zone, starts_at: day + 'T15:00:00Z', ends_at: day + 'T18:00:00Z', capacity: 12,
    }).select('id').single();
    if (session.error) throw session.error;
    const session_id = session.data.id;
    const tier = await db.from('product_price_tiers').insert({ session_id, price, seats: 12, sort: 0 }).select('id').single();
    if (tier.error) throw tier.error;
    // Existing paid orders, in minor currency units. Only the last seat goes through the filmed checkout.
    const orders = await db.from('payment_transactions').insert(Array.from({ length: 11 }, (_, i) => ({
      product_id, currency, amount: price * 100, status: 'completed', customer_email: 'baker' + i + '@example.com',
      session_id: 'cs_test_bread_' + slug + '_' + i,
    }))).select('id');
    if (orders.error) throw orders.error;
    const booked = await db.from('seat_reservations').insert(orders.data.map(({ id }) => ({
      transaction_id: id, session_id, tier_id: tier.data.id, quantity: 1, status: 'confirmed', confirmed_at: new Date().toISOString(),
    })));
    if (booked.error) throw booked.error;
  },

  steps: [
    {
      say: {
        pl: 'Jak zebrać zapisy i wpłaty za warsztat na jednej stronie? Basia ma dwanaście miejsc przy stole. Ola otwiera stronę na telefonie. Zostało jedno miejsce.',
        en: 'How do I take bookings and payments on the same page? Beth has room for twelve people at her table. Olive checks the date on her phone. One seat left.',
      },
      shot: { name: 'session', alt: { pl: 'Termin warsztatu Chleb na zakwasie z jednym wolnym miejscem', en: 'Sourdough bread workshop date with one seat left' } },
      async run(r, { data, locale }) {
        await phone(r.page, data.shop);
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go('/' + locale + '/p/' + data.slug, title);
        const lastSeat = locale === 'pl' ? 'Zostało 1 miejsce w tej cenie' : '1 seat left at this price';
        await sessions(r.page).getByText(lastSeat, { exact: true }).waitFor();
        await r.look(sessions(r.page));
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, sessions(r.page)], 24, 390);
      },
    },
    {
      say: {
        pl: 'Basia pyta o alergię pokarmową. Ola wpisuje, że nie może jeść sezamu. Sama odpowiedź jeszcze nie wystarczy. Miejsce czeka pół godziny na wpłatę.',
        en: 'Beth asks about food allergies. Olive tells her she can’t eat sesame. Typing an answer alone won’t secure the seat. The store holds it for thirty minutes while she pays.',
      },
      shot: { name: 'question', alt: { pl: 'Pytanie o alergię pokarmową z odpowiedzią Oli', en: 'Olive’s answer to the food allergy question at checkout' } },
      async run(r, { data }) {
        const page = r.page;
        const email = page.locator('[id="buyer.email"]');
        await waitForHydration(email);
        await email.fill(data.email);
        await email.blur();
        const [first, last] = data.buyer.split(' ');
        await page.locator('[id="buyer.first_name"]').fill(first);
        await page.locator('[id="buyer.last_name"]').fill(last);
        const field = page.getByLabel(data.question).first();
        // Stripe unfolds more fields after the email and pushes the question down: film it once it has stayed put for 3 s.
        await page.frameLocator('iframe[src*="elements-inner-payment"]').locator('input[name="number"]').waitFor({ timeout: 120_000 });
        for (let still = 0, last; still < 6;) {
          await page.waitForTimeout(500);
          const top = (await field.boundingBox())?.y;
          still = top === last ? still + 1 : 0;
          last = top;
        }
        await r.type(field, data.answer);
        await r.look(field);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [field.locator('..')], 12, 440);
      },
    },
    {
      say: {
        pl: 'Ola płaci kartą sto dwadzieścia złotych. Teraz kolejna osoba zagląda na stronę i widzi komunikat Brak wolnych miejsc.',
        en: 'Olive pays thirty dollars by card. The next visitor opens the workshop page and sees No seats available.',
      },
      shot: { name: 'full', alt: { pl: 'Komunikat Brak wolnych miejsc przy terminie warsztatu', en: 'No seats available under the workshop date' } },
      async run(r, { data, locale, m }) {
        const page = r.page;
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const terms = page.getByRole('checkbox', { name: /Zgadzam|I agree/ });
        if (await terms.count()) await terms.first().check();
        const pay = page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) });
        const paid = async () => {
          await pay.click();
          await page.getByText(m('paymentStatus.magicLinkSent')).waitFor({ state: 'visible', timeout: 120_000 });
        };
        // Vertical cut: the payment is on camera while the narrator says Ola pays.
        if (pion) await r.click(pay, { act: paid, wide: true });
        else await paid();
        await page.evaluate(() => localStorage.clear());
        await page.context().clearCookies({ name: /^sb-/ });
        const full = sessions(page).getByText(m('events.soldOut'), { exact: true });
        await r.go('/' + locale + '/p/' + data.slug, full);
        await r.look(full);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [sessions(page)], 14, 390);
      },
    },
    {
      say: {
        pl: 'A gdzie Basia znajdzie odpowiedź Oli? Otwiera Płatności, wybiera Szczegóły przy jej wpłacie i już wie, dla kogo przygotować chleb bez sezamu.',
        en: 'Where does Beth find Olive’s answer? In Payments she opens the order details. Now she knows who needs a loaf without sesame.',
      },
      shot: { name: 'order', alt: { pl: 'Odpowiedź Oli w szczegółach zamówienia', en: 'Olive’s answer in the order details' } },
      async run(r, { data, locale, signIn, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const row = await showPayment(r, locale, data.email);
        const details = row.getByRole('button', { name: m('admin.payments.transactions.details'), exact: true });
        const answers = r.page.getByTestId('custom-field-values');
        await r.click(details, { wide: true, act: async () => {
          await details.click();
          await answers.getByText(data.answer).waitFor();
          await answers.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        } });
        await r.look(answers);
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        await r.shot(this.shot.name, [answers], 10, 440);
      },
    },
  ],
};
