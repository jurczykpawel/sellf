/** Film and pictures of the post: Managed Payments switched on in the shop, a video course moved to it, then the buyer's checkout. */
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';
import { maskStripeAccount } from './blik-i-przelewy24-w-sklepie.mjs';

export default {
  data: {
    pl: { slug: 'kurs-akwareli', price: 500, currency: 'PLN', vat: 23, name: 'Kurs akwareli', shop: 'Pracownia Agnieszki', note: 'Pracownia Agnieszki. Kurs wideo o malowaniu akwarelą.' },
    en: { slug: 'watercolour-course', price: 120, currency: 'USD', name: 'Watercolour course', shop: 'Emma’s Studio', note: 'Emma’s Studio. A video course on watercolour painting.' },
  },

  async seed(db, { slug, price, currency, vat, name, shop, note }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null);
    if (named.error) throw named.error;
    const content_config = { content_items: [{ id: 'text', type: 'markdown_text', title: name, config: { markdown: note }, order: 0, is_active: true }] };
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: note, is_active: true, content_delivery_type: 'content', content_config, ...(vat ? { vat_rate: vat } : {}) });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Agnieszka sprzedaje kurs akwareli do wielu krajów i nie chce sama rozliczać podatku. Wchodzi w Ustawienia, Płatności, sekcję Tryb płatności. Zaznacza Udostępnij Managed Payments w tym sklepie i klika Zapisz.',
        en: 'Emma sells a watercolour course to many countries and does not want to settle tax herself. She opens Settings, Payments, the Payment mode section. She ticks Offer Managed Payments in this shop and clicks Save.',
      },
      shot: { name: 'krok-1-ustawienie', alt: { pl: 'Sekcja Tryb płatności z zaznaczonym udostępnieniem Managed Payments', en: 'The Payment mode section with Managed Payments offered in the shop' } },
      async run(r, { locale, data, m }) {
        await maskStripeAccount(r.page, data.shop);
        const tab = r.page.getByRole('button', { name: m('settings.tabs.payments'), exact: true });
        await r.go(`/${locale}/dashboard/settings`, tab);
        await r.click(tab, { wide: true });
        const section = r.page.getByRole('region', { name: m('paymentMode.title'), exact: true });
        await section.waitFor({ timeout: 60_000 });
        const enable = section.locator('input[type=checkbox]');
        await r.click(enable, { act: () => enable.check(), wide: true });
        const save = section.getByRole('button', { name: m('paymentMode.save'), exact: true });
        await r.click(save, { act: async () => { await save.click(); await section.getByRole('status').filter({ hasText: m('paymentMode.saved') }).waitFor({ timeout: 60_000 }); }, wide: true });
        // Scrolled to the section, the panel's sticky header would cover its title in the picture.
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [section], 8, 900);
      },
    },
    {
      say: {
        pl: 'Potem otwiera kurs. Pod ceną wybiera Managed Payments, a w polu Co kupujący dostaje wskazuje Kurs wideo do oglądania online. Widzi, ile wyniosą opłaty, i klika Aktualizuj produkt.',
        en: 'Then she opens the course. Under the price she picks Managed Payments, and in What does the buyer get she selects Video course to watch online. She sees the fees and clicks Update Product.',
      },
      shot: { name: 'krok-2-tryb', alt: { pl: 'Kurs z wybranym Managed Payments, kategorią kursu wideo i wyliczeniem opłat przy 500 zł', en: 'The course with Managed Payments, the video course category and the $4.20 fee at $120' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        const managed = r.page.locator('input[name="sales_mode"]').nth(1);
        await r.click(managed, { act: () => managed.check(), wide: true });
        const category = r.page.getByLabel(m('paymentMode.whatBuyerGets'));
        await r.click(category, { act: () => category.selectOption({ label: m('paymentMode.categories.courseStream') }) });
        const cost = r.page.getByTestId('managed-cost');
        await r.look(cost);
        await r.shot(this.shot.name, [managed.locator('xpath=ancestor::fieldset[1]')], 8, 900);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await r.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Lena otwiera kurs i przechodzi do płatności. Strona mówi, że płatność i dokument obsługuje Link. Lena zapłaci tu kartą, a dostęp do kursu przyjdzie od sklepu Agnieszki.',
        en: 'Lucy opens the course and goes on to pay. The page says Link handles the payment and the document. She can pay by card here, and the access to the course will come from Emma’s shop.',
      },
      shot: { name: 'krok-3-kasa', alt: { pl: 'Kasa kursu z informacją, że płatność i dokument obsługuje Link', en: 'Course checkout saying Link handles the payment and sales document' } },
      async run(r, { locale, data, m }) {
        const page = r.page;
        await page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(page);
        // The product page is cached for a minute after the change.
        await page.waitForTimeout(61_000);
        // Managed Payments asks for no address here: Stripe collects it in its own checkout.
        const pay = page.getByRole('button', { name: m('checkout.managed.proceed'), exact: true });
        await page.goto(`/${locale}/p/${data.slug}`, { timeout: 180_000 });
        await waitForHydration(pay);
        await r.arrive(page.getByRole('heading', { name: data.name }));
        const note = page.getByText(m('checkout.managed.note')).first();
        await r.look(note);
        await r.shot(this.shot.name, [page.getByRole('heading', { name: data.name }).first().locator('..'), note], 16, 440);
        const card = page.frameLocator('iframe[name="embedded-checkout"]').locator('#cardNumber');
        await r.click(pay, { act: async () => { await pay.click(); await card.waitFor({ timeout: 120_000 }); }, wide: true });
        await r.look(page.getByTestId('managed-payment'));
      },
    },
  ],
};

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
}
