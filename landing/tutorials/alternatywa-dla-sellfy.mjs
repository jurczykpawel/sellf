/** Film and pictures of the post: a sound pack bought in the seller's own shop and the payment with the full amount. */
import { prepareGuest, seedShop } from './alternatywa-dla-payhip.mjs';
import { buy, showPayment } from './skad-przychodza-kupujacy.mjs';

const link = (locale, data) => `/${locale}/p/${data.slug}`;

export default {
  data: {
    pl: { shop: 'Dźwięki Tomka', slug: 'dzwieki', name: 'Paczka dźwięków do filmów', note: 'Dźwięki Tomka. Sto efektów do montażu.', currency: 'USD', price: 30, file: true, buyer: ['ola@example.com', 'Ola Nowak'] },
    en: { shop: 'Tom’s Sounds', slug: 'sound-pack', name: 'Film sound pack', note: 'Tom’s Sounds. A hundred effects for editing.', currency: 'USD', price: 30, file: true, buyer: ['sarah@example.com', 'Sarah Smith'] },
  },
  seed: seedShop,
  steps: [
    {
      say: {
        pl: 'Sklep w Sellfy dobija do limitu sprzedaży. Czym go zastąpić? Tomek sprzedaje paczkę dźwięków do filmów za trzydzieści dolarów i stawia własny sklep. Tak widzi go klientka na telefonie: nazwa, cena i pole na adres e-mail.',
        en: 'Your Sellfy shop is reaching its sales limit. What do you replace it with? Tom sells a film sound pack for thirty dollars and sets up his own shop. This is what a buyer sees on a phone: the name, the price and an email field.',
      },
      shot: { name: 'krok-1-strona', alt: { pl: 'Paczka dźwięków za 30 $ w sklepie Tomka na telefonie', en: 'The $30 sound pack in Tom’s shop on a phone' } },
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
        pl: 'Klientka wpisuje adres, płaci kartą i nie zakłada konta przed zakupem. Na e-mail dostaje link, którym wraca po swoją paczkę.',
        en: 'She types her address, pays by card and creates no account before buying. A link lands in her inbox, and that is how she comes back for her pack.',
      },
      async run(r, { locale, data, m }) {
        await r.look(r.page.getByPlaceholder('you@example.com').first());
        const sent = await buy(r.page, link(locale, data), m, ...data.buyer);
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Tomek otwiera Płatności i widzi pełne trzydzieści dolarów. Sellf nie pobiera prowizji ani nie ma rocznego limitu sprzedaży. Tomek płaci Stripe za karty, wynajmuje serwer i sam o niego dba. Druk na zamówienie i wysyłka maili to już zadanie dla innych narzędzi.',
        en: 'Tom opens Payments and sees all thirty dollars. Sellf takes no commission and sets no yearly sales limit. Tom pays Stripe for cards, rents a server and looks after it himself. Print on demand and email campaigns are jobs for other tools.',
      },
      shot: { name: 'krok-2-platnosc', alt: { pl: 'Wiersz w Płatnościach z kwotą zakupu 30 $', en: 'One row in Payments showing the $30 purchase' } },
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
