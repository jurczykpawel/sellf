/** Film and pictures of the post: the waitlist switched on in the product, a sign-up on the course page, the delivery in the webhook log. */
import { publicReceiver } from '../scripts/tutorial/tunnel.mjs';

const slug = 'pottery';
let receiver;

export default {
  data: {
    pl: { name: 'Kurs ceramiki', price: 199, currency: 'PLN', text: 'Pierwsze lekcje od 1 marca. Cena: 199 zł.', url: 'https://n8n.example.com/webhook/lista' },
    en: { name: 'Pottery course', price: 49, currency: 'USD', text: 'First lessons from 1 March. Price: $49.', url: 'https://n8n.example.com/webhook/waitlist' },
  },

  async seed(db, { name, price, currency, text }) {
    receiver ??= await publicReceiver();
    const product = await db.from('products').insert({ name, slug, price, currency, description: text, is_active: true, vat_rate: 23 });
    if (product.error) throw product.error;
    const { error } = await db.from('webhook_endpoints').insert({ url: receiver.url, events: ['waitlist.signup'], secret: 'example-secret', is_active: true });
    if (error) throw error;
  },
  close: () => receiver?.close(),

  steps: [
    {
      say: {
        pl: 'Czy ktoś kupi Twój kurs, zanim go nagrasz? Ola ma przed sobą czterdzieści godzin pracy, więc najpierw to sprawdza. Otwiera produkt, włącza zapis na listę oczekujących, odznacza, że jest aktywny, i zapisuje.',
        en: 'Will anyone buy your course before you record it? Ola faces forty hours of work, so she checks first. She opens the product, switches on the waitlist signup, unticks the active box and saves the product.',
      },
      shot: { name: 'krok-1-przelacznik', alt: { pl: 'Włączony zapis na listę oczekujących i odznaczony aktywny produkt', en: 'The waitlist signup switched on and the active product box unticked' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        const section = r.page.getByRole('navigation', { name: m('admin.products.form.sections.nav') }).getByRole('button', { name: new RegExp(`^${m('admin.products.form.sections.sales.title')}`) });
        await r.click(section, { wide: true });
        const waitlist = r.page.getByRole('checkbox', { name: new RegExp(m('admin.products.form.waitlist.enableWaitlist')) });
        await r.click(waitlist, { act: () => waitlist.check() });
        const active = r.page.locator('#is_active');
        await r.click(active, { act: () => active.uncheck() });
        await r.shot(this.shot.name, [waitlist.locator('xpath=..'), active.locator('xpath=..')], 14, 440);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await r.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Klientka otwiera stronę kursu. W opisie widzi cenę i termin, obok jest formularz. Wpisuje e-mail, akceptuje regulamin i klika Powiadom mnie. Jest na liście.',
        en: 'A customer opens the course page. The description gives the price and the start date, and there is a form next to it. She types her email, accepts the terms and clicks Notify Me. She is on the list.',
      },
      shot: { name: 'krok-2-strona', alt: { pl: 'Strona kursu z ceną w opisie, formularzem i potwierdzeniem zapisu', en: 'The course page with the price in the description, the form and the confirmation' } },
      async run(r, { locale, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const email = r.page.locator('#email');
        await r.go(`/${locale}/p/${slug}`, email);
        await r.type(email, 'ania@example.com');
        // The real checkbox is hidden under the drawn one, so the click goes to the drawn one.
        await r.click(r.page.locator('#terms-checkbox').locator('xpath=..'));
        const notify = r.page.getByRole('button', { name: m('waitlist.notifyMe') });
        const done = r.page.getByText(m('waitlist.signupSuccess'));
        await r.click(notify, { act: async () => { await notify.click(); await done.waitFor({ timeout: 120_000 }); }, wide: true });
        await r.look(done);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByTestId('waitlist-product-info'), r.page.getByTestId('waitlist-form-panel')], 8, 440);
      },
    },
    {
      say: {
        pl: 'Zapis od razu leci do Twojego programu do maili, a w logach webhooka widać udaną wysyłkę. W dniu startu to Ty piszesz do listy. Kto naprawdę kupi, pokaże przedsprzedaż pierwszych miejsc.',
        en: 'The sign-up goes straight to your email tool, and the webhook log shows the successful delivery. On launch day you write to the list. A presale of the first seats will show who really buys.',
      },
      shot: { name: 'krok-3-logi', alt: { pl: 'Logi webhooka z udaną wysyłką zapisu na listę', en: 'Webhook logs with a successful waitlist delivery' } },
      async run(r, { locale, data, m, signIn }) {
        // The reader's address stays on screen instead of the temporary public one.
        await r.page.route('**/api/v1/webhooks**', async (route) => {
          const response = await route.fetch();
          await route.fulfill({ response, body: (await response.text()).replaceAll(receiver.url, data.url) });
        });
        await signIn();
        const logs = r.page.getByRole('button', { name: new RegExp(`^${m('admin.webhooks.logsLabel').split(' {')[0]} `) });
        await r.go(`/${locale}/dashboard/webhooks`, logs);
        await r.click(logs, { wide: true });
        const dialog = r.page.getByRole('dialog');
        const row = dialog.getByText('200').first();
        await r.look(row);
        await r.shot(this.shot.name, [row, dialog.getByRole('heading').first()], 8, 440);
      },
    },
  ],
};
