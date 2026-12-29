/** Film and pictures of the post: a coach requires a phone number, a buyer pays with it and the coach finds it on the order. */
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';
import { prepareGuest, seedShop } from './alternatywa-dla-payhip.mjs';
import { showPayment } from './skad-przychodza-kupujacy.mjs';

export default {
  data: {
    pl: { shop: 'Biegaj z Markiem', slug: 'warsztat-biegowy', name: 'Warsztat techniki biegu', note: 'Biegaj z Markiem. Dwie godziny w parku.', currency: 'PLN', price: 250, buyer: ['ewa@example.com', 'Ewa Nowak'], phone: '500 600 700', stored: '+48500600700' },
    en: { shop: 'Run with Mark', slug: 'running-workshop', name: 'Running technique workshop', note: 'Run with Mark. Two hours in the park.', currency: 'USD', price: 60, buyer: ['emma@example.com', 'Emma Cole'], phone: '+44 7700 900123', stored: '+447700900123' },
  },
  seed: seedShop,
  steps: [
    {
      say: {
        pl: 'Jak zebrać od kupującego numer telefonu przed płatnością? Marek prowadzi warsztat biegowy i przed zajęciami dzwoni do uczestników. Marek otwiera produkt, przechodzi do Dane w koszyku i włącza Własny koszyk dla tego produktu. Zaznacza Telefon, a potem Telefon: wymagane.',
        en: 'How do you collect a phone number at checkout? Mark teaches a running workshop and calls people before the class. Mark opens the product, goes to Checkout details and turns on Custom checkout for this product. He ticks Phone, then Phone: required.',
      },
      shot: { name: 'krok-1-opcja', alt: { pl: 'Ustawienia koszyka z zaznaczonym wymaganym telefonem', en: 'Checkout settings with the phone field set as required' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.cart.title') }).first(), { wide: true });
        const on = r.page.getByLabel(m('checkoutProfile.enabled'), { exact: true });
        await r.click(on, { act: () => on.check() });
        const buyer = r.page.locator('[data-tour="profile-buyer"]').getByLabel(m('checkoutProfile.buyer'), { exact: true });
        await r.click(buyer, { act: () => buyer.uncheck() });
        const phone = r.page.getByLabel(m('checkoutProfile.phone'), { exact: true });
        await r.click(phone, { act: () => phone.check() });
        const required = r.page.getByLabel(`${m('checkoutProfile.phone')}: ${m('checkoutProfile.required')}`, { exact: true });
        await r.click(required, { act: () => required.check() });
        await r.shot(this.shot.name, [r.page.locator('fieldset').filter({ has: required })], 10, 440);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await r.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Ewa otwiera stronę warsztatu na telefonie. Ewa wpisuje adres e-mail i numer w polu Telefon, a potem płaci kartą. Numer nie ma kierunkowego, więc sklep sam dodaje plus czterdzieści osiem.',
        en: 'Emma opens the workshop page on her phone. Emma types her email, puts her number with the country code in Phone and pays by card. No account is needed before buying.',
      },
      shot: { name: 'krok-2-koszyk', alt: { pl: 'Kasa warsztatu z wpisanym numerem telefonu na telefonie', en: 'The workshop checkout on a phone with a number typed in' } },
      async run(r, { locale, data, m }) {
        const page = r.page;
        await prepareGuest(page, data);
        const email = page.getByPlaceholder('you@example.com').first();
        await r.go(`/${locale}/p/${data.slug}`, page.getByRole('heading', { name: data.name, exact: true }));
        await waitForHydration(email);
        await r.type(email, data.buyer[0]);
        const name = page.getByPlaceholder(/Kowalski|Doe|Smith/);
        if (await name.count()) await name.fill(data.buyer[1]);
        const phone = page.locator('#phone');
        await r.type(phone, data.phone);
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        await r.look(phone.locator('..'));
        await r.shot(this.shot.name, [email, phone], 24, 440);
        const pay = page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) });
        const sent = page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(pay, { act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Marek otwiera Płatności i klika Szczegóły przy zamówieniu Ewy. Marek widzi numer razem z kierunkowym i może zadzwonić przed warsztatem.',
        en: 'Mark opens Payments and clicks Details on Emma’s order. Mark sees the number with its country code and can call her before the workshop.',
      },
      shot: { name: 'krok-3-zamowienie', alt: { pl: 'Numer telefonu w szczegółach zamówienia', en: 'The phone number in the order details' } },
      async run(r, { locale, data, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        // A purchase made with the test card wears a "Test" badge; the film shows it as an ordinary order.
        const { data: orders, error } = await r.db.from('payment_transactions').select('id, session_id').like('session_id', 'cs_test_%');
        if (error) throw error;
        for (const order of orders) {
          const saved = await r.db.from('payment_transactions').update({ session_id: order.session_id.replace('cs_test_', 'cs_live_') }).eq('id', order.id);
          if (saved.error) throw saved.error;
        }
        const row = await showPayment(r, locale, data.buyer[0]);
        await r.click(row.getByRole('button', { name: m('admin.payments.transactions.details'), exact: true }), { wide: true });
        const number = r.page.getByText(data.stored);
        await number.waitFor({ timeout: 60_000 });
        await r.look(number);
        await r.shot(this.shot.name, [r.page.getByText(m('admin.payments.orderDetails.title'), { exact: true }), number], 16, 440);
      },
    },
  ],
};
