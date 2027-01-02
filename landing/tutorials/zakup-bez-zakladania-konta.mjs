/** Film and pictures of the post: a guest pays, the link arrives by email, one click opens the product. No password on the way. */
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

const slug = 'weekly-planner';
const email = 'anna@example.com';

export default {
  data: {
    pl: { currency: 'PLN', price: 29, name: 'Planer tygodnia do druku', text: 'Poniedziałek: zakupy. Wtorek: porządki. Środa: czas dla siebie.' },
    en: { currency: 'USD', price: 9, name: 'Printable weekly planner', text: 'Monday: shopping. Tuesday: tidying up. Wednesday: time for yourself.' },
  },

  async seed(db, { currency, price, name, text }) {
    const content_config = { content_items: [{ id: 'planner', type: 'markdown_text', title: name, config: { markdown: text }, order: 0, is_active: true }] };
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: text, is_active: true, vat_rate: 23, content_delivery_type: 'content', content_config });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Czy żeby to kupić, muszę zakładać konto? Nie. Na stronie planera wystarczy adres e-mail, imię i karta. Żadnego hasła do wymyślania i żadnej rejestracji przed płatnością.',
        en: 'Do I have to create an account to buy this? No. On the planner page an email address, a name and a card are enough. No password to invent and no sign-up before paying.',
      },
      shot: { name: 'krok-1-kasa', alt: { pl: 'Kasa z polami na e-mail i imię, bez hasła', en: 'Checkout with fields for email and name, no password' } },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        const field = r.page.getByPlaceholder('you@example.com').first();
        const pay = r.page.getByRole('button', { name: payButton(m) }).first();
        await r.page.goto(`/${locale}/p/${slug}`, { timeout: 180_000 });
        await pay.waitFor({ timeout: 120_000 });
        await r.arrive(r.page.getByRole('heading', { name: data.name }));
        await waitForHydration(field);
        await r.type(field, email);
        const who = r.page.getByPlaceholder(/Kowalski|Doe|Smith/);
        await r.type(who, 'Anna Nowak');
        const total = r.page.getByText(m('checkout.total'), { exact: true }).last().locator('xpath=ancestor::div[contains(@class,"justify-between")][1]');
        await r.shot(this.shot.name, [total, field, who], 16, 440);
      },
    },
    {
      say: {
        pl: 'Anna płaci jako gość. Po chwili widzi, że link do logowania poszedł na jej adres. Może już zamknąć tę kartę, bo link czeka w skrzynce.',
        en: 'Anna pays as a guest. A moment later she sees that the sign-in link went to her address. She can close the tab now, because the link is waiting in her inbox.',
      },
      async run(r, { locale, m }) {
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(slug, { locale, pay: payButton(m), offer: sent });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Otwiera pocztę. W mailu klika przycisk Potwierdź email i od razu jest przy swoim planerze.',
        en: 'She opens her email, clicks Confirm email and is right at her planner.',
      },
      shot: { name: 'krok-2-mail', alt: { pl: 'Mail z przyciskiem Potwierdź email', en: 'The email with the Confirm email button' } },
      async run(r, { locale, data, m }) {
        // The stack of the film has its own mailbox; the helper reads the address when it is imported.
        process.env.MAILPIT_URL = 'http://127.0.0.1:45624';
        const { waitForEmail } = await import('../../admin-panel/tests/helpers/mailpit.ts');
        const mail = await waitForEmail(email, { timeout: 60_000 });
        const to = locale === 'pl' ? 'Do' : 'To';
        const subject = locale === 'pl' ? 'Temat' : 'Subject';
        await r.page.goto('about:blank');
        await r.page.setContent(`<meta charset="utf-8"><div style="font:16px system-ui;padding:12px 16px;background:#fff;color:#111">${to}: ${email}<br><b>${subject}: ${mail.Subject}</b></div>${mail.HTML}`);
        // The footer of a local stack carries its own address.
        await r.page.evaluate(() => [...document.querySelectorAll('p')].find((p) => p.textContent.includes('©'))?.closest('tr').remove());
        const button = r.page.getByRole('link', { name: locale === 'pl' ? 'Potwierdź email' : 'Confirm email' });
        // The whole message first, so the subject is read before the camera goes to the button.
        await r.look(r.page.locator('body > div').first());
        await r.look(button);
        await r.shot(this.shot.name, [r.page.locator('body > div').first(), button], 16, 440);
        const text = r.page.getByText(data.text);
        const open = r.page.getByText(m('paymentStatus.openPurchase'), { exact: true });
        const act = async () => {
          await button.click();
          // A first sign-in after a purchase asks the buyer to confirm the details from the order.
          const details = r.page.getByRole('button', { name: m('guestDetails.confirm') });
          await text.or(open).or(details).first().waitFor({ timeout: 180_000 });
          if (await details.isVisible()) await details.click();
          await text.or(open).first().waitFor({ timeout: 180_000 });
          if (await open.isVisible()) await open.click();
          await text.first().waitFor({ timeout: 180_000 });
        };
        await r.click(button, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Planer jest otwarty, a hasła po drodze nie było. Za drugim razem płaci na ten sam adres i znajduje wszystko w Moich produktach.',
        en: 'The planner is open, and there was no password on the way. Next time she pays with the same address and finds everything in My Products.',
      },
      shot: { name: 'krok-3-produkt', alt: { pl: 'Otwarty planer po kliknięciu linku z maila', en: 'The open planner after clicking the link in the email' } },
      async run(r, { data }) {
        const text = r.page.getByText(data.text).first();
        await r.look(text);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.name }).first(), text], 16, 440);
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
