import { guest, material, path, purchase, seedShop } from './sprzedaz-audiobookow.mjs';
import { showPayment } from './skad-przychodza-kupujacy.mjs';

export default {
  data: {
    pl: { name: 'Excel w pracy', shop: 'Sklep Tomka', currency: 'USD', price: 49, slug: 'excel', code: 'START20',
      description: 'Kurs dla początkujących.', email: 'kasia@example.com', buyer: 'Kasia Lis',
      lesson: 'Lekcja 1. Suma wydatków', text: 'Wpisz 12, 15 i 18 w komórkach od B2 do B4. W B5 wpisz `=SUMA(B2:B4)` i naciśnij Enter. Widzisz 45?' },
    en: { name: 'Excel at Work', shop: 'Tom’s Shop', currency: 'USD', price: 49, slug: 'excel', code: 'START20',
      description: 'A course for beginners.', email: 'kate@example.com', buyer: 'Kate Smith',
      lesson: 'Lesson 1. Add up expenses', text: 'Enter 12, 15 and 18 in cells B2 through B4. In B5 type `=SUM(B2:B4)` and press Enter. Do you see 45?' },
  },
  async seed(db, data) {
    await seedShop(db, data, [
      { id: 'sum', type: 'markdown_text', title: data.lesson, config: { markdown: data.text }, order: 0, is_active: true },
    ]);
    await db.from('coupons').insert({
      name: data.code, code: data.code, discount_type: 'percentage', discount_value: 20, is_active: true,
    }).throwOnError();
  },
  steps: [
    {
      say: {
        pl: 'Czy mogę sam ustalić cenę kursu i dać czytelnikom kod rabatowy? Tomek sprzedaje kurs Excela za czterdzieści dziewięć dolarów. Kasia otwiera link z jego newslettera.',
        en: 'Can I set my own course price and give readers a discount code? Tom sells his Excel course for forty nine dollars. Kate opens the link in his newsletter.',
      },
      shot: { name: 'oferta', alt: { pl: 'Excel w pracy za 49 dolarów i kwota 39,20 dolara po rabacie 20%', en: 'Excel at Work priced at $49 with $39.20 due after a 20% discount' } },
      async run(r, ctx) {
        const { m, data } = ctx;
        await guest(r.page, data.shop);
        const title = r.page.getByRole('heading', { name: data.name }).first();
        const applied = r.page.getByText(m('checkout.discountApplied').replace('{discount}', '20%'));
        const total = r.page.getByText(m('checkout.total'), { exact: true }).last().locator('..');
        await r.go(path(ctx) + '?coupon=' + data.code, applied);
        await r.look(title);
        await r.look(applied.locator('..'));
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, applied.locator('..'), total], 16, 440);
      },
    },
    {
      say: {
        pl: 'Kod jest już w linku. Po rabacie Kasia płaci kartą trzydzieści dziewięć dolarów i dwadzieścia centów. Otwiera link z maila.',
        en: 'The link already includes the code. Kate pays thirty nine dollars and twenty cents by card and opens the link in her confirmation email.',
      },
      run: purchase,
    },
    {
      say: {
        pl: 'Tu ma pierwszą lekcję. Wpisuje trzy kwoty do arkusza i sprawdza, czy dobrze policzyła sumę wydatków.',
        en: 'Here’s her first lesson. She enters three amounts in a spreadsheet and checks whether the expenses add up.',
      },
      async run(r, ctx) {
        const lesson = material(r.page, ctx.data.lesson);
        await r.go(path(ctx), lesson);
        await r.look(lesson);
      },
    },
    {
      say: {
        pl: 'A co widzi Tomek? Otwiera Płatności w Sellfie. Obok kwoty, którą właśnie dostał, ma adres mailowy Kasi.',
        en: 'What does Tom see? He opens Payments in Sellf. Right next to the amount Kate paid, he can see her email address.',
      },
      shot: { name: 'platnosc', alt: { pl: 'Wiersz płatności za kurs z adresem kasia@example.com', en: 'Course payment row showing kate@example.com' } },
      async run(r, { signIn, locale, data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        // Paid with the Stripe test card; the story shows an ordinary sale, so the row carries no test badge.
        const { data: orders } = await r.db.from('payment_transactions').select('id, session_id').like('session_id', 'cs_test_%').throwOnError();
        for (const { id, session_id } of orders) await r.db.from('payment_transactions').update({ session_id: session_id.replace('cs_test_', 'cs_live_') }).eq('id', id).throwOnError();
        const row = await showPayment(r, locale, data.email);
        const email = row.getByText(data.email);
        await r.look(email);
        await r.look(row.locator('td').nth(2));
        await r.shot(this.shot.name, [row.locator('td').nth(1), row.locator('td').nth(3)], 16, 1000);
      },
    },
  ],
};
