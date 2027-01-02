/** Film and pictures of the post: 30 days of access, typed in the product, shown to the buyer and after the date. */
const slug = 'challenge';
const buyer = 'anna@example.com';

export default {
  data: {
    pl: { currency: 'PLN', price: 80, name: '30 dni gotowania bez mięsa', text: 'Dzień 1: zupa z czerwonej soczewicy. Dzień 2: makaron z pieczarkami.' },
    en: { currency: 'USD', price: 20, name: '30 days of meat-free cooking', text: 'Day 1: red lentil soup. Day 2: mushroom pasta.' },
  },

  async seed(db, { currency, price, name, text }) {
    const content_config = { content_items: [{ id: 'recipes', type: 'markdown_text', title: name, config: { markdown: text }, order: 0, is_active: true }] };
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: text, is_active: true, vat_rate: 23, content_delivery_type: 'content', content_config });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Jak sprzedać wyzwanie, które trwa trzydzieści dni? Otwórz produkt, wejdź w sekcję Co dostaje klient, wpisz trzydzieści w polu z liczbą dni i zapisz.',
        en: 'How do you sell a challenge that lasts thirty days? Open the product, go to What the buyer gets, type thirty in the days field and save.',
      },
      shot: { name: 'krok-1-pole', alt: { pl: 'Pole Domyślny czas dostępu z wpisaną liczbą 30', en: 'The Default Access Duration field filled in with 30' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        const section = r.page.getByRole('navigation', { name: m('admin.products.form.sections.nav') }).getByRole('button', { name: new RegExp(`^${m('admin.products.form.sections.delivery.title')}`) });
        await r.click(section, { wide: true });
        const days = r.page.locator('#auto-grant-duration');
        await r.type(days, '30');
        await r.shot(this.shot.name, [days.locator('xpath=..')], 12, 390);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await r.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Kupująca płaci kartą i dostaje na e-mail link logowania. Po zalogowaniu widzi datę, do kiedy ma przepisy. Każda osoba ma swój termin, liczony od zakupu.',
        en: 'The buyer pays by card and gets a sign-in link by email. Once signed in, they see the date their access ends. Everyone has their own date, counted from the purchase.',
      },
      shot: { name: 'krok-2-data', alt: { pl: 'Lista Moje produkty z datą wygaśnięcia dostępu', en: 'The My Products list with the date access expires' } },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(slug, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: sent });
        await r.look(sent.locator('..'));
        await signInBuyer(r, buyer);
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/my-products`, title);
        const card = title.locator('xpath=ancestor::div[contains(@class,"rounded")][1]');
        const expires = card.getByText(new RegExp(`^${m('myProducts.accessExpires').split(' ')[0]} `));
        await r.look(expires);
        await r.shot(this.shot.name, [card], 8, 390);
      },
    },
    {
      say: {
        pl: 'Po tym terminie zamiast przepisów pojawia się ekran Dostęp wygasł. Przycisk Kup ponownie daje kolejne trzydzieści dni.',
        en: 'After that date the recipes give way to Access Expired. The Purchase Again button gives another thirty days.',
      },
      shot: { name: 'krok-3-wygasl', alt: { pl: 'Ekran Dostęp wygasł z przyciskiem Kup ponownie', en: 'The Access Expired screen with a Purchase Again button' } },
      async run(r, { locale, m }) {
        // A month later: the buyer's date moves to yesterday.
        const { data: userId } = await r.db.rpc('find_user_id_by_email', { p_email: buyer });
        const day = 86_400_000;
        const { error } = await r.db.from('user_product_access')
          .update({ access_granted_at: new Date(Date.now() - 31 * day).toISOString(), access_expires_at: new Date(Date.now() - day).toISOString() })
          .eq('user_id', userId).eq('product_id', await r.productId(slug));
        if (error) throw error;
        const expired = r.page.getByRole('heading', { name: m('productView.accessExpired') });
        await r.go(`/${locale}/p/${slug}`, expired);
        const again = r.page.getByRole('link', { name: new RegExp(`^${m('productView.purchaseAgain')}`) });
        await r.look(again);
        await r.shot(this.shot.name, [expired.locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]')], 8, 390);
      },
    },
  ],
};

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
}

/** The buyer's account has no password; the film gives it one instead of opening the mail. */
async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await setAuthSession(r.page, email, password);
}
