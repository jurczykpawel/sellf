export default {
  // Vertical cut: the seller clicks in the last column of Payments.
  columns: { payments: [2, 3, 4, 8] },
  data: {
    pl: { slug: 'koleda', name: 'Śnieg na progu stajenki', shop: 'Nuty Marka', price: 8, currency: 'PLN', copy: 'Cena za jedną kopię', first: 'Anna', last: 'Maj' },
    en: { slug: 'carol', name: 'Snow on the Stable Steps', shop: 'Mark’s Scores', price: 2.5, currency: 'USD', copy: 'Price per copy', first: 'Anna', last: 'Hill' },
  },
  async seed(db, { slug, name, shop, price, currency, copy }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
    const file = { id: 'file', title: name, type: 'download_link', order: 0, is_active: true,
      config: { download_url: 'https://drive.google.com/file/d/1aB2c3D4e5/view', file_name: `${slug}.pdf` } };
    const { error } = await db.from('products').insert({
      name, slug, price, currency, description: [shop, copy].join('. '), is_active: true,
      content_delivery_type: 'content', content_config: { content_items: [file] },
    });
    if (error) throw error;
  },
  steps: [
    {
      say: {
        pl: 'Jak sprzedać chórowi trzydzieści kopii nut w jednej płatności? Marek ustawił osiem złotych za kopię swojej kolędy. Włącza własny koszyk i zaznacza ilość.',
        en: 'How can I sell thirty copies of a score to a choir in one payment? Mark charges two dollars and fifty cents per copy of his carol. He turns on custom checkout and selects quantity.',
      },
      shot: { name: 'ustawienia', alt: { pl: 'Ilość włączona, minimum 10, maksimum 100 i wybór w koszyku', en: 'Quantity enabled with a minimum of 10, a maximum of 100 and selection in checkout' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.cart.title') }).first(), { wide: true });
        const on = r.page.getByLabel(m('checkoutProfile.enabled'), { exact: true });
        await r.click(on, { act: () => on.check() });
        const group = r.page.locator('[data-tour="profile-quantity"]');
        const box = group.getByRole('checkbox', { name: m('checkoutProfile.quantity'), exact: true });
        await r.click(box, { act: () => box.check() });
        await r.type(group.getByLabel(m('checkoutProfile.min')), '10');
        await r.select(group.locator('select'), 'checkout');
        await r.look(group.getByLabel(m('checkoutProfile.max')));
        await r.shot(this.shot.name, [group], 10, 440);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        const act = async () => {
          await save.click();
          await save.waitFor({ state: 'detached' });
        };
        await r.click(save, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Najmniej można kupić dziesięć kopii, najwięcej sto. Dyrygentka ma trzydzieści osób. Zobacz, jak po wpisaniu trzydziestu kwota rośnie z osiemdziesięciu do dwustu czterdziestu złotych.',
        en: 'The minimum is ten copies and the maximum is a hundred. The director enters thirty. Watch the total go from twenty-five dollars to seventy-five.',
      },
      shot: { name: 'kasa', alt: { pl: 'W koszyku 30 kopii za 240 zł', en: 'Checkout showing 30 copies for $75' } },
      async run(r, { locale, data }) {
        const page = r.page;
        await prepare(page, data.shop);
        const quantity = page.locator('#checkoutQuantity');
        const total = page.getByTestId('order-summary-total');
        await r.go(`/${locale}/checkout/${data.slug}`, quantity);
        await r.look(total.locator('..'));
        await r.type(quantity, '30');
        await quantity.blur();
        await total.filter({ hasText: String(data.price * 30) }).waitFor();
        await r.look(total.locator('..'));
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [quantity.locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]'), total], 12, 440);
      },
    },
    {
      say: {
        pl: 'Dyrygentka płaci kartą. Otwiera link z maila i pobiera jeden plik, z którego wydrukuje nuty dla całego chóru.',
        en: 'She pays by card, follows the link in her email and downloads one file to print for the whole choir.',
      },
      async run(r, { locale, data, m }) {
        const page = r.page;
        const email = 'anna@example.com';
        await page.getByLabel('Email', { exact: true }).fill(email);
        await page.locator('[id="buyer.first_name"]').fill(data.first);
        await page.locator('[id="buyer.last_name"]').fill(data.last);
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242');
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const terms = page.getByRole('checkbox', { name: /Zgadzam|I agree/ });
        if (await terms.count()) await terms.first().check();
        const pay = page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) });
        const sent = page.getByText(m('paymentStatus.magicLinkSent'));
        const act = async () => {
          await pay.click();
          await sent.waitFor({ timeout: 120_000 });
        };
        await r.click(pay, { act, wide: true });
        await signInBuyer(r, email);
        const download = page.getByText(m('digitalContent.download'), { exact: true });
        await r.go(`/${locale}/p/${data.slug}`, download);
        await r.look(download);
      },
    },
    {
      say: {
        pl: 'A skąd Marek wie, ile kopii opłaciła? Otwiera szczegóły zamówienia. Tutaj, przy ilości, widzi trzydzieści.',
        en: 'How many copies did she pay for? Mark opens the order details. Right next to quantity he sees thirty.',
      },
      shot: { name: 'zamowienie', alt: { pl: 'Szczegóły zamówienia z liczbą 30 przy pozycji Ilość', en: 'Order details showing a quantity of 30' } },
      async run(r, { locale, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const row = r.page.getByRole('row').filter({ hasText: 'anna@example.com' });
        await r.go(`/${locale}/dashboard/payments`, row);
        await r.click(row.getByRole('button', { name: /szczegóły|details/i }), { wide: true });
        const count = r.page.getByText(`${m('admin.payments.orderDetails.quantity')}: 30`, { exact: true });
        await r.look(count);
        await r.shot(this.shot.name, [count.locator('xpath=ancestor::section[1]')], 8, 440);
      },
    },
  ],
};

/** The buyer's account has no password; the film gives it one instead of opening the mail. */
async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await setAuthSession(r.page, email, password);
}

async function prepare(page, shop) {
  await page.context().clearCookies({ name: /^sb-/ });
  await page.addInitScript((name) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft {display:none!important}');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    const clean = () => {
      if (!document.body) return;
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) {
        if (/^(sandbox|test mode|tryb testowy|środowisko testowe)$/i.test(node.data.trim())) node.parentElement.style.visibility = 'hidden';
        else if (/ sandbox$/i.test(node.data.trim())) node.data = name;
      }
    };
    new MutationObserver(clean).observe(document, { subtree: true, childList: true, characterData: true });
  }, shop);
}
