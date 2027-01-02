import { pion } from '../scripts/tutorial/pion.mjs';
import { nameShop } from './alternatywa-dla-kajabi.mjs';
/** Film and pictures of the post: a town office orders five seats for a school by bank transfer, the seller marks the payment. */
const slug = 'training';
const email = 'urzad@example.com';
const account = 'PL61 1090 1014 0000 0712 1981 2874';

export default {
  // Vertical cut: the seller clicks in the last column of Payments.
  columns: { payments: [2, 3, 4, 8] },
  data: {
    pl: {
      name: 'Szkolenie z obsługi mieszkańców', holder: 'Tomek Szkolenia', first: 'Anna', last: 'Nowak',
      town: ['Gmina Przykładowa', 'Rynek 1', '00-001', 'Przykładowo'],
      school: ['Szkoła Podstawowa w Przykładowie', 'Szkolna 2', '00-001', 'Przykładowo'],
    },
    en: {
      name: 'Resident service training', holder: 'Tom Training', title: 'Order {order_number}', first: 'Anna', last: 'Nowak',
      town: ['Town of Sampleton', 'Rynek 1', '00-001', 'Sampleton'],
      school: ['Sampleton Primary School', 'Szkolna 2', '00-001', 'Sampleton'],
    },
  },

  async seed(db, { name, holder }) {
    // Vertical cut: the first frame shows the shop's name, and the seller here is not Ania.
    if (pion) await nameShop(db, holder);
    const { error } = await db.from('products').insert({
      name, slug, price: 400, currency: 'PLN', description: name, is_active: true, vat_rate: 23,
      checkout_profile: {
        v: 1,
        modules: [
          { id: 'buyer', types: ['organization'], bank_transfer_for: ['organization'] },
          { id: 'recipient', for: ['organization'] },
          { id: 'quantity', min: 1, max: 20, mode: 'checkout' },
        ],
      },
    });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Gmina chce pięć miejsc na szkoleniu i zapłaci przelewem po fakturze. Jak to sprzedać? Tomek włącza w ustawieniach przelew tradycyjny i wpisuje numer konta.',
        en: 'A town office wants five training seats and will pay by bank transfer against an invoice. How do you sell that? Tom turns on bank transfers in the settings and enters the account number.',
      },
      shot: {
        name: 'krok-1-konto',
        alt: {
          pl: 'Ustawienia przelewu tradycyjnego: włączony przelew, odbiorca i numer rachunku',
          en: 'Bank transfer settings: transfers enabled, account holder and account number',
        },
      },
      async run(r, { locale, data, m }) {
        const tab = r.page.getByRole('button', { name: /^(Płatności|Payments)$/ }).first();
        await r.go(`/${locale}/dashboard/settings`, tab);
        await r.click(tab, { wide: true });
        const region = r.page.getByRole('region', { name: m('bankTransfer.title'), exact: true });
        const enable = region.getByLabel(m('bankTransfer.bank_transfer_enabled'));
        // The saved settings arrive a moment after the form; typing earlier would be overwritten.
        await region.locator('button:enabled', { hasText: m('bankTransfer.save') }).waitFor();
        await r.click(enable, { act: () => enable.check() });
        await r.type(region.getByLabel(m('bankTransfer.bank_account_holder')), data.holder);
        const number = region.getByLabel(m('bankTransfer.bank_account_number'));
        await r.type(number, account);
        if (data.title) await region.getByLabel(m('bankTransfer.bank_transfer_title_template')).fill(data.title);
        await r.shot(this.shot.name, [region.getByRole('heading').first(), enable.locator('xpath=..'), region.getByLabel(m('bankTransfer.bank_account_holder')).locator('xpath=..'), number.locator('xpath=..')], 14, 390);
        const save = region.getByRole('button', { name: m('bankTransfer.save'), exact: true });
        const act = async () => {
          await save.click();
          await region.getByText(m('bankTransfer.saved'), { exact: true }).waitFor();
        };
        await r.click(save, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Urzędniczka z gminy wybiera pięć miejsc i przelew, podaje dane gminy, a jako odbiorcę szkołę. Po zamówieniu od razu widzi numer konta, kwotę i termin.',
        en: 'At checkout the clerk picks five seats and bank transfer, enters the town’s details and names the school as recipient. After ordering she sees the account, amount and deadline.',
      },
      shot: {
        name: 'krok-2-dane',
        alt: {
          pl: 'Strona zamówienia z danymi do przelewu: odbiorca, numer rachunku, kwota i termin płatności',
          en: 'Order page with transfer details: account holder, account number, amount and deadline',
        },
      },
      async run(r, { locale, data, m }) {
        const page = r.page;
        await page.context().clearCookies({ name: /^sb-/ });
        page.setDefaultTimeout(120_000);
        await page.route('**/api/gus/fetch-company-data', (route) => route.fulfill({ status: 404, json: { success: false, code: 'NOT_FOUND' } }));
        const quantity = page.locator('#checkoutQuantity');
        await r.go(`/${locale}/checkout/${slug}`, quantity);
        await r.type(quantity, '5');
        const transfer = page.getByRole('radio', { name: new RegExp(m('bankTransfer.transfer').split(' (')[0]) });
        await r.click(transfer, { act: () => transfer.check(), wide: true });
        await page.locator('[id="buyer.first_name"]').fill(data.first);
        await page.locator('[id="buyer.last_name"]').fill(data.last);
        const fill = async (ids, values) => {
          for (const [i, id] of ids.entries()) await page.locator(`#${id}`).fill(values[i]);
        };
        await r.type(page.locator('#nip'), '1234563218');
        await fill(['companyName', 'address', 'postalCode', 'city'], data.town);
        await r.look(page.locator('#companyName'));
        const other = page.locator('#wantRecipient');
        await r.click(other, { act: () => other.check() });
        await r.type(page.locator('#recipientNip'), '1111111111');
        await fill(['recipientCompanyName', 'recipientAddress', 'recipientPostalCode', 'recipientCity'], data.school);
        await r.look(page.locator('#recipientCompanyName'));
        await page.getByLabel('Email', { exact: true }).fill(email);
        const terms = page.getByRole('checkbox', { name: /Zgadzam|I agree/ });
        if (await terms.count()) await terms.first().check();
        const submit = page.getByRole('button', { name: m('bankTransfer.placeOrder') });
        const instructions = page.getByRole('region', { name: m('bankTransfer.instructions') });
        const act = async () => {
          await submit.click();
          await instructions.waitFor();
        };
        await r.click(submit, { act, wide: true });
        await r.look(instructions);
        // Vertical cut: hold the transfer details while the voice names them.
        if (pion) for (let i = 0; i < 4; i++) await r.look(instructions);
        await r.shot(this.shot.name, [instructions], 8, 390);
      },
    },
    {
      say: {
        pl: 'Gdy pieniądze są na koncie, Tomek otwiera zamówienie, wpisuje datę wpływu i klika Oznacz jako opłacone.',
        en: 'When the money is in his account, Tom opens the order, enters the date received and clicks Mark as paid.',
      },
      shot: {
        name: 'krok-3-wplata',
        alt: {
          pl: 'Zamówienie w panelu: zaksięgowana kwota, data wpływu i przycisk Oznacz jako opłacone',
          en: 'Order in the panel: booked amount, date received and the Mark as paid button',
        },
      },
      async run(r, { locale, m, signIn }) {
        await signIn();
        const row = r.page.getByRole('row').filter({ hasText: email });
        await r.go(`/${locale}/dashboard/payments`, row);
        await r.click(row.getByRole('button', { name: /szczegóły|details/i }), { wide: true });
        const form = r.page.locator('[data-tour="unpaid-mark-paid"]');
        const date = form.locator('input[type=date]');
        await r.click(date, { act: () => date.fill(new Date().toISOString().slice(0, 10)) });
        await r.shot(this.shot.name, [form], 14, 390);
        const pay = form.getByRole('button', { name: m('bankTransfer.markPaid') });
        const act = async () => {
          await pay.click();
          await form.waitFor({ state: 'detached' });
        };
        await r.click(pay, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'W tym samym oknie widzi, że nabywcą jest gmina, a odbiorcą szkoła. Te dane trafiają na fakturę.',
        en: 'The same window shows that the town is the buyer and the school the recipient. These details go on the invoice.',
      },
      async run(r, { m }) {
        const details = r.page.getByRole('region', { name: m('admin.payments.orderDetails.title') });
        await r.look(details);
        await r.look(details.getByRole('heading', { name: m('admin.payments.orderDetails.recipient') }).locator('..'));
      },
    },
  ],
};
