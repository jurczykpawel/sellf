import { readFile } from 'node:fs/promises';
import { pion } from '../scripts/tutorial/pion.mjs';
import { asLiveOrders } from './skad-przychodza-kupujacy.mjs';

const columns = ['Created At', 'Product Name', 'Amount (major units)', 'Currency', 'Status', 'Refunded Amount (major units)'];
const exportButton = (page, m) => page.getByRole('button', { name: m('admin.payments.filters.exportCsv') });

export default {
  data: {
    pl: { name: 'Presety Tomka', currency: 'PLN', price: 49 },
    en: { name: 'Tom’s presets', currency: 'USD', price: 15 },
  },
  async seed(db, { name, currency, price }) {
    const { data, error } = await db.from('products').insert({
      name, slug: 'presets', currency, price, description: name, is_active: true,
    }).select('id').single();
    if (error) throw error;
    const amount = price * 100;
    const sales = [3, 5, 7, 10, 12].map((days, i) => ({
      product_id: data.id, customer_email: 'photo' + i + '@example.com', session_id: 'cs_test_presets' + i,
      amount, currency, created_at: new Date(Date.now() - days * 86400000).toISOString(),
      status: i === 2 ? 'refunded' : 'completed', refunded_amount: i === 2 ? amount : 0,
    }));
    const saved = await db.from('payment_transactions').insert(sales);
    if (saved.error) throw saved.error;
  },
  steps: [
    {
      say: {
        pl: 'Jak wysłać księgowej sprzedaż za cały miesiąc razem ze zwrotami? Tomek sprzedaje presety do zdjęć po czterdzieści dziewięć złotych. W Płatnościach zostawia wszystkie statusy i wybiera ostatnie dziewięćdziesiąt dni.',
        en: 'How do you send your accountant a full month of sales including refunds? Tom sells photo presets for fifteen dollars a pack. In Payments he keeps all statuses and selects the last ninety days.',
      },
      shot: { name: 'filtry', alt: { pl: 'Zakres dat i eksport CSV', en: 'Date range and CSV export' } },
      async run(r, { locale, m }) {
        const dates = r.page.locator('#payment-date-range-filter');
        const status = r.page.locator('#payment-status-filter');
        // The panel counts no test payments, and the seeded sales are ones.
        await asLiveOrders(r.db);
        await r.go('/' + locale + '/dashboard/payments', dates);
        await r.look(status);
        if (await status.inputValue() !== 'all') await r.select(status, 'all');
        await r.select(dates, '90');
        await r.shot(this.shot.name, [status.locator('..'), dates.locator('..'), exportButton(r.page, m)], 10, 860);
      },
    },
    {
      say: {
        pl: 'Teraz klika Eksportuj CSV. Zobacz, co dostał w pliku. Tu masz datę zamówienia, obok nazwę produktu, kwotę i walutę.',
        en: 'He clicks Export CSV. Here are the columns he needs from the download. Each row shows the order date, product name, amount and currency.',
      },
      shot: { name: 'tabela', alt: { pl: 'Sprzedaż i zwrot w pliku Tomka', en: 'Sales and a refund in Tom’s file' } },
      async run(r, { m, data }) {
        const button = exportButton(r.page, m);
        let download;
        await r.click(button, { act: async () => {
          [download] = await Promise.all([r.page.waitForEvent('download'), button.click()]);
        } });
        const csv = await readFile(await download.path(), 'utf8');
        // Sellf quotes every field. The seeded values contain no embedded line breaks.
        const [headers, ...rows] = csv.trim().split(/\r?\n/).map(line =>
          Array.from(line.matchAll(/"((?:[^"]|"")*)"/g), match => match[1].replaceAll('""', '"')));
        const indexes = columns.map(key => headers.indexOf(key));
        const sales = rows.filter(row => row[indexes[1]] === data.name);
        if (indexes.includes(-1) || sales.length !== 5 || !sales.some(row => row[indexes[4]] === 'refunded'))
          throw new Error('Expected five preset orders including a refund in the Sellf export');
        await r.page.goto('about:blank');
        await r.page.setContent(`<style>
          body{margin:0;display:grid;place-items:center;background:#f4f7f6;height:100vh}
          table{width:min(96%,980px);font:17px system-ui;font-variant-numeric:tabular-nums;border-collapse:collapse;background:white;color:#193e39}
          th,td{padding:14px 10px;text-align:left;border:1px solid #cedbd8}
          td:first-child{white-space:nowrap}
          th{background:#154940;color:white;font-size:15px}
          tr.refund{background:#fff0d6;color:#763d07}
          ${pion ? 'table{width:100%;font-size:12px}th,td{padding:12px 3px}th{font-size:11px}' : ''}
        </style><table></table>`);
        await r.page.locator('table').evaluate((table, values) => {
          values.forEach((row, i) => {
            const tr = table.insertRow();
            if (row.includes('refunded')) tr.className = 'refund';
            for (const value of row) {
              const cell = document.createElement(i ? 'td' : 'th');
              cell.textContent = value;
              tr.append(cell);
            }
          });
        }, [columns, ...sales.map(row => indexes.map((index, i) => i ? row[index] : row[index].slice(0, 10)))]);
        const table = r.page.locator('table');
        await r.look(table);
        await r.look(table.locator('th').first());
        await r.look(table.locator('th').nth(2));
        await r.shot(this.shot.name, [table], 12, 860);
      },
    },
    {
      say: {
        pl: 'Spójrz na zaznaczony wiersz. Tomek oddał klientowi całą kwotę. Zwrot widać w ostatniej kolumnie, a po lewej nadal jest data zakupu. W arkuszu wybierz swój miesiąc i sprawdź osobno zwroty za starsze zamówienia.',
        en: 'Look at the highlighted row. Tom returned all fifteen dollars. The refund is on the right, but the date on the left is still the order date. Filter by month and check refunds on older orders separately.',
      },
      async run(r) {
        await r.look(r.page.locator('tr.refund'));
        await r.look(r.page.locator('tr.refund td').last());
        await r.look(r.page.locator('tr.refund td').first());
      },
    },
  ],
};
