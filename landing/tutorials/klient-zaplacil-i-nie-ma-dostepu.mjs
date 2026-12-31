/** Film and pictures of the post: the seller finds the paid order, the buyer signs in with that address and opens the e-book. */
import { pion } from '../scripts/tutorial/pion.mjs';
import { asLiveOrders } from './skad-przychodza-kupujacy.mjs';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

const slug = 'kitchen-ebook';
const email = 'anna@example.com';

export default {
  data: {
    pl: { currency: 'PLN', price: 49, name: 'E-book: obiady na cały tydzień', text: 'Poniedziałek: zupa z soczewicy. Wtorek: kasza z warzywami.' },
    en: { currency: 'USD', price: 12, name: 'E-book: a week of dinners', text: 'Monday: lentil soup. Tuesday: grain bowl with vegetables.' },
  },

  async seed(db, { currency, price, name, text }) {
    const content_config = { content_items: [{ id: 'ebook', type: 'markdown_text', title: name, config: { markdown: text }, order: 0, is_active: true }] };
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: text, is_active: true, vat_rate: 23, content_delivery_type: 'content', content_config });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: '„Zapłaciłam i nic nie dostałam”. Co robisz? Basia otwiera Płatności i wpisuje adres klientki. Widzi zakup e-booka za czterdzieści dziewięć złotych ze statusem Zakończona, czyli pieniądze są.',
        en: '“I paid and got nothing.” What do you do? Beth opens Payments and types the customer’s email. She sees the e-book purchase for twelve dollars marked Completed, so the money is there.',
      },
      shot: { name: 'krok-1-platnosc', alt: { pl: 'Płatność za e-book z adresem klientki i statusem Zakończona', en: 'The e-book payment with the customer’s email and the status Completed' } },
      async run(r, { locale, m, signIn }) {
        // The purchase itself happens off camera, as a guest.
        await r.page.context().clearCookies({ name: /^sb-/ });
        await r.buy(slug, { locale, pay: payButton(m), offer: r.page.getByText(m('paymentStatus.magicLinkSent')) });
        await r.page.context().clearCookies({ name: /^sb-/ });
        // The vertical film has no room for the test badge next to the status.
        if (pion) await asLiveOrders(r.db);
        await signIn();
        const search = r.page.locator('#payment-search-filter');
        await r.go(`/${locale}/dashboard/payments`, search);
        await r.type(search, email);
        const row = r.page.locator('tbody tr').filter({ hasText: email }).first();
        await row.getByText(m('admin.payments.transactions.statuses.completed'), { exact: true }).waitFor({ timeout: 60_000 });
        await r.look(row);
        await r.shot(this.shot.name, [row.locator('td').nth(1), row.locator('td').nth(3)], 16, 1000);
      },
    },
    {
      say: {
        pl: 'Odpisuje: zaloguj się tym adresem. Klientka wchodzi na stronę logowania, wpisuje e-mail i prosi o link. Hasła nie potrzebuje.',
        en: 'She replies: sign in with that address. The customer opens the sign-in page, types her email and asks for a link. No password needed.',
      },
      async run(r, { locale, m }) {
        await mailbox().then((box) => box.deleteAllMessages());
        await r.page.context().clearCookies({ name: /^sb-/ });
        const field = r.page.locator('#email');
        await r.page.goto(`/${locale}/login`, { timeout: 180_000 });
        await field.waitFor({ timeout: 120_000 });
        await waitForHydration(field);
        // Before the first frame of this page is taken.
        await shopSignInForm(r.page, m);
        await r.arrive(field);
        await r.type(field, email);
        const terms = r.page.locator('#terms-checkbox');
        if (await terms.count()) await r.click(terms.locator('xpath=..'));
        const send = r.page.getByRole('button', { name: m('auth.sendMagicLink'), exact: true });
        const sent = r.page.getByText(m('productView.checkEmailForMagicLink'));
        await r.click(send, { act: async () => { await send.click(); await sent.first().waitFor({ timeout: 120_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'W poczcie czeka mail od sklepu. Klientka klika przycisk w środku i jest zalogowana.',
        en: 'An email from the shop is waiting. The customer clicks the button inside and she is signed in.',
      },
      // Captions go to the top, clear of the button in the mail.
      captionsHigh: true,
      async run(r, { locale, m }) {
        const { waitForEmail } = await mailbox();
        const mail = await waitForEmail(email, { timeout: 60_000 });
        await r.page.goto('about:blank');
        const to = locale === 'pl' ? 'Do' : 'To';
        const subject = locale === 'pl' ? 'Temat' : 'Subject';
        await r.page.setContent(`<meta charset="utf-8"><div style="font:16px system-ui;padding:12px 16px;background:#fff;color:#111">${to}: ${email}<br><b>${subject}: ${mail.Subject}</b></div>${mail.HTML}`);
        // The footer of a local stack carries its own address.
        await r.page.evaluate(() => [...document.querySelectorAll('p')].find((p) => p.textContent.includes('©'))?.closest('tr').remove());
        const button = r.page.getByRole('link', { name: /Potwierdź|Zaloguj|Confirm|Sign in|Log in/ }).first();
        await r.look(r.page.locator('body > div').first());
        const act = async () => {
          await button.click();
          await r.page.waitForURL((url) => url.protocol.startsWith('http'), { timeout: 180_000 });
          const confirm = r.page.getByRole('button', { name: m('auth.emailLinkConfirm.button') });
          // A second click is asked for when the link opens without the first browser's cookie.
          if (await confirm.waitFor({ timeout: 8000 }).then(() => true, () => false)) await confirm.click();
          // A first sign-in after a purchase asks the buyer to confirm the details from the order.
          const details = r.page.getByRole('button', { name: m('guestDetails.confirm') });
          const signedIn = r.page.waitForURL((url) => !url.pathname.includes('/auth/'), { timeout: 180_000 });
          await Promise.race([signedIn, details.waitFor({ timeout: 180_000 }).then(() => details.click())]);
          await signedIn;
        };
        await r.click(button, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'W Moich produktach ma swój e-book. Otwiera go i czyta. A gdyby w adresie była literówka, Basia nadałaby dostęp ręcznie w panelu.',
        en: 'Her e-book is in My Products. She opens it and reads. And if the address had a typo, Beth would grant access by hand in the panel.',
      },
      shot: { name: 'krok-2-moje-produkty', alt: { pl: 'Moje produkty klientki z kupionym e-bookiem', en: 'The customer’s My Products page with the e-book they bought' } },
      async run(r, { locale, data }) {
        const title = r.page.getByRole('heading', { name: data.name, exact: true }).first();
        await r.go(`/${locale}/my-products`, title);
        const card = title.locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]');
        await r.look(card);
        await r.shot(this.shot.name, [card], 10, 440);
        const text = r.page.getByText(data.text).first();
        await r.click(card.locator('a').first(), { act: async () => { await card.locator('a').first().click(); await text.waitFor({ timeout: 120_000 }); }, wide: true });
        await r.look(text);
      },
    },
  ],
};

const payButton = (m) => new RegExp(`^${m('checkout.payButton').split(' ')[0]}`);

/** The film's stack also allows password sign-in, for tests. Show the form as a real shop does: the link button alone, with its own wording. */
async function shopSignInForm(page, m) {
  await page.addStyleTag({ content: 'div:has(> #password), form button[type="submit"] { display: none !important }' });
  await page.evaluate(([hint, ownHint, link, ownLink]) => {
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node; (node = texts.nextNode()); ) {
      if (node.nodeValue === hint) node.nodeValue = ownHint;
      if (node.nodeValue === link) {
        node.nodeValue = ownLink;
        node.parentElement.className = node.parentElement.closest('form').querySelector('button[type="submit"]').className;
      }
    }
  }, [m('auth.buyerPasswordLoginHint'), m('auth.magicLinkLoginHint'), m('auth.emailSignInLink'), m('auth.sendMagicLink')]);
}

/** The stack of the film has its own mailbox; the helper reads the address when it is imported. */
async function mailbox() {
  process.env.MAILPIT_URL = 'http://127.0.0.1:45624';
  return import('../../admin-panel/tests/helpers/mailpit.ts');
}
