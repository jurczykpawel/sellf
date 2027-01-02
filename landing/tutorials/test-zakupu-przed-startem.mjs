/** Film and pictures of the post: the seller previews the funnel, buys her own planner with the Stripe test card, then refunds it. */
import { pion } from '../scripts/tutorial/pion.mjs';
import sharp from 'sharp';
import { scale, viewport } from '../scripts/tutorial/record.mjs';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';
import { showPayment } from './skad-przychodza-kupujacy.mjs';

export const phone = { width: pion ? viewport.width : 390, height: viewport.height };
const left = (viewport.width - phone.width) / 2;

let wide;

export default {
  // Vertical cut: the seller clicks in the last column of Payments.
  columns: { payments: [2, 3, 4, 8], testBadge: true },
  data: {
    pl: { slug: 'tygodniowy-planer', currency: 'PLN', price: 29, name: 'Tygodniowy planer', shop: 'Sklep Leny', about: 'Sklep Leny. Tygodniowy planer do wydrukowania.', buyer: ['lena.proba@example.com', 'Lena Nowak'], file: 'Planer (PDF)' },
    en: { slug: 'weekly-planner', currency: 'USD', price: 9, name: 'Weekly planner', shop: 'Emma’s Shop', about: 'Emma’s Shop. A weekly planner to print.', buyer: ['emma.trial@example.com', 'Emma Smith'], file: 'Planner (PDF)' },
  },

  async seed(db, { slug, currency, price, name, shop, about, file }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
    const items = [{ id: 'file', type: 'download_link', title: file, order: 0, is_active: true, config: { download_url: 'https://drive.google.com/uc?export=download&id=planner', file_name: 'planner.pdf' } }];
    const { error } = await db.from('products').insert({
      name, slug, price, currency, description: about, is_active: true, ...(currency === 'PLN' && { vat_rate: 23 }),
      content_delivery_type: 'content', content_config: { content_items: items },
    });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: '„Czy pierwszy klient na pewno dostanie to, za co płaci?” Lena jutro otwiera sprzedaż planera. W Produktach otwiera menu produktu i klika Testuj lejek.',
        en: '“Will my first customer really get what they pay for?” Emma opens sales of her planner tomorrow. In Products she opens the product menu and clicks Test Funnel.',
      },
      async run(r, { locale, data, m }) {
        await hideEmptyFrame(r.page);
        // The menu entry opens a new tab, and the film follows one tab.
        await r.page.addInitScript(() => { window.open = (url) => { location.assign(url); return null; }; });
        const more = r.page.getByRole('button', { name: m('admin.products.moreActions'), exact: true }).first();
        await r.go(`/${locale}/dashboard/products`, more);
        await r.click(more, { wide: true });
        const test = r.page.getByRole('button', { name: m('admin.products.testFunnel'), exact: true }).or(r.page.getByRole('menuitem', { name: m('admin.products.testFunnel'), exact: true }));
        await r.click(test, { act: async () => { await test.first().click(); await r.page.waitForURL(/funnel_test=1/, { timeout: 90_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Widzi kasę z paskiem TEST LEJKA i przyciskiem Zapłać (symulacja). Żadna płatność się nie wykona.',
        en: 'She sees the checkout with a FUNNEL TEST bar and a Pay (simulation) button. No payment is made.',
      },
      shot: { name: 'krok-1-lejek', alt: { pl: 'Kasa planera z paskiem TEST LEJKA i przyciskiem Zapłać (symulacja)', en: 'Planner checkout with the FUNNEL TEST bar and the Pay (simulation) button' } },
      async run(r, { m }) {
        const bar = r.page.getByText(m('checkout.funnelTest.banner'), { exact: true });
        const pay = r.page.getByRole('button', { name: m('checkout.funnelTest.completeButton'), exact: true });
        await r.arrive(bar);
        await r.look(bar);
        await r.look(pay);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [bar.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]'), pay], 16, 390);
      },
    },
    {
      say: {
        pl: 'Czas na pełną próbę w trybie testowym. Lena kupuje jak klientka i płaci kartą testową Stripe, tą z samymi czwórkami i dwójkami.',
        en: 'Now the full rehearsal in test mode. Emma buys like a customer and pays with the Stripe test card, all fours and twos.',
      },
      shot: { name: 'krok-2-karta', alt: { pl: 'Kasa na telefonie z wpisaną kartą testową 4242 4242 4242 4242', en: 'Checkout on a phone with the test card 4242 4242 4242 4242 filled in' } },
      async run(r, { locale, data, m }) {
        wide = await asPhone(r);
        await r.page.context().clearCookies({ name: /^sb-/ });
        const [email, fullName] = data.buyer;
        const field = r.page.getByPlaceholder('you@example.com').first();
        await r.go(`/${locale}/p/${data.slug}`, field);
        await waitForHydration(field);
        await r.type(field, email);
        await r.page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(fullName);
        const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
        const number = card.locator('input[name="number"]');
        await number.waitFor({ timeout: 120_000 });
        await r.type(number, '4242424242424242');
        const cvc = card.locator('input[name="cvc"]');
        await card.locator('input[name="expiry"]').fill('12/34');
        await cvc.fill('123');
        await r.look(number);
        const pay = r.page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) });
        await r.look(pay);
        await r.shot(this.shot.name, [number, cvc], 40, phone.width);
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(pay, { act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Przychodzi mail z linkiem. Po jego otwarciu planer jest na miejscu.',
        en: 'An email with a link arrives. Once she opens it, the planner is there.',
      },
      async run(r, { locale, data }) {
        await signInBuyer(r, data.buyer[0]);
        const file = r.page.getByText(data.file, { exact: true }).first();
        await r.go(`/${locale}/p/${data.slug}`, file);
        await r.look(file);
      },
    },
    {
      say: {
        pl: 'W Płatnościach zakup ma plakietkę Testowa i nie wlicza się do sumy sprzedaży. Lena klika Zwrot, wybiera powód i Pełny zwrot. To też działa.',
        en: 'In Payments the purchase has a Test badge and stays out of the sales total. Emma clicks Refund, picks a reason and Full refund. That works too.',
      },
      async run(r, { locale, data, m, signIn }) {
        await wide();
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const row = await showPayment(r, locale, data.buyer[0], { asTest: true });
        await r.look(row);
        await r.click(row.getByRole('button', { name: m('admin.payments.transactions.refund'), exact: true }), { wide: true });
        const reason = r.page.locator('#sf-refund-reason');
        await r.select(reason, 'requested_by_customer');
        const full = r.page.getByRole('button', { name: m('admin.payments.refund.fullRefundSentence'), exact: true });
        const refunded = row.getByText(m('admin.payments.transactions.statuses.refunded'), { exact: true });
        await r.click(full, { act: async () => { await full.click(); await refunded.waitFor({ timeout: 90_000 }); }, wide: true });
        await r.look(row);
      },
    },
  ],
};

/** The film is 16:9: a phone-wide window stands in the middle of it; the returned function goes back to the wide screen. */
export async function asPhone(r) {
  const { screenshot } = r.page;
  const { take, shot } = r;
  await r.page.setViewportSize(phone);
  r.page.screenshot = async (options) => {
    if (options?.clip || options?.fullPage) return screenshot.call(r.page, options);
    const input = await screenshot.call(r.page, options);
    const size = { width: viewport.width * scale, height: viewport.height * scale };
    return sharp({ create: { ...size, channels: 3, background: '#0f172a' } }).composite([{ input, left: left * scale, top: 0 }]).png().toBuffer();
  };
  r.take = () => take.call(r).map((event) => (event.box ? { ...event, box: { ...event.box, x: event.box.x + left } } : event));
  r.shot = async (...args) => {
    await shot.apply(r, args);
    await r.page.setViewportSize(phone);
  };
  return async () => {
    Object.assign(r.page, { screenshot });
    Object.assign(r, { take, shot });
    await r.page.setViewportSize(viewport);
  };
}

/** The buyer's account has no password; the film gives it one instead of opening the mail. */
async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await r.page.context().clearCookies({ name: /^sb-/ });
  await setAuthSession(r.page, email, password);
}

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}
