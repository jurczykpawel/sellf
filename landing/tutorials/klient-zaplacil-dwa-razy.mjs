/** Film and pictures of the post: a buyer paid twice, the seller refunds one order and the buyer still opens the course. */
import { prepareGuest, seedShop } from './alternatywa-dla-payhip.mjs';
import { buy, showPayment } from './skad-przychodza-kupujacy.mjs';

export default {
  data: {
    pl: { slug: 'kurs-fotografii', currency: 'PLN', price: 149, shop: 'Pracownia Marty', name: 'Kurs fotografii', note: 'Lekcja 1: światło i kadr.', lesson: 'Stań bokiem do okna i zrób trzy zdjęcia.', buyer: ['anna@example.com', 'Anna Nowak'] },
    en: { slug: 'photography-course', currency: 'USD', price: 39, shop: 'Martha’s Photo School', name: 'Photography course', note: 'Lesson 1: light and framing.', lesson: 'Stand side-on to a window and take three photos.', buyer: ['anna.smith@example.com', 'Anna Smith'] },
  },

  // The lesson differs from the product description, so seeing it proves the course page opened.
  async seed(db, data) {
    await seedShop(db, data);
    const content_config = { content_items: [{ id: 'lesson', type: 'markdown_text', title: data.name, config: { markdown: data.lesson }, order: 0, is_active: true }] };
    const { error } = await db.from('products').update({ content_config }).eq('slug', data.slug);
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Anna pisze do Marty: chyba zapłaciłam dwa razy. Marta sprzedaje kurs fotografii. Otwiera Płatności i widzi dwa zamówienia Anny na ten sam kurs, po sto czterdzieści dziewięć złotych.',
        en: 'Anna writes to Martha: I think I paid twice. Martha sells a photography course. She opens Payments and sees two of Anna’s orders for the same course, thirty nine dollars each.',
      },
      shot: { name: 'krok-1-dwa-zamowienia', alt: { pl: 'Dwa zamówienia Anny na kurs fotografii w Płatnościach', en: 'Two of Anna’s orders for the photography course in Payments' } },
      async run(r, { locale, data, m, signIn, pion }) {
        // Bought off camera, twice, each time without signing in.
        await prepareGuest(r.page, data);
        for (let order = 0; order < 2; order++) {
          await r.page.context().clearCookies({ name: /^sb-/ });
          await buy(r.page, `/${locale}/p/${data.slug}`, m, ...data.buyer);
          await r.page.evaluate(() => localStorage.clear());
        }
        // A test card gives a test session, which the list marks; the film shows ordinary orders.
        const paid = await r.db.from('payment_transactions').select('id,session_id').like('session_id', 'cs_test_%');
        if (paid.error) throw paid.error;
        for (const { id, session_id } of paid.data) {
          const live = await r.db.from('payment_transactions').update({ session_id: session_id.replace('cs_test_', 'cs_live_') }).eq('id', id);
          if (live.error) throw live.error;
        }
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        await showPayment(r, locale, data.buyer[0]);
        const rows = r.page.locator('tbody tr').filter({ hasText: data.buyer[0] });
        if ((await rows.count()) !== 2) throw new Error(`expected two orders, found ${await rows.count()}`);
        // On a phone the first frame has to show the two orders already, so the arrival at the top of the page goes.
        if (pion) {
          r.take();
          await buyerToStatus(r);
        }
        await r.look(r.page.locator('table'));
        await r.shot(this.shot.name, upToStatus(r, rows), 8, 900);
      },
    },
    {
      say: {
        pl: 'Przy nowszym klika Zwrot. Wybiera powód Duplikat płatności, a pole kwoty zostawia puste, więc wraca całe sto czterdzieści dziewięć złotych. Klika Pełny zwrot.',
        en: 'Next to the newer one she clicks Refund. She picks Duplicate Payment and leaves the amount empty, so the full thirty nine dollars goes back. Then she clicks Full refund.',
      },
      shot: { name: 'krok-2-zwrot', alt: { pl: 'Okno zwrotu z powodem Duplikat płatności i przyciskiem Pełny zwrot', en: 'Refund window with the Duplicate Payment reason and the Full refund button' } },
      captionsHigh: true,
      async run(r, { data, m, pion }) {
        const row = r.page.locator('tbody tr').filter({ hasText: data.buyer[0] }).first();
        await r.click(row.getByRole('button', { name: m('admin.payments.transactions.refund'), exact: true }), { wide: true });
        const dialog = r.page.getByRole('dialog');
        await r.select(dialog.locator('#sf-refund-reason'), 'duplicate');
        const confirm = dialog.getByRole('button', { name: m('admin.payments.refund.fullRefundSentence'), exact: true });
        await r.look(confirm);
        await r.shot(this.shot.name, [dialog.getByRole('heading').first(), dialog.locator('#sf-refund-amount'), confirm], 16, 440);
        await r.click(confirm, { act: async () => { await confirm.click(); await dialog.waitFor({ state: 'detached', timeout: 90_000 });
          // The Refund button sits at the right edge; show the statuses with the table back at its left side.
          await r.page.locator('table').evaluate((table) => { for (let el = table; el; el = el.parentElement) el.scrollLeft = 0; });
          if (pion) await buyerToStatus(r); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Jedno zamówienie ma teraz status Zwrócona, a drugie nadal Zakończona.',
        en: 'One order now shows Refunded, and the other still shows Completed.',
      },
      shot: { name: 'krok-3-statusy', alt: { pl: 'Jedno zamówienie ze statusem Zwrócona i drugie ze statusem Zakończona', en: 'One order with the Refunded status and the other with Completed' } },
      async run(r, { data, m, pion }) {
        const rows = r.page.locator('tbody tr').filter({ hasText: data.buyer[0] });
        await rows.filter({ hasText: m('admin.payments.transactions.statuses.refunded') }).first().waitFor({ timeout: 60_000 });
        await rows.filter({ hasText: m('admin.payments.transactions.statuses.completed') }).first().waitFor();
        if (pion) await buyerToStatus(r);
        await r.look(r.page.locator('table'));
        await r.shot(this.shot.name, upToStatus(r, rows), 8, 900);
      },
    },
    {
      say: {
        pl: 'Anna loguje się i otwiera Moje produkty. Kurs dalej tam jest, więc czyta pierwszą lekcję. Marta niczego więcej nie ustawia.',
        en: 'Anna signs in and opens My Products. The course is still there, so she reads the first lesson. Martha sets nothing else.',
      },
      shot: { name: 'krok-4-kurs', alt: { pl: 'Kurs fotografii nadal otwarty dla Anny po zwrocie', en: 'Photography course still open for Anna after the refund' } },
      async run(r, { locale, data, m, pion }) {
        await signInBuyer(r, data.buyer[0]);
        const open = r.page.getByRole('link', { name: m('myProducts.openProduct'), exact: true }).first();
        await r.go(`/${locale}/my-products`, open);
        // Knowing where the button is keeps the captions off it.
        if (pion) {
          r.take();
          await r.look(open);
        }
        const lesson = r.page.getByText(data.lesson, { exact: true }).first();
        await r.click(open, { act: async () => { await open.click(); await r.page.waitForURL(`**/p/${data.slug}**`); await lesson.waitFor({ timeout: 90_000 }); }, wide: true });
        await r.arrive(lesson);
        await r.look(lesson);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        const frame = lesson.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.name }).first(), frame], 24, 440);
      },
    },
  ],
};

/** The table from its first column to Status; the rest does not fit the picture and would be cut in half. */
const upToStatus = (r, rows) => [r.page.locator('thead th').first(), rows.last().locator('td').nth(3)];

/** Vertical cut: the table is wider than a phone, so it moves from the order number to buyer, amount and status. */
async function buyerToStatus(r) {
  // The note under a refunded amount wraps, or it would push the status off the screen.
  await r.page.addStyleTag({ content: 'th,td{padding-left:6px!important;padding-right:6px!important}td:nth-child(3){white-space:normal!important;min-width:96px;max-width:104px}' });
  await r.page.locator('table').evaluate((table) => {
    table.scrollIntoView({ block: 'center', behavior: 'instant' });
    table.parentElement.scrollLeft = table.querySelectorAll('th')[1].offsetLeft;
  });
}

/** The buyer's account has no password; the film gives it one instead of opening the mail. */
async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await r.page.context().clearCookies({ name: /^sb-/ });
  await setAuthSession(r.page, email, password);
}
