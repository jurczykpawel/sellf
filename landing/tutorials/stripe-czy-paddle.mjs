/** Film and picture of the post: an app sold on the seller's own Stripe, from the product page to the full amount under Payments. */
import { buy } from './skad-przychodza-kupujacy.mjs';

export default {
  data: {
    pl: { slug: 'faktury', currency: 'PLN', price: 100, name: 'Program do faktur', file: 'Program (plik ZIP)', note: 'Sklep Marka. Faktury w dwie minuty.', buyer: ['zofia@example.com', 'Zofia Nowak'] },
    en: { slug: 'invoicing', currency: 'USD', price: 25, name: 'Invoicing app', file: 'The app (ZIP file)', note: 'Mark’s Shop. Invoices in two minutes.', buyer: ['kate@example.com', 'Kate Smith'] },
  },

  async seed(db, { slug, currency, price, name, file, note }) {
    const named = await db.from('shop_config').update({ shop_name: note.split('.')[0] }).not('id', 'is', null);
    if (named.error) throw named.error;
    const item = { id: 'file', type: 'download_link', title: file, order: 0, is_active: true, config: { download_url: 'https://drive.google.com/uc?export=download&id=invoicing-app', file_name: 'app.zip' } };
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: note, is_active: true, vat_rate: 23,
      content_delivery_type: 'content', content_config: { content_items: [item] } });
    if (error) throw error;
    // Revenue as sold, not converted to dollars.
    const { data: users } = await db.auth.admin.listUsers();
    const saved = await db.auth.admin.updateUserById(users.users[0].id, { user_metadata: { preferences: { displayCurrency: currency, currencyViewMode: 'grouped' } } });
    if (saved.error) throw saved.error;
  },

  steps: [
    {
      say: {
        pl: 'Marek sprzedaje program do faktur za sto złotych i zastanawia się: Stripe czy Paddle? Tu sprzedaje we własnym sklepie, na własnym Stripe. Klientka widzi cenę i pole na e-mail.',
        en: 'Mark sells an invoicing app for twenty five dollars and wonders: Stripe or Paddle? Here he sells from his own store, on his own Stripe account. The buyer sees the price and a field for her email.',
      },
      async run(r, { locale, data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        const field = r.page.getByPlaceholder('you@example.com').first();
        await r.go(`/${locale}/p/${data.slug}`, r.page.getByRole('heading', { name: data.name }).first());
        await r.look(field);
      },
    },
    {
      say: {
        pl: 'Płaci kartą, a po zalogowaniu od razu pobiera program.',
        en: 'She pays by card and, once signed in, downloads the app right away.',
      },
      async run(r, { locale, data, m }) {
        // The purchase itself happens off camera.
        await buy(r.page, `/${locale}/p/${data.slug}`, m, ...data.buyer);
        await signInBuyer(r, data.buyer[0]);
        const download = r.page.getByText(m('digitalContent.download'), { exact: true });
        await r.go(`/${locale}/p/${data.slug}`, download);
        await r.look(download);
      },
    },
    {
      say: {
        pl: 'Marek otwiera Płatności i widzi pełne sto złotych. Sellf nie bierze z tego prowizji.',
        en: 'Mark opens Payments and sees the full twenty five dollars. Sellf takes no commission.',
      },
      shot: {
        name: 'krok-1-platnosci',
        alt: { pl: 'Płatności w panelu z jednym zakupem i pełną kwotą 100 zł', en: 'Payments in the panel with one purchase and the full $25' },
      },
      async run(r, { locale, data, m, signIn }) {
        // The visit in step 1 left an unpaid attempt.
        const { error } = await r.db.from('payment_transactions').delete().eq('customer_email', 'pending@sellf.app');
        if (error) throw error;
        // Totals leave out test payments, and the film paid with a test card.
        const paid = await r.db.from('payment_transactions').select('id, session_id').eq('customer_email', data.buyer[0]).single();
        if (paid.error) throw paid.error;
        const live = await r.db.from('payment_transactions').update({ session_id: paid.data.session_id.replace('cs_test_', 'cs_live_') }).eq('id', paid.data.id);
        if (live.error) throw live.error;
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const card = (key) => r.page.getByText(m(`admin.payments.stats.${key}`), { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"shadow")][1]');
        await r.go(`/${locale}/dashboard/payments`, card('totalRevenue'));
        await r.look(card('totalRevenue'));
        await r.shot(this.shot.name, [card('totalRevenue'), card('totalTransactions')], 10, 390);
      },
    },
    {
      say: {
        pl: 'Opłatę za kartę bierze Stripe, a VAT od tej sprzedaży rozlicza sam Marek. Może go też oddać. Wtedy wybiera Paddle albo Managed Payments od Stripe i płaci wyższą prowizję.',
        en: 'Stripe takes the card fee, and Mark files the sales tax on this sale himself. He could also hand it off. Then he picks Paddle or Managed Payments from Stripe and pays a higher fee.',
      },
      async run(r, { m }) {
        await r.look(r.page.getByText(m('admin.payments.stats.totalRevenue'), { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"shadow")][1]'));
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

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
}
