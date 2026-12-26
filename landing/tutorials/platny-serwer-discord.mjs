import { membership, purchase, showCheckout } from './membership-checkout.mjs';

export default {
  ...membership,
  data: {
    pl: {
      slug: 'klub', currency: 'PLN', price: 39, name: 'Klub książki', shop: 'Książki Kasi',
      domain: 'ksiazki-kasi.example', fan: ['maja', 'Maja Nowak'],
      about: 'Wybieramy książkę i rozmawiamy o niej w ostatni czwartek miesiąca.',
      note: 'Zaproszenie na Discorda',
      text: '[Wejdź do klubu](https://discord.invalid/klub)\n\nWyślij Kasi swój nick z adresu użytego przy zakupie.',
    },
    en: {
      slug: 'club', currency: 'USD', price: 9, name: 'Book club', shop: 'Kate’s Books',
      domain: 'katesbooks.example', fan: ['lucy', 'Lucy Brown'],
      about: 'Pick a book and join the discussion on the last Thursday of the month.',
      note: 'Discord invitation',
      text: '[Join the club](https://discord.invalid/club)\n\nEmail Kate your username from the address you used at checkout.',
    },
  },
  steps: [
    {
      say: {
        pl: 'Jak pokazać zaproszenie na Discorda dopiero po zapłacie? Kasia prowadzi klub książki. Za miesiąc w klubie czytelniczka płaci trzydzieści dziewięć złotych.',
        en: 'How can I show a Discord invite only after payment? Kate runs a book club. Readers pay nine dollars a month to join.',
      },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name), exact: true });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.look(r.page.locator('#recurring_price'));
        await r.look(r.page.locator('#billing_interval'));
      },
    },
    {
      say: {
        pl: 'Kasia wkleja link w treści dla kupujących. Pod nim pisze, jak się z nią skontaktować po wejściu na serwer.',
        en: 'Kate puts the link in the content for paying readers. Just below it she explains how to reach her on the server.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Treść zaproszenia i jej podgląd w panelu Kasi', en: 'Invitation text and preview in Kate’s product editor' } },
      async run(r) {
        await r.click(r.page.locator('[data-tour="form-section-delivery"]'), { wide: true });
        const text = r.page.locator('#content_url_0');
        const preview = r.page.getByTestId('markdown-preview');
        await r.look(text);
        await r.look(preview);
        await r.shot(this.shot.name, [text, preview], 12, 440);
      },
    },
    {
      say: {
        pl: 'Maja otwiera stronę klubu na telefonie. Widzi cenę i termin spotkania. Zaproszenia jeszcze tu nie ma.',
        en: 'Lucy opens the club page on her phone. She can see the price and the meeting schedule. The invite is still hidden.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Klub książki na telefonie z ceną 39 zł miesięcznie', en: 'Book club checkout on a phone at $9 a month' } },
      async run(r, context) {
        await showCheckout(r, context, this.shot.name);
      },
    },
    {
      say: {
        pl: 'Maja płaci kartą i potwierdza adres mailowy. Teraz widzi zaproszenie. Wysyła Kasi swój nick, a Kasia nadaje jej rolę Czytelnik. Maja może już głosować na kolejną książkę.',
        en: 'Lucy pays by card and confirms her email. Here’s the invitation. She emails Kate her username, Kate gives her the Reader role and Lucy can vote on the next book.',
      },
      shot: { name: 'krok-3', alt: { pl: 'Zaproszenie na Discorda i instrukcja dla czytelniczki po zakupie', en: 'Discord invitation and joining instructions after purchase' } },
      async run(r, { locale, data }) {
        await purchase(r, data);
        const title = r.page.getByRole('heading', { name: data.note, exact: true });
        await r.go(`/${locale}/p/${data.slug}`, title);
        const box = title.locator('..');
        await r.look(box.getByRole('link'));
        await r.look(box);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [box], 12, 390);
      },
    },
  ],
};
