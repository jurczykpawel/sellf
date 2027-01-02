/** Film and picture of the post: what a sale looks like in Sellf (the product, the payment, the order with the full amount). */
import { asLiveOrders } from './skad-przychodza-kupujacy.mjs';
import { pion } from '../scripts/tutorial/pion.mjs';
import { resolve } from 'node:path';
import sharp from 'sharp';

const slug = 'templates';

export default {
  data: {
    pl: { currency: 'PLN', price: 79, name: 'E-book: szablony ofert' },
    en: { currency: 'USD', price: 20, name: 'E-book: proposal templates' },
  },

  async seed(db, { currency, price, name }) {
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: name, is_active: true, vat_rate: 23 });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Sprzedajesz e-booka za siedemdziesiąt dziewięć złotych, pięćdziesiąt razy w miesiącu. Ile z tego bierze platforma? W Sellfie dodajesz produkt, ustawiasz tę cenę i wklejasz link do swojego pliku.',
        en: 'You sell an e-book for twenty dollars, fifty times a month. How much of that does the platform take? In Sellf you add the product, set that price and paste the link to your file.',
      },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.look(edit.locator('xpath=ancestor::tr[1]'));
      },
    },
    {
      say: {
        pl: 'Klientka widzi Twoją stronę produktu: nazwę, cenę i miejsce na e-mail. Nie musi zakładać konta przed zakupem.',
        en: 'The buyer sees your product page: the name, the price and a field for their email. They need no account before buying.',
      },
      async run(r, { locale }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await r.go(`/${locale}/p/${slug}`, r.page.getByPlaceholder('you@example.com'));
        await r.look(r.page.getByPlaceholder('you@example.com').first());
      },
    },
    {
      say: {
        pl: 'Płaci kartą, a pieniądze idą na Twoje konto Stripe. Na e-mail dostaje link, którym wraca po swój plik.',
        en: 'They pay by card, and the money goes to your Stripe account. They get a link by email to come back for the file.',
      },
      async run(r, { locale, m, signIn }) {
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(slug, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: sent });
        await r.look(sent.locator('..'));
        await signIn();
      },
    },
    {
      say: {
        pl: 'W panelu widzisz zamówienie z pełną kwotą. Sellf nie potrąca z niej prowizji. Osobno płacisz Stripe za obsługę karty i kilka dolarów miesięcznie za serwer.',
        en: 'In the panel you see the order with the full amount. Sellf takes no commission from it. Stripe charges its card fee, and you rent a small server for a few dollars a month.',
      },
      shot: { name: 'krok-1-zamowienie', alt: { pl: 'Zamówienie w panelu Sellfa z kwotą 79 zł', en: 'An order in the Sellf panel with the amount of $20' } },
      async run(r, { locale }) {
        // The visit in step 2 left an unpaid attempt; the film is about the paid order only.
        const { error } = await r.db.from('payment_transactions').delete().eq('customer_email', 'pending@sellf.app');
        if (error) throw error;
        if (pion) await asLiveOrders(r.db);
        const customer = r.page.locator('tbody').getByText('anna@example.com').first();
        await r.go(`/${locale}/dashboard/payments`, customer);
        const row = customer.locator('xpath=ancestor::tr[1]');
        await r.look(row);
        await r.look(row.locator('td').nth(2));
        // Only the buyer and the amount: the whole table is too small to read on a phone.
        await r.page.addStyleTag({ content: 'table{width:360px!important;min-width:0!important}td:nth-child(1),td:nth-child(n+4){display:none!important}td{padding:12px 8px!important;white-space:normal!important}' });
        await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        const boxes = await Promise.all((await row.locator('td:visible').all()).map((cell) => cell.boundingBox()));
        const x = Math.min(...boxes.map((b) => b.x));
        const y = Math.min(...boxes.map((b) => b.y));
        const clip = { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
        const png = await r.page.screenshot({ clip, animations: 'disabled' });
        await sharp(png).webp({ quality: 86 }).toFile(resolve(import.meta.dirname, `../public/assets/blog/alternatywa-dla-gumroad/${locale}/${this.shot.name}.webp`));
      },
    },
  ],
};
