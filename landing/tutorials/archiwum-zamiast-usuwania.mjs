/** Film and pictures of the post: an old course edition with one order goes to the archive and stays open for its buyer. */
const slug = 'photo-2025';
const buyer = 'anna@example.com';

export default {
  data: {
    pl: { currency: 'PLN', price: 199, name: 'Kurs fotografii 2025', lesson: 'Lekcja 1: światło w domu', text: 'Stań bokiem do okna i zrób zdjęcie bez lampy.' },
    en: { currency: 'USD', price: 49, name: 'Photo course 2025', lesson: 'Lesson 1: light at home', text: 'Stand sideways to the window and take a photo without flash.' },
  },

  async seed(db, { currency, price, name, lesson, text }) {
    const content_config = { content_items: [{ id: 'lesson', type: 'markdown_text', title: lesson, config: { markdown: text }, order: 0, is_active: true }] };
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: text, is_active: true, vat_rate: 23, content_delivery_type: 'content', content_config });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Jak przestać sprzedawać stary kurs i nie zabrać go kupującym? W Produktach otwórz menu przy kursie i wybierz Usuń. Kurs ma już zamówienie, więc Sellf proponuje archiwum.',
        en: 'How do you stop selling an old course without taking it from buyers? In Products, open the menu next to the course and choose Delete. The course has an order, so Sellf offers the archive.',
      },
      shot: { name: 'krok-1-okno', alt: { pl: 'Okno Przenieść do archiwum z opisem skutków', en: 'The Move to the archive window with its effects' } },
      async run(r, { locale, data, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        await r.buy(slug, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: r.page.getByText(m('paymentStatus.magicLinkSent')) });
        await signInBuyer(r, buyer);
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const more = r.page.locator(`#product-more-${await r.productId(slug)}`);
        await r.go(`/${locale}/dashboard/products`, more);
        await r.click(more);
        await r.click(r.page.getByRole('button', { name: m('admin.products.delete'), exact: true }), { wide: true });
        const dialog = r.page.getByTestId('product-remove-dialog');
        await r.page.getByRole('button', { name: m('admin.products.remove.archiveConfirm') }).waitFor();
        await r.look(dialog);
        await r.shot(this.shot.name, [r.page.getByRole('dialog').locator('#product-remove-title').locator('xpath=ancestor::div[2]'), dialog, r.page.getByRole('button', { name: m('admin.products.remove.archiveConfirm') })], 12, 390);
      },
    },
    {
      say: {
        pl: 'Potwierdź. Kurs znika ze sklepu i z listy. Znajdziesz go w filtrze Archiwum, a zamówienia zostają.',
        en: 'Confirm. The course leaves the store and the list. You find it under the Archive filter, and the orders stay.',
      },
      shot: { name: 'krok-2-filtr', alt: { pl: 'Lista produktów z filtrem Archiwum', en: 'The product list filtered to Archive' } },
      async run(r, { data, m }) {
        const confirm = r.page.getByRole('button', { name: m('admin.products.remove.archiveConfirm') });
        await r.click(confirm, { act: async () => { await confirm.click(); await confirm.waitFor({ state: 'detached' }); }, wide: true });
        const filter = r.page.locator('select').filter({ has: r.page.locator('option[value="archived"]') });
        await r.select(filter, 'archived');
        const badge = r.page.getByText(m('admin.products.archivedBadge')).first();
        await r.look(badge);
        await r.shot(this.shot.name, [filter, badge.locator('xpath=ancestor::tr[1]')], 8, 800);
      },
    },
    {
      say: {
        pl: 'A kupująca? Otwiera swój kurs jak wcześniej i czyta lekcję.',
        en: 'And the buyer? They open their course as before and read the lesson.',
      },
      shot: { name: 'krok-3-kurs', alt: { pl: 'Kurs w archiwum nadal otwarty u kupującej', en: 'The archived course still open for the buyer' } },
      async run(r, { locale, data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signInBuyer(r, buyer);
        const lesson = r.page.getByRole('heading', { name: data.lesson }).first();
        await r.go(`/${locale}/p/${slug}`, lesson);
        await r.look(lesson);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.name }).first(), lesson.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')], 12, 390);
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
