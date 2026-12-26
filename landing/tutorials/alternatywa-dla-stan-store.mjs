import { buyerPhone, seedShop } from './reklamy-i-zgoda-na-ciasteczka.mjs';

const code = 'BUDGET20';
const slug = 'budget';
const products = (name, extra) => [{ name, slug, price: 15 }, { name: extra, slug: 'planner', price: 5 }];

async function submit(r, name) {
  const button = r.page.getByRole('button', { name, exact: true });
  await r.click(button, { wide: true, act: async () => {
    await button.click();
    await r.page.locator('form').filter({ has: r.page.locator('#coupon-code, #isActive') }).waitFor({ state: 'detached' });
  } });
}

export default {
  data: {
    pl: {
      currency: 'USD', shop: 'Finanse z Hanią', products: products('Budżet domowy', 'Planer spłaty długów'),
      description: 'Zapisz datę i kwotę każdej raty.',
    },
    en: {
      currency: 'USD', shop: 'Money with Hannah', products: products('Household budget', 'Debt payoff planner'),
      description: 'Track each payment and its due date.',
    },
  },
  seed: seedShop,
  steps: [
    {
      say: {
        pl: 'Czy muszę płacić dziewięćdziesiąt dziewięć dolarów miesięcznie, żeby dać klientom kod rabatowy? Hania ma własny sklep w Sellfie. W Kuponach tworzy kod na dwadzieścia procent.',
        en: 'Do I have to pay ninety nine dollars a month to offer a discount code? Hannah runs her own store in Sellf. In Coupons she creates a twenty percent discount.',
      },
      shot: { name: 'coupon', alt: { pl: 'Kod BUDGET20 i rabat 20% w formularzu kuponu', en: 'BUDGET20 and a 20% discount in the coupon form' } },
      async run(r, { locale, m }) {
        const create = r.page.getByRole('button', { name: m('admin.coupons.create') }).first();
        await r.go('/' + locale + '/dashboard/coupons', create);
        await r.click(create, { wide: true });
        const field = r.page.locator('#coupon-code');
        const value = r.page.locator('#coupon-value');
        await r.type(field, code);
        await r.type(value, '20');
        await r.shot(this.shot.name, [field.locator('../..'), value.locator('..')], 14, 440);
      },
    },
    {
      say: {
        pl: 'Zaznacza tylko arkusz budżetu domowego i zapisuje kupon. Teraz wchodzi w Order Bumps, bo chce też zaproponować klientce coś do tego arkusza.',
        en: 'She selects just the budget spreadsheet and saves the coupon. Then she opens Order Bumps to offer buyers an optional extra.',
      },
      async run(r, { locale, data, m }) {
        await r.click(r.page.getByRole('checkbox', { name: new RegExp(data.products[0].name) }));
        await submit(r, m('admin.coupons.form.save'));
        const create = r.page.getByRole('button', { name: m('admin.orderBumps.create') }).first();
        await r.go('/' + locale + '/dashboard/order-bumps', create);
        await r.click(create, { wide: true });
      },
    },
    {
      say: {
        pl: 'Wybiera arkusz, a do niego planer spłaty długów za pięć dolarów. Dopisuje, co można w nim zapisać.',
        en: 'She pairs the spreadsheet with a five dollar debt payoff planner and explains what buyers can track in it.',
      },
      async run(r, { data, m }) {
        for (const [index, product] of data.products.entries()) {
          await r.select(r.page.locator('form select').nth(index), await r.productId(product.slug));
        }
        await r.type(r.page.locator('form input[type="text"]').first(), data.products[1].name);
        await r.type(r.page.locator('form textarea'), data.description);
        await submit(r, m('admin.orderBumps.form.save'));
      },
    },
    {
      say: {
        pl: 'Klientka otwiera link z kodem na telefonie. Zamiast piętnastu dolarów płaci za arkusz dwanaście. Sama decyduje, czy chce też planer.',
        en: 'The buyer opens the link on her phone. The code brings the spreadsheet down from fifteen dollars to twelve. She decides whether to add the planner.',
      },
      shot: { name: 'extra', alt: { pl: 'Planer spłaty długów jako dodatek do arkusza na telefonie', en: 'Debt payoff planner offered alongside the spreadsheet on a phone' } },
      async run(r, { locale, m, data }) {
        await buyerPhone(r);
        const discount = r.page.getByText(m('checkout.discountApplied').replace('{discount}', '20%'));
        await r.go('/' + locale + '/p/' + slug + '?coupon=' + code, discount);
        await r.look(discount.locator('..'));
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
        const section = r.page.getByRole('heading', { name: m('checkout.addToYourOrder') }).locator('..');
        await r.look(section.getByRole('heading', { name: data.products[1].name, exact: true }));
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [section], 12, 390);
      },
    },
  ],
};
