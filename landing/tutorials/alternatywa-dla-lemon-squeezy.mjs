/** Film and pictures of the post: sales history after the move (imported over the API, then seller and buyer views). */
import { pion } from '../scripts/tutorial/pion.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import sharp from 'sharp';

const key = `sf_test_${randomBytes(32).toString('hex')}`;
const buyer = 'anna@example.com';

export default {
  // Vertical cut: the old number in the first column is what the film is about.
  columns: { payments: [1, 3] },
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
        pl: 'Przenosisz sklep z Lemon Squeezy. Co z klientami, którzy już u Ciebie kupili? Najpierw załóż w Sellfie te same produkty, z tymi samymi cenami.',
        en: 'You are moving your store off Lemon Squeezy. What about the customers who already bought from you? First, create the same products in Sellf, at the same prices.',
      },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.look(edit.locator('xpath=ancestor::tr[1]'));
      },
    },
    {
      say: {
        pl: 'Potem agent albo skrypt przenosi historię przez API. Zamówienia pojawiają się w Płatnościach, z dawnym numerem i kwotą. Kupujący nie dostają przy tym maili.',
        en: 'Then an agent or a script imports the history through the API. The orders show up in Payments, with their old numbers and amounts. Buyers get no email about it.',
      },
      shot: {
        name: 'krok-1-zamowienia',
        alt: { pl: 'Zaimportowane zamówienia z numerem ze starego sklepu', en: 'Imported orders with the number from the old store' },
      },
      async run(r, { locale, data }) {
        await importHistory(r.page, locale, data);
        const origin = r.page.getByTestId('import-origin');
        await r.go(`/${locale}/dashboard/payments`, origin);
        // Only the number with its origin and the amount: the whole table is too small to read on a phone.
        const narrow = { content: 'table{width:360px!important;min-width:0!important}td:nth-child(2),td:nth-child(n+4){display:none!important}td{padding:12px 8px!important}' };
        // The vertical film needs the number and the amount side by side, so it narrows the table before the look.
        if (pion) await r.page.addStyleTag(narrow);
        await r.look(origin.first().locator('xpath=ancestor::tbody[1]'));
        await r.page.addStyleTag(narrow);
        const body = origin.first().locator('xpath=ancestor::tbody[1]');
        await body.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        const boxes = await Promise.all((await body.locator('td:visible').all()).map((cell) => cell.boundingBox()));
        const x = Math.min(...boxes.map((b) => b.x));
        const y = Math.min(...boxes.map((b) => b.y));
        const clip = { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
        const png = await r.page.screenshot({ clip, animations: 'disabled' });
        const file = `../public/assets/blog/alternatywa-dla-lemon-squeezy/${locale}/${this.shot.name}.webp`;
        await sharp(png).webp({ quality: 86 }).toFile(resolve(import.meta.dirname, file));
      },
    },
    {
      say: {
        pl: 'Klientka loguje się tym samym adresem e-mail i widzi swój kurs, gotowy do otwarcia. Subskrypcji import nie przenosi, więc te trzeba założyć od nowa.',
        en: 'The buyer signs in with the same email address and finds the course, ready to open. Subscriptions are not imported, so those have to be started again.',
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
