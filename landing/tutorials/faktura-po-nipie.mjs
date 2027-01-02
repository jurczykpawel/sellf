import { pion } from '../scripts/tutorial/pion.mjs';
import { asLiveOrders } from './skad-przychodza-kupujacy.mjs';
/** Film and pictures of the post: company data fills itself in from the NIP at checkout and shows up in the seller's payments. */
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

const slug = 'training';
const email = 'anna@example.com';
const nip = '1234563218';

export default {
  // Vertical cut: the invoice and the Details button.
  columns: { payments: [2, 3, 4, 7, 8] },
  data: {
    pl: { currency: 'PLN', price: 400, name: 'Szkolenie z obsługi klienta', company: 'Zakład Przykładowy sp. z o.o.', street: 'Lipowa', city: 'Przykładowo' },
    en: { currency: 'USD', price: 100, name: 'Customer service training', company: 'Sampleton Works sp. z o.o.', street: 'Lipowa', city: 'Sampleton' },
  },

  async seed(db, { currency, price, name }) {
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: name, is_active: true, vat_rate: 23 });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Czy klient musi przepisywać dane firmy do faktury? Nie. Wystarczy, że Tomek raz wklei klucz rejestru GUS w ustawieniach integracji, włączy pobieranie i zapisze.',
        en: 'Do business customers have to retype their company details for an invoice? No. Tom pastes a GUS register key into the integration settings once and turns fetching on.',
      },
      shot: {
        name: 'krok-1-klucz',
        alt: {
          pl: 'Ustawienia integracji GUS z polem na klucz i włączonym pobieraniem danych',
          en: 'GUS integration settings with the key field and automatic fetching turned on',
        },
      },
      async run(r, { locale, m }) {
        const tab = r.page.getByRole('button', { name: 'GUS', exact: true });
        await r.go(`/${locale}/dashboard/integrations`, tab);
        await r.click(tab, { wide: true });
        const key = r.page.locator('#gus-api-key');
        const enable = r.page.getByRole('checkbox', { name: m('settings.gus.enableLabel') });
        const save = r.page.getByRole('button', { name: m('settings.gus.saveButton') });
        await key.waitFor();
        // A made-up key: the film's lookup is answered below, no register is asked.
        await r.type(key, 'przykladowyklucz1234');
        await r.click(enable, { act: () => enable.check() });
        await r.shot(this.shot.name, [r.page.locator('label[for="gus-api-key"]'), key, enable.locator('xpath=..'), save], 14, 440);
        const act = async () => {
          await save.click();
          await r.page.getByRole('button', { name: m('settings.gus.deleteButton') }).waitFor();
        };
        await r.click(save, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Teraz kadrowa kupuje szkolenie. Zaznacza Chcę fakturę na firmę i wpisuje NIP. Nazwa i adres firmy pojawiają się same, a może je jeszcze poprawić przed zakupem.',
        en: 'Now a company in Poland buys his course. The buyer ticks I want a company invoice and types the NIP. The name and address appear on their own, and they can still edit them.',
      },
      shot: {
        name: 'krok-2-karta',
        alt: {
          pl: 'Kasa z zaznaczoną fakturą, numerem NIP i kartą z danymi firmy',
          en: 'Checkout with the invoice box ticked, a NIP and a card with the company details',
        },
      },
      async run(r, { locale, data, m }) {
        const page = r.page;
        await page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(page);
        // The register is answered by the film: made-up company, a second of waiting so the loading is seen.
        await page.route('**/api/gus/fetch-company-data', async (route) => {
          await new Promise((done) => setTimeout(done, 1000));
          await route.fulfill({ json: { success: true, data: { nazwa: data.company, ulica: data.street, nrNieruchomosci: '12', nrLokalu: '', miejscowosc: data.city, kodPocztowy: '00-001', nip } } });
        });
        const field = page.getByPlaceholder('you@example.com').first();
        await page.goto(`/${locale}/p/${slug}`, { timeout: 180_000 });
        await page.getByRole('button', { name: payButton(m) }).first().waitFor({ timeout: 120_000 });
        await r.arrive(page.getByRole('heading', { name: data.name }));
        await waitForHydration(field);
        await field.fill(email);
        await page.getByPlaceholder(/Kowalski|Doe|Smith/).fill('Anna Nowak');
        const want = page.getByRole('checkbox', { name: m('checkout.invoiceSection.wantInvoice') });
        await r.click(want, { act: () => want.check() });
        const number = page.locator('#nip');
        await r.type(number, nip);
        const card = page.getByTestId('buyer-company-card');
        await card.waitFor({ timeout: 30_000 });
        await r.look(card);
        await r.shot(this.shot.name, [page.getByTestId('invoice-section')], 12, 390);
      },
    },
    {
      say: {
        pl: 'Płaci kartą, a Tomek w Płatnościach widzi nazwę firmy, NIP i adres. Z tych danych powstaje faktura, w podłączonej Fakturowni albo ręcznie.',
        en: 'They pay by card, and in Payments Tom sees the company name, tax ID and address. The invoice is made from these, in Fakturownia or by hand.',
      },
      shot: {
        name: 'krok-3-panel',
        alt: {
          pl: 'Szczegóły płatności z nazwą firmy, numerem NIP i adresem nabywcy',
          en: 'Payment details with the buyer’s company name, tax ID and address',
        },
      },
      async run(r, { locale, m, signIn }) {
        const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const pay = r.page.getByRole('button', { name: payButton(m) }).first();
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(pay, { act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); }, wide: true });
        await signIn();
        const row = r.page.getByRole('row').filter({ hasText: email });
        const open = row.getByRole('button', { name: /szczegóły|details/i });
        const details = r.page.getByRole('region', { name: m('admin.payments.orderDetails.title') });
        if (pion) {
          // Vertical cut: the list has no company name, so the camera cuts straight to the details, while the narrator names them.
          await asLiveOrders(r.db);
          await r.page.goto(`/${locale}/dashboard/payments`, { timeout: 180_000 });
          await waitForHydration(open);
          await open.click();
          await r.arrive(details);
        } else {
          await r.go(`/${locale}/dashboard/payments`, row);
          await r.click(open, { wide: true });
        }
        await r.look(details);
        await r.shot(this.shot.name, [details], 8, 440);
      },
    },
  ],
};

const payButton = (m) => new RegExp(`^${m('checkout.payButton').split(' ')[0]}`);

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
}
