const slug = 'career';
export default {
  data: {
    pl: { shop: 'Iga', name: 'Konsultacja i arkusz przygotowania', currency: 'PLN', price: 200, note: 'Iga pomaga Ci zmienić pracę.', file: 'Arkusz przygotowania', booking: 'Rozmowa z Igą', label: 'Wybierz termin' },
    en: { shop: 'Iris', name: 'Consultation and prep worksheet', currency: 'USD', price: 50, note: 'Iris helps you change careers.', file: 'Prep worksheet', booking: 'Call with Iris', label: 'Choose a time' },
  },
  async seed(db, data) {
    await nameShop(db, data);
    const { name, currency, price, file, booking, label } = data;
    const { error } = await db.from('products').insert({
      name, slug, currency, price, is_active: true, description: data.note, content_delivery_type: 'content',
      content_config: { content_items: [
        { id: 'prep', type: 'download_link', title: file, order: 0, is_active: true,
          config: { download_url: 'https://drive.google.com/file/d/1aB2c3D4e5/view', file_name: 'CV.pdf' } },
        { id: 'booking', type: 'external_link', title: booking, order: 1, is_active: true,
          config: { url: 'https://calendar.example.com/career', button_label: label } },
      ] },
    });
    if (error) throw error;
  },
  steps: [
    {
      say: {
        pl: 'Jak sprzedać konsultację i od razu dać klientce arkusz do wypełnienia? Iga pomaga ludziom zmienić pracę. Za rozmowę i arkusz bierze dwieście złotych.',
        en: 'How do I sell a consultation and give my client a worksheet at the same time? Iris helps people change careers. She charges fifty dollars for the call and worksheet.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Konsultacja i arkusz przygotowania za 200 zł', en: 'Consultation and prep worksheet for $50' } },
      async run(r, { locale, data }) {
        await mask(r.page, data.shop);
        await hideEmptyFrame(r.page);
        await r.page.context().clearCookies({ name: /^sb-/ });
        const title = r.page.getByRole('heading', { name: data.name }).first();
        const email = r.page.getByPlaceholder('you@example.com').first();
        await r.go('/' + locale + '/p/' + slug, title);
        await email.waitFor();
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, email], 60, 440);
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
      },
    },
    {
      say: {
        pl: 'Anna chce się przygotować do rozmowy jeszcze dziś. Płaci kartą i zagląda do skrzynki. W mailu od sklepu ma link do logowania.',
        en: 'Anna wants to get started tonight. She pays by card and checks her inbox for a sign-in link from the shop.',
      },
      async run(r, { locale, m }) {
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        const pay = new RegExp('^' + m('checkout.payButton').split(' ')[0]);
        await r.look(r.page.getByPlaceholder('you@example.com').first());
        await r.buy(slug, { locale, pay, offer: sent });
        await r.look(r.page.getByText(m('paymentStatus.paymentSuccessful')));
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Po zalogowaniu widzi obie rzeczy na jednej stronie. Na górze może pobrać arkusz. Wpisze w nim, które wymagania z dwóch ogłoszeń już spełnia.',
        en: 'Once she signs in, both items are on one page. She can download the worksheet and list the requirements she meets from two job ads.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Arkusz do pobrania i przycisk Wybierz termin', en: 'Downloadable worksheet and Choose a time button' } },
      async run(r, { data, locale }) {
        await signInBuyer(r, 'anna@example.com');
        const file = r.page.getByText(data.file, { exact: true });
        const button = bookingLink(r.page, data);
        await r.go('/' + locale + '/p/' + slug, button);
        await r.look(file);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        const row = target => target.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        await r.shot(this.shot.name, [row(file), row(button)], 12, 440);
      },
    },
    {
      say: {
        pl: 'A tu, pod arkuszem, ma przycisk Wybierz termin. To link do kalendarza Igi. Anna już zapłaciła, więc wybiera godzinę bez drugiej opłaty.',
        en: 'Just below it, Choose a time takes her to the calendar. Iris uses a free booking link because Anna has already paid.',
      },
      async run(r, { data }) {
        const button = bookingLink(r.page, data);
        await r.look(button.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]'));
        await r.look(button);
      },
    },
  ],
};

function bookingLink(page, data) {
  return page.getByRole('link', { name: data.label, exact: true });
}

async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await setAuthSession(r.page, email, password);
}

async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}

async function nameShop(db, { shop, currency }) {
  const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
    if (added.error) throw added.error;
  }
}

async function mask(page, shop) {
  await page.addInitScript((site) => {
    if (!location.hostname.includes('stripe')) return;
    document.addEventListener('DOMContentLoaded', () => {
      const clean = () => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node; (node = walker.nextNode()); ) {
          if (/ sandbox/i.test(node.data)) node.data = node.data.replace(/( (?:w|at) ).+? sandbox/i, `$1${site}`);
          if (!/^(test mode|sandbox|tryb testowy)$/i.test(node.data.trim())) continue;
          // The whole badge: every wrapper that holds nothing but this label.
          let badge = node.parentElement;
          while (badge.parentElement !== document.body && badge.parentElement.textContent.trim() === node.data.trim()) badge = badge.parentElement;
          badge.style.visibility = 'hidden';
        }
      };
      clean();
      new MutationObserver(clean).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
  }, shop);
}
