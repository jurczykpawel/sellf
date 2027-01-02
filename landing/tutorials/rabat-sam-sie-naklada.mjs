/** Film and pictures of the post: a signed-in returning customer gets the coupon of their address by itself; the seller shows where. */
import { seedShop, prepareGuest } from './alternatywa-dla-payhip.mjs';

const password = 'example-password-2';
let release;

export default {
  data: {
    pl: { shop: 'Sklep Basi', slug: 'wzor-swetra', name: 'Wzór swetra w PDF', note: 'Sklep Basi. Wzór swetra w PDF.', currency: 'PLN', price: 60, file: true, code: 'DLA-OLI', email: 'ola@example.com', total: '45' },
    en: { shop: 'Beth’s Shop', slug: 'sweater-pattern', name: 'Sweater pattern PDF', note: 'Beth’s Shop. A sweater pattern as a PDF.', currency: 'USD', price: 16, file: true, code: 'FOR-OLIVIA', email: 'olivia@example.com', total: '12' },
  },

  async seed(db, data) {
    await seedShop(db, data);
    const user = await db.auth.admin.createUser({ email: data.email, password, email_confirm: true });
    if (user.error) throw user.error;
    const coupon = await db.from('coupons').insert({ code: data.code, discount_type: 'percentage', discount_value: 25, allowed_emails: [data.email], usage_limit_per_user: 1 });
    if (coupon.error) throw coupon.error;
  },

  steps: [
    {
      say: {
        pl: 'Ola to stała klientka Basi. Jest już zalogowana i otwiera na telefonie stronę trzeciego wzoru. Cena to sześćdziesiąt złotych.',
        en: 'Olivia is one of Beth’s regular customers. She is already signed in and opens a third pattern on her phone. It costs sixteen dollars.',
      },
      async run(r, { locale, data }) {
        await prepareGuest(r.page, data);
        const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
        await setAuthSession(r.page, data.email, password);
        // The toast sits in the column of the page, and the answer waits for the sentence that announces it.
        await r.page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('html body [data-sonner-toaster] { display:block !important } @media (min-width:600px) { html body [data-sonner-toaster] { left:50% !important; right:auto !important; transform:translateX(-50%) } }');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        });
        const gate = new Promise((done) => { release = done; });
        await r.page.route('**/api/coupons/auto-apply', async (route) => { await gate; await route.continue(); });
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${data.slug}`, title);
        await r.look(title);
      },
    },
    {
      say: {
        pl: 'Po chwili pojawia się komunikat Zastosowano kupon DLA-OLI, a cena spada do czterdziestu pięciu złotych. Ola niczego nie wpisywała.',
        en: 'A moment later the message Coupon FOR-OLIVIA applied appears, and the price drops to twelve dollars. Olivia typed nothing at all.',
      },
      shot: { name: 'rabat-w-kasie', alt: { pl: 'Kasa z kuponem DLA-OLI, ceną 45 zł i komunikatem o zastosowanym kuponie', en: 'Checkout with coupon FOR-OLIVIA, a price of $12 and a message that the coupon was applied' } },
      async run(r, { data, m }) {
        const title = r.page.getByRole('heading', { name: data.name }).first();
        const total = r.page.getByText(m('checkout.total'), { exact: true }).last().locator('xpath=ancestor::div[contains(@class,"justify-between")][1]');
        release();
        const toast = r.page.getByText(m('checkout.couponAutoApplied').replace('{code}', data.code), { exact: true });
        await toast.waitFor({ timeout: 60_000 });
        // Only a look puts the message in the film; the picture below is for the text.
        await r.look(toast);
        await total.getByText(data.total).first().waitFor({ timeout: 60_000 });
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, toast, total], 40, 440);
        // The new price redraws the order summary once.
        await r.page.waitForTimeout(2500);
        await r.look(total);
      },
    },
    {
      say: {
        pl: 'Basia pokazuje, gdzie to ustawiła. W Kuponach otwiera kupon. W polu Ograniczenie e-mail jest adres Oli, dodany przyciskiem Dodaj.',
        en: 'Beth shows where she set it up. In Coupons she opens the coupon. Under Email Restriction is Olivia’s address, added with the Add button.',
      },
      shot: { name: 'email-w-kuponie', alt: { pl: 'Formularz kuponu z adresem Oli w polu Ograniczenie e-mail', en: 'Coupon form with Olivia’s address in the Email Restriction field' } },
      async run(r, { locale, data, m, signIn }) {
        await r.page.unrouteAll();
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const edit = r.page.getByRole('button', { name: m('admin.coupons.editNamed').replace('{code}', data.code), exact: true }).first();
        await r.go(`/${locale}/dashboard/coupons`, edit);
        await r.click(edit, { wide: true });
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        const field = r.page.locator('#coupon-email');
        // The chip also holds its remove button, so the address is not the whole text of the element.
        const address = r.page.getByRole('dialog').locator('span', { hasText: data.email }).first();
        await address.waitFor({ timeout: 60_000 });
        await r.look(address);
        await r.shot(this.shot.name, [field.locator('xpath=../..')], 16, 440);
      },
    },
    {
      say: {
        pl: 'Dwadzieścia pięć procent i gotowe. Klientce, która się nie zalogowała, wyślij po prostu link z kodem. Wpisze swój e-mail i kliknie Zastosuj.',
        en: 'Twenty five percent off, and that is all. If a customer is not signed in, just send them a link with the code. They enter their email and click Apply.',
      },
      async run(r, { data }) {
        await r.look(r.page.getByRole('dialog').locator('span', { hasText: data.email }).first());
      },
    },
  ],
};
