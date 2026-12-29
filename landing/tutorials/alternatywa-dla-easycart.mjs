/** Film and pictures of the post: a course bought in the seller's own shop and the payment with the full amount. */
import { prepareGuest, seedShop } from './alternatywa-dla-payhip.mjs';
import { buy, showPayment } from './skad-przychodza-kupujacy.mjs';

const link = (locale, data) => `/${locale}/p/${data.slug}`;

export default {
  data: {
    pl: { shop: 'Kawa u Basi', slug: 'kurs-kawy', name: 'Kurs parzenia kawy w domu', note: 'Kawa u Basi. Sześć krótkich lekcji.', currency: 'PLN', price: 199, file: true, buyer: ['ola@example.com', 'Ola Nowak'] },
    en: { shop: 'Beth’s Coffee', slug: 'home-coffee', name: 'Home coffee course', note: 'Beth’s Coffee. Six short lessons.', currency: 'PLN', price: 199, file: true, buyer: ['lucy@example.com', 'Lucy Smith'] },
  },
  seed: seedShop,
  steps: [
    {
      say: {
        pl: 'Czym zastąpić EasyCart bez abonamentu i prowizji? Basia sprzedaje kurs parzenia kawy za sto dziewięćdziesiąt dziewięć złotych we własnym sklepie. Ola otwiera go na telefonie i widzi nazwę, cenę i pole na adres e-mail.',
        en: 'How do you replace EasyCart with no subscription and no commission? Beth sells a home coffee course for one hundred and ninety nine złoty in her own shop. Lucy opens it on her phone and sees the name, the price and an email field.',
      },
      shot: { name: 'krok-1-strona', alt: { pl: 'Strona kursu za 199 zł w sklepie Basi na telefonie', en: 'The 199 zł course page in Beth’s shop on a phone' } },
      async run(r, { data, locale }) {
        await prepareGuest(r.page, data);
        const title = r.page.getByRole('heading', { name: data.name, exact: true }).first();
        const email = r.page.getByPlaceholder('you@example.com').first();
        await r.go(link(locale, data), title);
        await email.waitFor();
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.look(title);
        await r.shot(this.shot.name, [title, email], 60, 440);
      },
    },
    {
      say: {
        pl: 'Ola wpisuje adres, płaci kartą i nie zakłada konta przed zakupem. Na e-mail dostaje link, którym wraca do kursu.',
        en: 'Lucy types her address, pays by card and creates no account before buying. A link lands in her inbox, and that is how she gets back to the course.',
      },
      async run(r, { locale, data, m }) {
        await r.look(r.page.getByPlaceholder('you@example.com').first());
        const sent = await buy(r.page, link(locale, data), m, ...data.buyer);
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Basia otwiera Płatności i widzi pełne sto dziewięćdziesiąt dziewięć złotych. Sellf nie pobiera prowizji ani abonamentu. Basia płaci Stripe za karty i sama dba o serwer. KSeF i kampanie mailowe to już zadanie dla innych narzędzi.',
        en: 'Beth opens Payments and sees all one hundred and ninety nine złoty. Sellf takes no commission and no subscription. Beth pays Stripe for cards and looks after the server herself. National e-invoicing and email campaigns are jobs for other tools.',
      },
      shot: { name: 'krok-2-platnosc', alt: { pl: 'Wiersz w Płatnościach z kwotą 199 zł', en: 'One row in Payments showing 199 zł' } },
      async run(r, { locale, data, signIn }) {
        await signIn();
        // A purchase made with the test card wears a "Test" badge; the film shows it as an ordinary order.
        const { data: orders, error } = await r.db.from('payment_transactions').select('id, session_id').like('session_id', 'cs_test_%');
        if (error) throw error;
        for (const order of orders) {
          const saved = await r.db.from('payment_transactions').update({ session_id: order.session_id.replace('cs_test_', 'cs_live_') }).eq('id', order.id);
          if (saved.error) throw saved.error;
        }
        const row = await showPayment(r, locale, data.buyer[0]);
        const buyer = row.locator('td').filter({ hasText: data.buyer[0] });
        const amount = buyer.locator('xpath=following-sibling::td[1]');
        await r.look(buyer);
        await r.look(amount);
        await r.shot(this.shot.name, [buyer, amount], 6);
      },
    },
  ],
};
