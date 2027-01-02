const slug = 'weekly-planner';
const email = 'anna@example.com';

export default {
  data: {
    pl: { currency: 'PLN', shop: 'Sklep Leny', price: 29, name: 'Planer tygodnia do druku', text: 'Poniedziałek: zakupy. Wtorek: porządki. Środa: czas dla siebie.' },
    en: { currency: 'USD', shop: 'Lena’s Shop', price: 7, name: 'Printable weekly planner', text: 'Monday: shopping. Tuesday: tidying up. Wednesday: time for yourself.' },
  },

  async seed(db, { currency, price, name, text, shop }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }

    const content_config = { content_items: [{ id: 'planner', type: 'markdown_text', title: name, config: { markdown: text }, order: 0, is_active: true }] };
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: shop, is_active: true, vat_rate: currency === 'PLN' ? 23 : null, content_delivery_type: 'content', content_config });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Dlaczego do mnie mail dochodzi, a do klientki nie? Anna kupiła planer za dwadzieścia dziewięć złotych. Na telefonie widzi prośbę, żeby zajrzała też do spamu.',
        en: 'Why do I get the email when my customer doesn’t? Anna paid seven dollars for a weekly planner. The page on her phone reminds her to check spam too.',
      },
      async run(r, { locale, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(slug, { locale, pay: payButton(m), offer: sent });
        await r.look(sent.locator('..'));
        await r.look(r.page.getByText(m('paymentStatus.toAccessYourProduct')).locator('..'));
      },
    },
    {
      say: {
        pl: 'Jeśli wiadomości dostajesz tylko Ty, podłącz w Supabase własną pocztę i potwierdź domenę u dostawcy. Lena już to zrobiła. Po minucie Anna klika Wyślij link ponownie.',
        en: 'If only you get the messages, connect your email service to Supabase and verify your domain with your provider. Lena has done that. After a minute Anna clicks Resend login link.',
      },
      shot: { name: 'krok-1-link', alt: { pl: 'Po zakupie Anna widzi adres i przycisk Wyślij link ponownie', en: 'Anna’s email address and the Resend login link button after checkout' } },
      async run(r, { m }) {
        process.env.MAILPIT_URL = 'http://127.0.0.1:45624';
        const { deleteAllMessages } = await import('../../admin-panel/tests/helpers/mailpit.ts');
        const resend = r.page.getByRole('button', { name: m('paymentStatus.resendLoginLink'), exact: true });
        await resend.waitFor({ timeout: 100_000 });
        await deleteAllMessages(); // Isolated film mailbox. Only show the requested copy.
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent')).locator('..');
        await r.look(sent);
        await r.look(resend);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [sent, resend.locator('..')], 20, 440);
        await r.click(resend, { wide: true });
      },
    },
    {
      say: {
        pl: 'W poczcie szuka nazwy sklepu Leny. Otwiera najnowszą wiadomość i klika przycisk w środku.',
        en: 'She searches her mailbox for Lena’s shop, opens the newest message and clicks the button inside.',
      },
      async run(r, { locale, data, m }) {
        // The stack of the film has its own mailbox; the helper reads the address when it is imported.
        process.env.MAILPIT_URL = 'http://127.0.0.1:45624';
        const { waitForEmail } = await import('../../admin-panel/tests/helpers/mailpit.ts');
        const mail = await waitForEmail(email, { timeout: 60_000 });
        const to = locale === 'pl' ? 'Do' : 'To';
        const subject = locale === 'pl' ? 'Temat' : 'Subject';
        await r.page.goto('about:blank');
        await r.page.setContent(`<meta charset="utf-8"><div style="font:16px system-ui;padding:12px 16px;background:#fff;color:#111">${data.shop}<br>${to}: ${email}<br><b>${subject}: ${mail.Subject}</b></div>${mail.HTML}`);
        // The footer of a local stack carries its own address.
        await r.page.evaluate(() => [...document.querySelectorAll('p')].find((p) => p.textContent.includes('©'))?.closest('tr').remove());
        const button = r.page.locator('a[href*="token"]').first();
        // The whole message first, so the subject is read before the camera goes to the button.
        await r.look(r.page.locator('body > div').first());
        await r.look(button);
        const text = r.page.getByText(data.text);
        const open = r.page.getByText(m('paymentStatus.openPurchase'), { exact: true });
        const act = async () => {
          await button.click();
          // A first sign-in after a purchase asks the buyer to confirm the details from the order.
          const details = r.page.getByRole('button', { name: m('guestDetails.confirm') });
          // It can open a moment after the page, or ignore a click made too early: go on after 15 quiet seconds.
          for (let second = 0, quiet = 0; second < 180 && quiet < 15; second++) {
            if (await details.isVisible()) { await details.click().catch(() => {}); quiet = 0; }
            else quiet = (await text.or(open).first().isVisible()) ? quiet + 1 : 0;
            await r.page.waitForTimeout(1000);
          }
          if (await open.isVisible()) await open.click();
          await text.first().waitFor({ timeout: 180_000 });
        };
        await r.click(button, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Anna ma już planer. Przed premierą kup go na próbę na inny adres i sprawdź, czy mail trafi do odebranych.',
        en: 'Anna has her planner. Before launch, try a purchase with a different address and check whether the message reaches your inbox.',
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
