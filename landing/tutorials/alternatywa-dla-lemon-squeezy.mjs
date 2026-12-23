/** Film and pictures of the post: sales history after the move (imported over the API, then seller and buyer views). */
import { createHash, randomBytes } from 'node:crypto';

const key = `sf_test_${randomBytes(32).toString('hex')}`;
const buyer = 'anna@example.com';

export default {
  data: {
    pl: { currency: 'PLN', price: 99, name: 'Kurs arkuszy kalkulacyjnych' },
    en: { currency: 'USD', price: 29, name: 'Spreadsheet course' },
  },

  async seed(db, { currency, price, name }) {
    const product = await db.from('products').insert({ name, slug: 'sheets', price, currency, description: name, is_active: true, vat_rate: 23 });
    if (product.error) throw product.error;
    const { data: admin, error } = await db.from('admin_users').select('id').limit(1).single();
    if (error) throw error;
    const inserted = await db.from('api_keys').insert({
      name: 'import', key_prefix: key.substring(0, 12), key_hash: createHash('sha256').update(key).digest('hex'),
      admin_user_id: admin.id, scopes: ['imports:read', 'imports:write'], is_active: true,
    });
    if (inserted.error) throw inserted.error;
  },

  steps: [
    {
      say: {
        pl: 'Przenosisz sklep z Lemon Squeezy. Co z dawnymi klientami? Najpierw załóż w Sellfie te same produkty.',
        en: 'You are moving your store off Lemon Squeezy. What about past buyers? First, create the same products in Sellf.',
      },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.look(edit.locator('xpath=ancestor::tr[1]'));
      },
    },
    {
      say: {
        pl: 'Potem agent albo skrypt przenosi historię przez API. Zamówienia są w Płatnościach, z numerem ze starego sklepu.',
        en: 'Then an agent or a script imports the history through the API. The orders show up in Payments, with their old numbers.',
      },
      shot: {
        name: 'krok-1-zamowienia',
        alt: { pl: 'Zaimportowane zamówienia z numerem ze starego sklepu', en: 'Imported orders with the number from the old store' },
      },
      async run(r, { locale, data }) {
        await importHistory(r.page, locale, data);
        const origin = r.page.getByTestId('import-origin');
        await r.go(`/${locale}/dashboard/payments`, origin);
        await r.look(origin.first().locator('xpath=ancestor::tbody[1]'));
        const cells = origin.locator('xpath=ancestor::td[1]');
        await r.shot(this.shot.name, [cells.first(), cells.last(), cells.first().locator('xpath=following-sibling::td[2]')], 8);
      },
    },
    {
      say: {
        pl: 'Klientka loguje się tym samym e-mailem i widzi swój kurs. Subskrypcji import nie przenosi.',
        en: 'The buyer signs in with the same email and finds the course. Subscriptions are not imported.',
      },
      shot: {
        name: 'krok-2-klientka',
        alt: { pl: 'Konto klientki z kursem po imporcie', en: 'A buyer’s account with the course after the import' },
      },
      async run(r, { locale, data }) {
        await signInBuyer(r, buyer);
        const course = r.page.getByText(data.name, { exact: true });
        await r.go(`/${locale}/my-products`, course);
        const card = course.first().locator('xpath=ancestor::div[contains(@class,"rounded")][1]');
        await r.look(card);
        await r.shot(this.shot.name, [card]);
      },
    },
  ],
};

/** What an agent does after the move: a batch, the customers, then their paid orders with access. */
async function importHistory(page, locale, { currency, price }) {
  const send = async (url, data) => {
    const response = await page.request.post(`/api/v1${url}`, { headers: { authorization: `Bearer ${key}` }, data });
    const body = await response.json();
    const bad = body.data?.results?.find((item) => item.outcome !== 'created');
    if (!response.ok() || bad) throw new Error(`Import ${url}: ${JSON.stringify(bad ?? body)}`);
    return body.data;
  };
  const batch = await send('/imports', { source_system: 'lemonsqueezy' });
  const people = [['anna', 'Anna Nowak'], ['jan', 'Jan Kowalski'], ['ewa', 'Ewa Lis']];
  await send(`/imports/${batch.id}/items`, {
    items: people.map(([id, name]) => ({ kind: 'customer', ref: id, email: `${id}@example.com`, name, locale })),
  });
  await send(`/imports/${batch.id}/items`, {
    items: people.map(([id], i) => {
      const at = `2026-1${i % 2}-1${i + 2}T10:15:00Z`;
      return {
        kind: 'order', ref: `${1042 - i * 7}`, email: `${id}@example.com`, placed_at: at, currency, total: price * 100, status: 'paid',
        lines: [{ product: 'sheets', unit_price: price * 100 }], access: [{ product: 'sheets', granted_at: at }],
      };
    }),
  });
  await send(`/imports/${batch.id}/complete`, {});
}

/** The imported account has no password; the film gives it one instead of opening the mail. */
async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await setAuthSession(r.page, email, password);
}
