/** Film and pictures of the post: a free checklist asked for, the mail never opened, claimed by the next sign-in; then the seller's view. */
import { preparePage, setupShop } from './faktura-ze-zwolnieniem-z-vat.mjs';

export default {
  data: {
    pl: { shop: 'Sklep Oli', currency: 'PLN', slug: 'checklista-startu', name: 'Checklista startu', other: 'Planer premiery', otherSlug: 'planer-premiery', email: 'anna@example.com', text: 'Krok 1: wybierz jeden produkt. Krok 2: napisz, komu pomaga.' },
    en: { shop: 'Olivia’s Shop', currency: 'USD', slug: 'launch-checklist', name: 'Launch checklist', other: 'Launch planner', otherSlug: 'launch-planner', email: 'emma@example.com', text: 'Step 1: pick one product. Step 2: write down whom it helps.' },
  },

  async seed(db, { shop, currency, slug, name, other, otherSlug, text }) {
    await setupShop(db, { shop, currency });
    const content_config = { content_items: [{ id: 'list', type: 'markdown_text', title: name, config: { markdown: text }, order: 0, is_active: true }] };
    const { error } = await db.from('products').insert([
      { name, slug, price: 0, currency, description: shop, is_active: true, content_delivery_type: 'content', content_config },
      { name: other, slug: otherSlug, price: 29, currency, description: shop, is_active: true, content_delivery_type: 'content', content_config },
    ]);
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Klientka zapisała się po darmową checklistę i nic nie ma? Anna wpisuje adres i klika Wyślij magiczny link. Potem zamyka kartę i maila nie otwiera.',
        en: 'A reader signed up for a free checklist and got nothing? Emma types her email and clicks Send Magic Link. Then she closes the tab and never opens the message.',
      },
      shot: { name: 'zapis', alt: { pl: 'Po zapisie Anna widzi prośbę o sprawdzenie skrzynki', en: 'After signing up Emma is asked to check her inbox' } },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await preparePage(r.page, data.shop);
        const send = r.page.getByRole('button', { name: m('checkout.sendMagicLink') });
        await r.go(`/${locale}/p/${data.slug}`, send);
        await r.type(r.page.getByPlaceholder(m('checkout.emailAddress'), { exact: true }), data.email);
        const sent = r.page.getByText(m('checkout.checkEmailForMagicLink')).or(r.page.getByText(data.email)).first();
        await r.click(send, { act: async () => { await send.click(); await send.waitFor({ state: 'hidden', timeout: 120_000 }); }, wide: true });
        await r.look(sent);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByRole('heading').first(), sent], 40, 440);
      },
    },
    {
      say: {
        pl: 'Następnego dnia Anna wchodzi na stronę logowania, podaje ten sam adres i prosi o nowy link. Nie potrzebuje hasła.',
        en: 'The next day Emma opens the login page, enters the same address and asks for a new link. She needs no password.',
      },
      shot: { name: 'logowanie', alt: { pl: 'Strona logowania z adresem Anny i przyciskiem Wyślij magiczny link', en: 'Login page with Emma’s address and the Send Magic Link button' } },
      async run(r, { locale, data, m }) {
        process.env.MAILPIT_URL = 'http://127.0.0.1:45624';
        const { deleteAllMessages, waitForEmail } = await import('../../admin-panel/tests/helpers/mailpit.ts');
        await waitForEmail(data.email, { timeout: 60_000 });
        await deleteAllMessages(); // Isolated film mailbox: the first mail counts as lost.
        await r.page.context().clearCookies();
        await preparePage(r.page, data.shop);
        const send = r.page.getByRole('button', { name: m('auth.sendMagicLink') });
        await r.go(`/${locale}/login`, send);
        const field = r.page.locator('input[type="email"]');
        await r.type(field, data.email);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [field, send], 60, 440);
        await r.click(send, { act: async () => { await send.click(); await waitForEmail(data.email, { timeout: 60_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Otwiera najnowszą wiadomość i klika przycisk. Checklista czeka w Moich produktach, mimo że pierwszego maila nie ruszyła.',
        en: 'She opens the newest message and clicks the button. The checklist is waiting in My Products, even though she never touched the first email.',
      },
      shot: { name: 'moje-produkty', alt: { pl: 'Moje produkty Anny z darmową checklistą', en: 'Emma’s My Products page with the free checklist' } },
      async run(r, { locale, data }) {
        const { waitForEmail } = await import('../../admin-panel/tests/helpers/mailpit.ts');
        const mail = await waitForEmail(data.email, { timeout: 60_000 });
        const [to, subject] = locale === 'pl' ? ['Do', 'Temat'] : ['To', 'Subject'];
        await r.page.goto('about:blank');
        await r.page.setContent(`<meta charset="utf-8"><div style="font:16px system-ui;padding:12px 16px;background:#fff;color:#111">${data.shop}<br>${to}: ${data.email}<br><b>${subject}: ${mail.Subject}</b></div>${mail.HTML}`);
        // The footer of a local stack carries its own address.
        await r.page.evaluate(() => [...document.querySelectorAll('p')].find((p) => p.textContent.includes('©'))?.closest('tr').remove());
        const button = r.page.locator('a[href*="token"]').first();
        await r.look(button);
        const card = r.page.getByRole('heading', { name: data.name }).or(r.page.getByText(data.name, { exact: true })).first();
        await r.click(button, { act: async () => { await button.click(); await card.waitFor({ timeout: 180_000 }); }, wide: true });
        await r.arrive(card);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByRole('heading').first(), card], 60, 440);
      },
    },
    {
      say: {
        pl: 'A Ola? W Użytkownikach szuka adresu Anny i otwiera Zarządzaj dostępem. Widzi checklistę, a gdyby jej brakowało, klika Dodaj nowy dostęp.',
        en: 'And Olivia? In Users she searches for Emma’s address and opens Manage Access. She sees the checklist, and if it were missing, she would click Add New Access.',
      },
      shot: { name: 'panel-dostep', alt: { pl: 'Okno Zarządzaj dostępem użytkownika z checklistą Anny i przyciskiem Dodaj nowy dostęp', en: 'Manage User Access window with Emma’s checklist and the Add New Access button' } },
      async run(r, { locale, data, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const manage = r.page.getByRole('button', { name: m('admin.users.manageAccessLabel').replace('{email}', data.email) });
        await r.go(`/${locale}/dashboard/users`, manage);
        const search = r.page.getByPlaceholder(m('admin.users.searchPlaceholder'));
        await r.type(search, data.email);
        await r.click(manage, { wide: true });
        const dialog = r.page.getByRole('dialog');
        const add = dialog.getByRole('button', { name: m('admin.users.accessModal.addNewAccess') });
        const owned = dialog.getByText(data.name, { exact: true }).first();
        await r.look(owned);
        await r.look(add);
        await r.shot(this.shot.name, [dialog.getByRole('heading').first(), owned, add], 16, 440);
      },
    },
  ],
};
