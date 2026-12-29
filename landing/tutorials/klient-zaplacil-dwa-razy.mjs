/** Film and pictures of the post: a buyer paid twice, the seller refunds one order and the buyer still opens the course. */
import { prepareGuest, seedShop } from './alternatywa-dla-payhip.mjs';
import { buy, showPayment } from './skad-przychodza-kupujacy.mjs';

export default {
  data: {
    pl: { slug: 'kurs-fotografii', currency: 'PLN', price: 149, shop: 'Pracownia Marty', name: 'Kurs fotografii', note: 'Lekcja 1: światło i kadr.', buyer: ['anna@example.com', 'Anna Nowak'] },
    en: { slug: 'photography-course', currency: 'USD', price: 39, shop: 'Martha’s Photo School', name: 'Photography course', note: 'Lesson 1: light and framing.', buyer: ['anna.smith@example.com', 'Anna Smith'] },
  },

  seed: seedShop,

  steps: [
    {
      say: {
        pl: 'Anna pisze do Marty: chyba zapłaciłam dwa razy. Marta sprzedaje kurs fotografii. Otwiera Płatności i widzi dwa zamówienia Anny na ten sam kurs, po sto czterdzieści dziewięć złotych.',
        en: 'Anna writes to Martha: I think I paid twice. Martha sells a photography course. She opens Payments and sees two of Anna’s orders for the same course, thirty nine dollars each.',
      },
      shot: { name: 'krok-1-dwa-zamowienia', alt: { pl: 'Dwa zamówienia Anny na kurs fotografii w Płatnościach', en: 'Two of Anna’s orders for the photography course in Payments' } },
      async run(r, { locale, data, m, signIn }) {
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
        await r.look(r.page.locator('table'));
        await r.shot(this.shot.name, [rows.first(), rows.last()], 8, 800);
      },
    },
    {
      say: {
        pl: 'Przy nowszym klika Zwrot. Wybiera powód Duplikat płatności, a pole kwoty zostawia puste, więc wraca całe sto czterdzieści dziewięć złotych. Klika Pełny zwrot.',
        en: 'Next to the newer one she clicks Refund. She picks Duplicate Payment and leaves the amount empty, so the full thirty nine dollars goes back. Then she clicks Full refund.',
      },
      shot: { name: 'krok-2-zwrot', alt: { pl: 'Okno zwrotu z powodem Duplikat płatności i przyciskiem Pełny zwrot', en: 'Refund window with the Duplicate Payment reason and the Full refund button' } },
      async run(r, { data, m }) {
        const row = r.page.locator('tbody tr').filter({ hasText: data.buyer[0] }).first();
        await r.click(row.getByRole('button', { name: m('admin.payments.transactions.refund'), exact: true }), { wide: true });
        const dialog = r.page.getByRole('dialog');
        await r.select(dialog.locator('#sf-refund-reason'), 'duplicate');
        const confirm = dialog.getByRole('button', { name: m('admin.payments.refund.fullRefundSentence'), exact: true });
        await r.look(confirm);
        await r.shot(this.shot.name, [dialog.getByRole('heading').first(), dialog.locator('#sf-refund-amount'), confirm], 16, 440);
        await r.click(confirm, { act: async () => { await confirm.click(); await dialog.waitFor({ state: 'detached', timeout: 90_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Jedno zamówienie ma teraz status Zwrócona, a drugie nadal Zakończona.',
        en: 'One order now shows Refunded, and the other still shows Completed.',
      },
      shot: { name: 'krok-3-statusy', alt: { pl: 'Jedno zamówienie ze statusem Zwrócona i drugie ze statusem Zakończona', en: 'One order with the Refunded status and the other with Completed' } },
      async run(r, { data, m }) {
        const rows = r.page.locator('tbody tr').filter({ hasText: data.buyer[0] });
        await rows.filter({ hasText: m('admin.payments.transactions.statuses.refunded') }).first().waitFor({ timeout: 60_000 });
        await rows.filter({ hasText: m('admin.payments.transactions.statuses.completed') }).first().waitFor();
        await r.look(r.page.locator('table'));
        await r.shot(this.shot.name, [rows.first(), rows.last()], 8, 800);
      },
    },
    {
      say: {
        pl: 'Anna loguje się i otwiera Moje produkty. Kurs dalej tam jest, więc czyta pierwszą lekcję. Marta niczego więcej nie ustawia.',
        en: 'Anna signs in and opens My Products. The course is still there, so she reads the first lesson. Martha sets nothing else.',
      },
      shot: { name: 'krok-4-kurs', alt: { pl: 'Kurs fotografii nadal otwarty dla Anny po zwrocie', en: 'Photography course still open for Anna after the refund' } },
      async run(r, { locale, data, m }) {
        await signInBuyer(r, data.buyer[0]);
        const card = r.page.getByText(data.name, { exact: true }).first();
        await r.go(`/${locale}/my-products`, card);
        const lesson = r.page.getByText(data.note, { exact: true }).first();
        await r.click(card, { act: async () => { await card.click(); await lesson.waitFor({ timeout: 90_000 }); }, wide: true });
        await r.arrive(lesson);
        await r.look(lesson);
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.name }).first(), lesson], 24, 440);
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
  await r.page.context().clearCookies({ name: /^sb-/ });
  await setAuthSession(r.page, email, password);
}
