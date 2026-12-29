/** Film and pictures of the release post: the last sale unit waits for the buyer who is confirming the payment. */
import { seedShop, prepareGuest } from './alternatywa-dla-payhip.mjs';
import { recorder, viewport, scale } from '../scripts/tutorial/record.mjs';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';
import { resolve } from 'node:path';

const link = (locale, data) => `/${locale}/p/${data.slug}`;
const shots = (locale) => resolve(import.meta.dirname, `../public/assets/blog/co-nowego-2026-12-6/${locale}`);

export default {
  data: {
    pl: { shop: 'Pracownia Kasi', slug: 'wzornik-haftu', name: 'Wzornik haftu', note: 'Pracownia Kasi. Dwadzieścia wzorów haftu w PDF.', currency: 'PLN', price: 120, sale: 79, file: true, buyer: ['zosia@example.com', 'Zosia Lis'], other: 'marek@example.com' },
    en: { shop: 'Kate’s Studio', slug: 'stitch-guide', name: 'Stitch guide', note: 'Kate’s Studio. Twenty embroidery patterns as a PDF.', currency: 'USD', price: 30, sale: 19, file: true, buyer: ['zoe@example.com', 'Zoe Fox'], other: 'mark@example.com' },
  },

  async seed(db, data) {
    await seedShop(db, data);
    const sale = await db.from('products').update({ sale_price: data.sale, sale_quantity_limit: 10, sale_quantity_sold: 9 }).eq('slug', data.slug);
    if (sale.error) throw sale.error;
  },

  steps: [
    {
      say: {
        pl: 'Kasia sprzedaje wzornik haftu w promocji i została ostatnia sztuka. Zosia wpisuje kartę i klika Zapłać, a bank prosi ją o potwierdzenie. To potrafi chwilę potrwać.',
        en: 'Kate sells a stitch guide on sale, and one unit is left. Zoe types her card and clicks Pay, and her bank asks her to confirm. That can take a moment.',
      },
      shot: { name: 'zosia-bank', alt: { pl: 'Kasa z ceną promocyjną i okno potwierdzenia płatności w banku', en: 'Checkout with the sale price and the bank confirmation window' } },
      async run(r, { locale, data, m }) {
        await prepareGuest(r.page, data);
        const [email, name] = data.buyer;
        const left = r.page.getByTestId('sale-quantity-remaining');
        await r.go(link(locale, data), left);
        await r.look(left);
        const field = r.page.getByPlaceholder('you@example.com').first();
        await waitForHydration(field);
        await field.fill(email);
        await r.page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(name);
        const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4000000000003220', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const pay = r.page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}\\s`) });
        let confirm;
        await r.click(pay, { act: async () => { await pay.click(); confirm = await confirmButton(r.page, data.shop); await fitBankWindow(confirm); }, wide: true });
        // Full size again for the picture, which is taken on a tall screen: the price and the whole bank window.
        await fitBankWindow(confirm, false);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [left, confirm], 130, 440);
      },
    },
    {
      say: {
        pl: 'W tym samym czasie Marek otwiera kasę. Widzi komunikat: Sztuki w cenie promocyjnej się skończyły. Ma przed sobą zwykłą cenę, sto dwadzieścia złotych, zanim cokolwiek zapłaci. Ostatnia tania sztuka czeka na Zosię.',
        en: 'At the same moment Mark opens checkout. He reads: The units at the sale price have run out. He sees the regular price of thirty dollars before he pays anything. The last cheap unit waits for Zoe.',
      },
      shot: { name: 'marek-cena', alt: { pl: 'Kasa Marka z komunikatem o wyczerpanych sztukach i zwykłą ceną', en: 'Mark’s checkout with the sold out message and the regular price' } },
      async run(r, { locale, data, m }) {
        const { acceptAllCookies } = await import('../../admin-panel/tests/helpers/consent.ts');
        const context = await r.page.context().browser().newContext({ viewport, deviceScaleFactor: scale, locale, timezoneId: 'Europe/Warsaw', baseURL: new URL(r.page.url()).origin });
        const page = await context.newPage();
        await acceptAllCookies(page);
        const other = recorder(page, { shotsDir: shots(locale), db: r.db });
        await page.goto(link(locale, data), { timeout: 180_000 });
        const field = page.getByPlaceholder('you@example.com').first();
        await waitForHydration(field);
        await field.fill(data.other);
        await field.blur();
        const message = page.getByText(m('checkout.saleSoldOut'));
        await message.waitFor({ timeout: 120_000 });
        await other.look(message);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await other.shot(this.shot.name, [page.getByRole('heading', { name: data.name }).first(), message], 24, 440);
        const take = r.take;
        r.take = () => { r.take = take; return [...take.call(r), ...other.take()]; };
      },
    },
    {
      say: {
        pl: 'Zosia potwierdza płatność w banku i kupuje w cenie promocyjnej. To jedna z nowości tego wydania. Resztę opisujemy w tym wpisie.',
        en: 'Zoe confirms the payment with her bank and buys at the sale price. It is one of the new things in this release. The rest is in this post.',
      },
      async run(r, { data, m }) {
        const button = await confirmButton(r.page, data.shop);
        await button.click();
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await sent.waitFor({ timeout: 120_000 });
        await r.look(sent.locator('..'));
      },
    },
  ],
};

/** The button of Stripe's test bank window, inside nested frames. The window names the Stripe account, so the shop's name goes there before any picture. */
async function confirmButton(page, shop) {
  for (const deadline = Date.now() + 90_000; Date.now() < deadline; await page.waitForTimeout(1000)) {
    for (const frame of page.frames()) {
      const button = frame.locator('#test-source-authorize-3ds');
      if (!(await button.isVisible().catch(() => false))) continue;
      const named = await frame.evaluate((name) => {
        const sentence = [...document.querySelectorAll('body *')].reverse().find((el) => /transaction\s+with/.test(el.textContent));
        if (!sentence) return false;
        sentence.innerHTML = sentence.innerHTML.replace(/(transaction\s+with\s*(?:<[^>]+>\s*)*)[^<]+/, `$1${name}`);
        return sentence.textContent.replace(/\s+/g, ' ').includes(`transaction with ${name}`);
      }, shop);
      if (!named) throw new Error('the bank window still names the Stripe account');
      return button;
    }
  }
  throw new Error('no bank confirmation window');
}

/** Stripe cuts the bank window to the screen and scrolls the rest: shrink the bank page until the confirm button shows; `fit: false` restores it. */
async function fitBankWindow(button, fit = true) {
  const frame = await (await button.elementHandle()).ownerFrame();
  const zoom = (value) => frame.evaluate((z) => { document.documentElement.style.zoom = z; }, value);
  if (!fit) return zoom('');
  const bank = await (await frame.frameElement()).boundingBox();
  for (let value = 1; value > 0.4; value -= 0.05) {
    await zoom(value);
    const box = await button.boundingBox();
    if (box.y + box.height <= bank.y + bank.height - 8) return;
  }
  throw new Error('the confirm button is still below the bank window');
}
