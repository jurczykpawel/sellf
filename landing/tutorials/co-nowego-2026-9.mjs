/** Film and pictures of the post: a buyer reads the workshop page on a phone and joins the waitlist. */
import { preparePage, setupShop } from './faktura-ze-zwolnieniem-z-vat.mjs';

export default {
  data: {
    pl: { shop: 'Pracownia Leny', name: 'Warsztat świec', slug: 'warsztat-swiec', price: 149, currency: 'PLN', email: 'kasia@example.com', text: 'Pracownia Leny. Sobotnie popołudnie z woskiem sojowym. Cena: 149 zł.' },
    en: { shop: 'Laura’s Studio', name: 'Candle workshop', slug: 'candle-workshop', price: 39, currency: 'USD', email: 'kate@example.com', text: 'Laura’s Studio. A Saturday afternoon with soy wax. Price: $39.' },
  },

  async seed(db, { shop, name, slug, price, currency, text }) {
    await setupShop(db, { shop, currency });
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: text, is_active: false, enable_waitlist: true });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Czy Twoją stronę z zapisami da się przeczytać na telefonie? Lena zbiera chętnych na warsztat świec. Kasia otwiera stronę w telefonie i widzi nazwę, opis z ceną oraz formularz, wszystko jedno pod drugim.',
        en: 'Can people read your sign-up page on a phone? Laura is collecting names for a candle workshop. Kate opens the page on her phone and sees the name, the price in the description and the form, one under the other.',
      },
      shot: { name: 'telefon-strona', alt: { pl: 'Strona warsztatu z opisem i formularzem zapisu ułożonymi w jednej kolumnie', en: 'Workshop page with the description and the sign-up form in one column' } },
      async run(r, { locale, data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await preparePage(r.page, data.shop);
        const email = r.page.locator('#email');
        await r.go(`/${locale}/p/${data.slug}`, email);
        await r.look(r.page.getByTestId('waitlist-product-info'));
        await r.look(r.page.getByTestId('waitlist-form-panel'));
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByTestId('waitlist-product-info'), r.page.getByTestId('waitlist-form-panel')], 8, 440);
      },
    },
    {
      say: {
        pl: 'Kasia wpisuje swój adres, akceptuje regulamin i klika Powiadom mnie. Wszystko mieści się na ekranie, bez powiększania i przesuwania w bok. Tekst czyta się od góry do dołu.',
        en: 'Kate types her email, accepts the terms and clicks Notify Me. Everything fits on the screen, with no zooming and no sideways scrolling. She just reads from top to bottom.',
      },
      async run(r, { data, m }) {
        await r.type(r.page.locator('#email'), data.email);
        // The real checkbox is hidden under the drawn one, so the click goes to the drawn one.
        await r.click(r.page.locator('#terms-checkbox').locator('xpath=..'));
        const notify = r.page.getByRole('button', { name: m('waitlist.notifyMe') });
        const done = r.page.getByText(m('waitlist.signupSuccess'));
        await r.click(notify, { act: async () => { await notify.click(); await done.waitFor({ timeout: 120_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Na koniec widzi potwierdzenie, że jest na liście. Lena łączy zapisy ze swoim programem do maili, więc przed startem sprzedaży wie, komu dać znać.',
        en: 'Then she sees that she is on the list. Laura connects the sign-ups to her email tool, so she knows whom to tell before sales open.',
      },
      shot: { name: 'telefon-zapis', alt: { pl: 'Potwierdzenie zapisu na listę oczekujących na stronie warsztatu', en: 'Waitlist confirmation on the workshop page' } },
      async run(r, { m }) {
        const done = r.page.getByText(m('waitlist.signupSuccess'));
        await r.look(done);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByTestId('waitlist-form-panel')], 8, 440);
      },
    },
  ],
};
