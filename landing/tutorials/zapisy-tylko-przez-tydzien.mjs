/** Film and pictures of the post: the two sale dates typed in the product, the waitlist a visitor sees after closing, the delivery in the webhook log. */
import { publicReceiver } from '../scripts/tutorial/tunnel.mjs';

let receiver;
const day = 86_400_000;

/** Next Monday 8:00 and that Sunday 23:59, in the form the date fields take. */
function nextWeek() {
  const monday = new Date(Date.now() + ((8 - new Date().getDay()) % 7 || 7) * day);
  const local = (date, time) => `${date.toLocaleDateString('sv-SE')}T${time}`;
  return [local(monday, '08:00'), local(new Date(monday.getTime() + 6 * day), '23:59')];
}

export default {
  data: {
    pl: { slug: 'kurs-foto', name: 'Kurs fotografii w grupie', price: 390, currency: 'PLN', text: 'Sześć spotkań na żywo. Cena: 390 zł.', buyer: 'ewa@example.com', url: 'https://n8n.example.com/webhook/lista' },
    en: { slug: 'photo-course', name: 'Group photography course', price: 120, currency: 'USD', text: 'Six live sessions. Price: $120.', buyer: 'emma@example.com', url: 'https://n8n.example.com/webhook/waitlist' },
  },

  async seed(db, { slug, name, price, currency, text }) {
    receiver ??= await publicReceiver();
    const product = await db.from('products').insert({ name, slug, price, currency, description: text, is_active: true, ...(currency === 'PLN' ? { vat_rate: 23 } : {}) });
    if (product.error) throw product.error;
    const { error } = await db.from('webhook_endpoints').insert({ url: receiver.url, events: ['waitlist.signup'], secret: 'example-secret', is_active: true });
    if (error) throw error;
  },
  close: () => receiver?.close(),

  steps: [
    {
      say: {
        pl: 'Jak otworzyć zapisy na tydzień i nie pilnować zamknięcia? Magda prowadzi kurs fotografii w grupie. Otwiera produkt i w sekcji Sprzedaż i rozliczenia wpisuje dwa dni: Dostępny od poniedziałku i Dostępny do niedzieli. Włącza zapis na listę oczekujących i zapisuje.',
        en: 'How do you open enrollment for one week without watching the clock? Megan teaches a group photography course. She opens the product and under Sales and settlement types two dates: Available From Monday and Available Until Sunday. She switches on the waitlist signup and saves.',
      },
      shot: { name: 'krok-1-daty', alt: { pl: 'Pola Dostępny od i Dostępny do z datami oraz włączony zapis na listę oczekujących', en: 'The Available From and Available Until dates with the waitlist signup switched on' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        const section = r.page.getByRole('navigation', { name: m('admin.products.form.sections.nav') }).getByRole('button', { name: new RegExp(`^${m('admin.products.form.sections.sales.title')}`) });
        await r.click(section, { wide: true });
        const dates = r.page.locator('input[type="datetime-local"]:visible');
        const [from, until] = nextWeek();
        await r.click(dates.first(), { act: () => dates.first().fill(from) });
        await r.click(dates.nth(1), { act: () => dates.nth(1).fill(until) });
        const waitlist = r.page.getByRole('checkbox', { name: new RegExp(m('admin.products.form.waitlist.enableWaitlist')) });
        await r.click(waitlist, { act: () => waitlist.check() });
        await r.shot(this.shot.name, [dates.first().locator('xpath=ancestor::div[contains(@class,"grid")][1]'), waitlist.locator('xpath=..')], 14, 440);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await r.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Tydzień mija i sprzedaż zamyka się sama. Ewa otwiera stronę dzień po terminie. Zamiast płatności widzi, że produkt nie jest już dostępny, i zapis na listę. Wpisuje e-mail, akceptuje regulamin i klika Powiadom mnie.',
        en: 'The week passes and sales close on their own. Emma opens the page a day too late. Instead of a checkout she sees that the product is no longer available, and a waitlist. She types her email, accepts the terms and clicks Notify Me.',
      },
      shot: { name: 'krok-2-lista', alt: { pl: 'Strona kursu po terminie z formularzem zapisu na listę i potwierdzeniem', en: 'The course page after closing with the waitlist form and the confirmation' } },
      async run(r, { locale, data, m }) {
        // A week later: the window that was just typed in now lies in the past.
        const { error } = await r.db.from('products')
          .update({ available_from: new Date(Date.now() - 8 * day).toISOString(), available_until: new Date(Date.now() - day).toISOString() })
          .eq('slug', data.slug);
        if (error) throw error;
        await r.page.context().clearCookies({ name: /^sb-/ });
        const email = r.page.locator('#email');
        await r.go(`/${locale}/p/${data.slug}`, email);
        await r.look(r.page.getByText(m('waitlist.productNoLongerAvailable')));
        await r.type(email, data.buyer);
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
        pl: 'Adres Ewy idzie od razu do programu do maili, a Magda widzi go w logach webhooka. Przed kolejną edycją pisze do tej listy i zmienia obie daty. Kto kupił wcześniej, nadal ma dostęp.',
        en: 'Emma’s address goes straight to the email tool, and Megan sees it in the webhook log. Before the next round she writes to that list and changes both dates. Everyone who bought keeps their access.',
      },
      shot: { name: 'krok-3-adres', alt: { pl: 'Log webhooka z adresem osoby zapisanej na listę', en: 'The webhook log with the address of the person who joined the waitlist' } },
      async run(r, { locale, data, m, signIn }) {
        // The reader's address stays on screen instead of the temporary public one.
        await r.page.route('**/api/v1/webhooks**', async (route) => {
          const response = await route.fetch();
          await route.fulfill({ response, body: (await response.text()).replaceAll(receiver.url, data.url) });
        });
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const logs = r.page.getByRole('button', { name: new RegExp(`^${m('admin.webhooks.logsLabel').split(' {')[0]} `) });
        await r.go(`/${locale}/dashboard/webhooks`, logs);
        await r.click(logs, { wide: true });
        const dialog = r.page.getByRole('dialog');
        await r.click(dialog.getByRole('button', { name: 'waitlist.signup' }));
        const payload = dialog.locator('pre').first();
        await r.page.addStyleTag({ content: '[role="dialog"] pre { height: auto !important; white-space: pre-wrap; word-break: break-all }' });
        await payload.getByText(data.buyer).waitFor({ timeout: 60_000 });
        await r.look(payload);
        await r.shot(this.shot.name, [payload], 8, 440);
      },
    },
  ],
};
