import { pion } from '../scripts/tutorial/pion.mjs';
/** Film and pictures of the post: the payments file with buyers' e-mails, then the products file, page by page. */
import { readFile } from 'node:fs/promises';
import { setupShop } from './faktura-ze-zwolnieniem-z-vat.mjs';

const columns = ['Customer Email', 'Product Name', 'Created At'];
let csv = '';
/** The products export of the panel saves what the list shows; the log of the recording keeps the measured count. */
const rowsOf = async (download) => (await readFile(await download.path(), 'utf8')).trim().split(/\r?\n/).length - 1;

export default {
  data: {
    pl: {
      shop: 'Sklep Kasi', currency: 'PLN', course: ['Kurs fotografii od podstaw', 'fotografia-od-podstaw', 199],
      extra: 'Presety do zdjęć', slug: 'presety-do-zdjec', buyers: ['anna', 'ola', 'piotr', 'marta.k', 'tomek'],
    },
    en: {
      shop: 'Kate’s Shop', currency: 'USD', course: ['Photography from scratch', 'photography-from-scratch', 59],
      extra: 'Photo presets', slug: 'photo-presets', buyers: ['olivia', 'emma', 'jack', 'mia', 'noah'],
    },
  },

  async seed(db, data) {
    await setupShop(db, data);
    const [name, slug, price] = data.course;
    // Ten sets of presets and the course, the newest, so the list of ten per page has a second page.
    const products = [...Array.from({ length: 10 }, (_, i) => [`${data.extra} ${i + 1}`, `${data.slug}-${i + 1}`, 19 + i]), [name, slug, price]]
      .map(([n, s, p], i) => ({ name: n, slug: s, price: p, currency: data.currency, description: n, is_active: true, created_at: new Date(Date.now() - (20 - i) * 86400000).toISOString() }));
    const saved = await db.from('products').insert(products).select('id, name, price');
    if (saved.error) throw saved.error;
    const course = saved.data.find((p) => p.name === name);
    const sales = data.buyers.map((buyer, i) => ({
      product_id: course.id, customer_email: `${buyer}@example.com`, session_id: `cs_live_export${i}`, amount: price * 100,
      currency: data.currency, status: 'completed', created_at: new Date(Date.now() - (i * 3 + 2) * 86400000).toISOString(),
    }));
    const paid = await db.from('payment_transactions').insert(sales);
    if (paid.error) throw paid.error;
  },

  steps: [
    {
      say: {
        pl: 'Czy zabiorę klientów i historię sprzedaży, jeśli zmienię narzędzie? Kasia pyta o to, zanim wystawi w sklepie swój kurs fotografii. Otwiera Płatności i klika Eksportuj CSV.',
        en: 'Can I take my customers and sales history if I change tools? Kate asks before she puts her photography course in a shop. She opens Payments and clicks Export CSV.',
      },
      shot: { name: 'krok-1-platnosci', alt: { pl: 'Płatności z przyciskiem Eksportuj CSV', en: 'Payments with the Export CSV button' } },
      async run(r, { locale, m }) {
        const button = r.page.getByRole('button', { name: m('admin.payments.filters.exportCsv') });
        const dates = r.page.locator('#payment-date-range-filter');
        await r.go(`/${locale}/dashboard/payments`, button);
        await r.shot(this.shot.name, [r.page.locator('#payment-status-filter').locator('..'), dates.locator('..'), button], 10, 860);
        let download;
        await r.click(button, { act: async () => {
          [download] = await Promise.all([r.page.waitForEvent('download'), button.click()]);
        } });
        csv = await readFile(await download.path(), 'utf8');
      },
    },
    {
      say: {
        pl: 'W pliku jest e-mail kupującego, produkt i data. Są też kwota, waluta, stan płatności i zwroty. Numerów kart tu nie ma, bo trzyma je Stripe.',
        en: 'The file has the buyer’s email, the product and the date. It also has the amount, currency, payment status and refunds. Card numbers stay with Stripe.',
      },
      shot: { name: 'krok-2-plik', alt: { pl: 'Trzy z kolumn pobranego pliku: e-mail, produkt i data', en: 'Three of the columns in the downloaded file: email, product and date' } },
      async run(r, { data }) {
        const [headers, ...rows] = csv.trim().split(/\r?\n/).map((line) => Array.from(line.matchAll(/"((?:[^"]|"")*)"/g), (match) => match[1].replaceAll('""', '"')));
        if (columns.some((key) => !headers.includes(key)) || rows.length !== data.buyers.length) throw new Error(`payments file: ${rows.length} rows, ${headers}`);
        await r.page.goto('about:blank');
        await r.page.setContent(`<meta charset="utf-8"><style>body{margin:0;display:grid;place-items:center;background:#f4f7f6;height:100vh}table{width:94%;font:20px system-ui;border-collapse:collapse;background:white;color:#193e39}th,td{padding:12px;text-align:left;border:1px solid #cedbd8}th{background:#154940;color:white;font-size:17px}</style><table></table>`);
        const table = r.page.locator('table');
        const draw = (keys) => table.evaluate((node, values) => {
          node.replaceChildren();
          values.forEach((row, i) => {
            const tr = node.insertRow();
            for (const value of row) tr.append(Object.assign(document.createElement(i ? 'td' : 'th'), { textContent: value }));
          });
        }, [keys, ...rows.map((row) => keys.map((key) => (key === 'Created At' ? row[headers.indexOf(key)].slice(0, 10) : row[headers.indexOf(key)])))]);
        // Vertical cut: a short table leaves room for the caption under it.
        if (pion) await r.page.addStyleTag({ content: 'table{width:98%!important;font-size:13px!important}th,td{padding:8px 3px!important}th{font-size:12px!important}' });
        await draw(columns);
        await r.look(table);
        // Vertical cut: the whole table stays the target, so the caption keeps off its header.
        if (!pion) await r.look(table.locator('td').first());
        await r.shot(this.shot.name, [table], 12, 860);
        if (!pion) return;
        // The second sentence names other columns of the same file.
        await draw(['Customer Email', 'Amount (major units)', 'Currency', 'Status', 'Refunded Amount (major units)']);
        await r.look(table);
        await r.look(table);
      },
    },
    {
      say: {
        pl: 'Potem otwiera Produkty i klika Eksportuj. Ten plik obejmuje jedną stronę listy, czyli dziesięć produktów. Kasia ma jedenaście, więc przechodzi dalej i pobiera drugi raz.',
        en: 'Then she opens Products and clicks Export. That file holds one page of the list, ten products. Kate has eleven, so she moves on and downloads again.',
      },
      shot: { name: 'krok-3-produkty', alt: { pl: 'Potwierdzenie eksportu bieżącej listy 10 produktów', en: 'The confirmation to export the current list of 10 products' } },
      async run(r, { locale, m, signIn }) {
        await signIn();
        const open = r.page.getByRole('button', { name: m('admin.products.export'), exact: true }).first();
        await r.go(`/${locale}/dashboard/products`, open);
        for (const page of [1, 2]) {
          if (page === 2) await r.click(r.page.getByRole('button', { name: pion ? /^(Dalej|Next)$/ : '2', exact: !pion }), { wide: true });
          await r.click(open, { wide: true });
          const question = r.page.getByText(m('admin.products.exportConfirmMessage').replace('{count}', page === 1 ? '10' : '1'));
          await question.waitFor();
          if (page === 1) await r.shot(this.shot.name, [question.locator('..')], -6, 440);
          const confirm = question.locator('..').getByRole('button', { name: m('admin.products.export'), exact: true });
          let download;
          await r.click(confirm, { act: async () => {
            [download] = await Promise.all([r.page.waitForEvent('download'), confirm.click()]);
          } });
          console.log(`MEASURED ${locale}: products page ${page} of 11 products -> ${await rowsOf(download)} rows`);
        }
      },
    },
  ],
};
