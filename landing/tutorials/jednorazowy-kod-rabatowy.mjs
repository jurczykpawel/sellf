import { buy } from './skad-przychodza-kupujacy.mjs';
import { prepareGuest, seedShop } from './alternatywa-dla-payhip.mjs';

const link = (locale, data) => `/${locale}/p/${data.slug}?coupon=${data.code}`;

async function checkout(r, { locale, data, m }, used, shot) {
  const message = r.page.getByText(used ? m('checkout.linkCouponRejected') : m('checkout.discountApplied').replace('{discount}', '25%'), { exact: true }).first();
  await r.go(link(locale, data), message);
  const title = r.page.getByRole('heading', { name: data.name, exact: true }).first();
  const total = r.page.getByText(m('checkout.total'), { exact: true }).last().locator('xpath=ancestor::div[contains(@class,"justify-between")][1]');
  await r.look(total);
  await r.look(message);
  await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await r.shot(shot, [title, total, message, r.page.getByPlaceholder('you@example.com').first()], 60, 440);
}

export default {
  data: {
    pl: { shop: 'Pracownia Zosi', slug: 'swiece', name: 'Kurs robienia świec', note: 'Pracownia Zosi. Pierwsza świeca sojowa.', currency: 'PLN', price: 120, code: 'DLA-ANNY', buyer: ['anna@example.com', 'Anna Nowak'] },
    en: { shop: 'Sophie’s Studio', slug: 'candles', name: 'Candle making course', note: 'Sophie’s Studio. Your first soy candle.', currency: 'USD', price: 32, code: 'FOR-ANNA', buyer: ['anna@example.com', 'Anna Smith'] },
  },
  seed: seedShop,
  steps: [
    {
      say: {
        pl: 'Jak dać Annie rabat, z którego skorzysta tylko raz? Zosia otwiera Kupony i klika Utwórz kupon.',
        en: 'How can I give Anna a discount she can only use once? Sophie opens Coupons and clicks Create Coupon.',
      },
      async run(r, { locale, m }) {
        const create = r.page.getByRole('button', { name: m('admin.coupons.create') }).first();
        await r.go(`/${locale}/dashboard/coupons`, create);
        await r.click(create, { wide: true });
      },
    },
    {
      say: {
        pl: 'Wpisuje kod dla Anny i dwadzieścia pięć procent. Tu, w globalnym limicie użycia, wpisuje jeden. Wybiera datę, zaznacza kurs robienia świec i zapisuje kupon.',
        en: 'She enters the code for Anna and twenty five percent. She sets the global usage limit to one, picks an end date, ticks the candle making course and saves.',
      },
      shot: { name: 'coupon', alt: { pl: 'Kod DLA-ANNY, zniżka 25% i globalny limit jednego użycia', en: 'FOR-ANNA with a 25% discount and a global limit of one use' } },
      async run(r, { data, m }) {
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        const code = r.page.locator('#coupon-code');
        const limit = r.page.locator('#coupon-usage-limit');
        await r.type(code, data.code);
        await r.type(r.page.locator('#coupon-value'), '25');
        await r.type(limit, '1');
        const until = r.page.locator('#coupon-valid-until');
        const day = new Date();
        day.setUTCDate(day.getUTCDate() + 8 - day.getUTCDay());
        await r.click(until, { act: () => until.fill(day.toISOString().slice(0, 10)) });
        const product = r.page.getByRole('checkbox', { name: new RegExp(data.name) });
        await r.click(product);
        await r.shot(this.shot.name, [code.locator('xpath=../..'), limit.locator('..'), product.locator('..')], 16, 440);
        const save = r.page.getByRole('button', { name: m('admin.coupons.form.save') });
        await r.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Zosia wysyła link z kodem. Anna otwiera go na telefonie. Zamiast stu dwudziestu złotych widzi dziewięćdziesiąt. Płaci kartą.',
        en: 'Sophie sends the link with the code. Anna opens it on her phone and pays twenty four dollars instead of thirty two by card.',
      },
      shot: { name: 'discount', alt: { pl: 'Kurs robienia świec za 90 zł po rabacie 25%', en: 'Candle making course at $24 with 25% off' } },
      async run(r, ctx) {
        const { locale, data, m } = ctx;
        await prepareGuest(r.page, data);
        await checkout(r, ctx, false, this.shot.name);
        const sent = await buy(r.page, link(locale, data), m, ...data.buyer);
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'A jeśli teraz prześle ten sam link koleżance? Kod nadal jest w polu, ale kasa go odrzuca. Koleżanka widzi znowu sto dwadzieścia złotych. Jeśli boisz się, że ktoś uprzedzi Annę, przypisz kod do jej adresu mailowego.',
        en: 'What if a friend opens that link? The code is still there but checkout rejects it. Her friend sees thirty two dollars. To reserve it for Anna from the start, add her email to the coupon.',
      },
      shot: { name: 'used', alt: { pl: 'Cena 120 zł i komunikat o nieprawidłowym kodzie pod polem kuponu', en: 'The $32 price and the invalid code message below the coupon field' } },
      async run(r, ctx) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await r.page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
        await checkout(r, ctx, true, this.shot.name);
      },
    },
  ],
};
