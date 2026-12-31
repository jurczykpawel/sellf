/** Film and pictures of the post: a launch discount code with a use limit and an end date, a purchase from its link, the usage counter. */
import { resolve } from 'node:path';
import sharp from 'sharp';
import { pion } from '../scripts/tutorial/pion.mjs';

const slug = 'baking-course';
const code = 'START20';
/** A Monday at least a week ahead, so the code is valid on the day of the recording. */
const monday = () => {
  const day = new Date();
  day.setDate(day.getDate() + 7 + ((8 - day.getDay()) % 7));
  return day.toISOString().slice(0, 10);
};

export default {
  data: {
    pl: { currency: 'PLN', price: 200, name: 'Kurs o wypiekach' },
    en: { currency: 'USD', price: 50, name: 'Baking course' },
  },

  async seed(db, { currency, price, name }) {
    const { error } = await db.from('products').insert({
      name, slug, price, currency, description: name, is_active: true, vat_rate: 23, content_delivery_type: 'content',
      content_config: { content_items: [{ id: 'text', type: 'markdown_text', title: name, config: { markdown: name }, order: 0, is_active: true }] },
    });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Chcesz dać pierwszym trzydziestu osobom kurs taniej, ale tylko do niedzieli? W panelu otwórz Kupony i kliknij Utwórz kupon.',
        en: 'Want to give the first thirty buyers a lower price on your course, but only until Sunday? Open Coupons in the dashboard and click Create Coupon.',
      },
      async run(r, { locale, m }) {
        const create = r.page.getByRole('button', { name: m('admin.coupons.create') }).first();
        await r.go(`/${locale}/dashboard/coupons`, create);
        await r.click(create, { wide: true });
      },
    },
    {
      say: {
        pl: 'Wpisz kod START20 i dwadzieścia procent. Ustaw limit trzydziestu użyć i datę końca. Data to poniedziałek, więc cała niedziela jest jeszcze w promocji. Zaznacz swój kurs i zapisz kupon.',
        en: 'Type the code START20 and twenty percent. Set a limit of thirty uses and an end date. The end date is Monday: the code stops as Monday begins, UTC time. Tick your course and save the coupon.',
      },
      shot: { name: 'krok-1-kupon', alt: { pl: 'Kupon z limitem 30 użyć, datą końca i zaznaczonym kursem', en: 'The coupon with a limit of 30 uses, an end date and the course ticked' } },
      async run(r, { data, m }) {
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        await r.type(r.page.locator('#coupon-code'), code);
        await r.type(r.page.locator('#coupon-value'), '20');
        await r.type(r.page.locator('#coupon-usage-limit'), '30');
        const until = r.page.locator('#coupon-valid-until');
        await r.click(until, { act: () => until.fill(monday()) });
        const product = r.page.getByRole('checkbox', { name: new RegExp(data.name) });
        await r.click(product);
        await r.shot(this.shot.name, [r.page.locator('#coupon-usage-limit').locator('xpath=..'), until.locator('xpath=..'), product.locator('xpath=ancestor::div[1]')], 16, 440);
        const save = r.page.getByRole('button', { name: m('admin.coupons.form.save') });
        await r.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Teraz wyślij czytelnikom link do kursu z kodem na końcu. Kupująca widzi od razu niższą cenę, nic nie przepisuje i płaci kartą.',
        en: 'Now send your readers the course link with the code at the end. The buyer sees the lower price right away, types no code and pays by card.',
      },
      captionsHigh: pion,
      shot: { name: 'krok-2-kasa', alt: { pl: 'Kasa z zastosowanym kodem START20 i ceną 160 zł', en: 'Checkout with the START20 code applied and a price of $40' } },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const path = `${slug}?coupon=${code}`;
        const applied = r.page.getByText(m('checkout.discountApplied').replace('{discount}', '20%'));
        await r.go(`/${locale}/p/${path}`, applied);
        await r.look(applied.locator('xpath=..'));
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.name }).first(), applied.locator('xpath=..'), r.page.getByText(locale === 'pl' ? 'Razem' : 'Total', { exact: true }).last().locator('xpath=..')], 16, 440);
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(path, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: sent });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'W Kuponach widzisz licznik: jedno użycie z trzydziestu. Po trzydziestym albo po terminie kod przestaje działać i kurs kosztuje znów tyle, co zwykle.',
        en: 'In Coupons you see the counter: one use out of thirty. After the thirtieth, or after the end date, the code stops working and the course costs the normal price again.',
      },
      shot: { name: 'krok-3-licznik', alt: { pl: 'Lista kuponów z licznikiem użyć kodu START20', en: 'The coupon list with the usage counter of START20' } },
      async run(r, { locale, m, signIn }) {
        await signIn();
        const row = r.page.locator('tbody tr').filter({ hasText: code });
        await r.go(`/${locale}/dashboard/coupons`, row);
        await r.look(row);
        // Only the code, the discount and the counter, in a tab of its own so the narrow table stays out of the film.
        const tab = await r.page.context().newPage();
        await tab.setViewportSize({ width: 390, height: 700 });
        await tab.goto(`/${locale}/dashboard/coupons`, { timeout: 180_000 });
        const table = tab.locator('table').first();
        await table.getByText(code).first().waitFor({ timeout: 120_000 });
        const keep = [m('admin.coupons.code'), m('admin.coupons.discount'), m('admin.coupons.usage')];
        await table.evaluate((el, labels) => {
          const heads = [...el.querySelectorAll('thead th')];
          const drop = heads.map((h) => !labels.some((l) => h.textContent.trim().toLowerCase() === l.toLowerCase()));
          for (const row of el.querySelectorAll('tr')) [...row.children].forEach((c, i) => drop[i] && (c.style.display = 'none'));
          el.style.cssText = 'width:360px;min-width:0';
        }, keep);
        const png = await table.screenshot({ animations: 'disabled' });
        await sharp(png).webp({ quality: 86 }).toFile(resolve(import.meta.dirname, `../public/assets/blog/kody-rabatowe-na-premiere/${locale}/${this.shot.name}.webp`));
        await tab.close();
      },
    },
  ],
};
