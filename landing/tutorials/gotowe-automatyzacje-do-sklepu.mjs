/** Film and pictures of the post: a sale goes to the shop's webhook and the spreadsheet template writes a row from it. */
import { readFileSync } from 'node:fs';
import { publicReceiver } from '../scripts/tutorial/tunnel.mjs';
import { nameShop } from './alternatywa-dla-kajabi.mjs';
import { buy } from './skad-przychodza-kupujacy.mjs';

let receiver;

export default {
  data: {
    pl: {
      slug: 'foto-telefonem', name: 'Kurs fotografii telefonem', price: 149, currency: 'PLN', shop: 'Sklep Olka', url: 'https://n8n.example.com/webhook/sprzedaz', template: '-PL',
      sheet: 'Sprzedaż Olka', buyers: [['ewa@example.com', 'Ewa Kowalska'], ['adam@example.com', 'Adam Kowalski']],
    },
    en: {
      slug: 'phone-photography', name: 'Phone photography course', price: 49, currency: 'USD', shop: 'Oliver’s Shop', url: 'https://n8n.example.com/webhook/sale', template: '',
      sheet: 'Oliver’s sales', buyers: [['emma@example.com', 'Emma Smith'], ['jack@example.com', 'Jack Doe']],
    },
  },

  async seed(db, { slug, name, price, currency, shop }) {
    await nameShop(db, shop);
    await db.from('products').insert({ name, slug, price, currency, description: `${shop}. ${name}.`, is_active: true }).throwOnError();
    receiver ??= await publicReceiver();
  },
  close: () => receiver?.close(),

  steps: [
    {
      say: {
        pl: 'Olek sprzedaje kurs fotografii telefonem i każdą sprzedaż przepisuje do arkusza. Dziś ustawia, żeby wiersz dopisywał się sam.',
        en: 'Oliver sells a phone photography course and types every sale into a spreadsheet. Today he sets it up so the row adds itself.',
      },
      async run(r, { data }) {
        await hideEmptyFrame(r.page);
        await drawSheet(r, data, []);
      },
    },
    {
      say: {
        pl: 'Otwiera Webhooki i klika Dodaj Endpoint. Wkleja adres z n8n i zaznacza Zakup zakończony.',
        en: 'He opens Webhooks and clicks Add Endpoint. He pastes the address from n8n and ticks Purchase Completed.',
      },
      shot: { name: 'endpoint', alt: { pl: 'Nowy webhook z adresem n8n i zaznaczonym zdarzeniem Zakup zakończony', en: 'A new webhook with the n8n address and the Purchase Completed event ticked' } },
      async run(r, { locale, data, m }) {
        // The reader's address stays on screen; the panel saves and calls the temporary public one behind it.
        await r.page.route('**/api/v1/webhooks**', async (route) => {
          const body = route.request().postData();
          const response = await route.fetch(body ? { postData: body.replaceAll(data.url, receiver.url) } : {});
          await route.fulfill({ response, body: (await response.text()).replaceAll(receiver.url, data.url) });
        });
        const add = r.page.getByRole('button', { name: m('admin.webhooks.addEndpoint') }).first();
        await r.go(`/${locale}/dashboard/webhooks`, add);
        await r.click(add, { wide: true });
        const url = r.page.locator('#webhook-url');
        await r.type(url, data.url);
        const event = r.page.locator('#webhook-events label').filter({ hasText: 'purchase.completed' });
        await r.click(event, { act: () => event.locator('input').check() });
        await r.shot(this.shot.name, [url.locator('xpath=..'), event], 14, 440);
      },
    },
    {
      say: {
        pl: 'Sellf pokazuje Sekret Podpisu tylko raz, więc Olek od razu kopiuje go do szablonu.',
        en: 'Sellf shows the Signing Secret only once, so Oliver copies it into the template right away.',
      },
      async run(r, { m }) {
        await r.page.addStyleTag({ content: '[role=dialog] input[readonly]{filter:blur(9px)!important}' });
        const dialog = r.page.getByRole('dialog');
        await r.click(dialog.getByRole('button', { name: m('admin.webhooks.create'), exact: true }), { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.webhooks.createdSecretDone') }), { wide: true });
      },
    },
    {
      say: {
        pl: 'Ewa płaci kartą za kurs.',
        en: 'Emma pays for the course by card.',
      },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${data.slug}`, title);
        const sent = await buy(r.page, `/${locale}/p/${data.slug}`, m, ...data.buyers[0]);
        await r.look(sent.locator('..'));
        // Here the page is still the shop's: the drawing of the sheet has no storage to clear.
        await r.page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
      },
    },
    {
      say: {
        pl: 'W arkuszu Olka przybywa wiersz: data, adres Ewy, kurs i sto czterdzieści dziewięć złotych.',
        en: 'A row appears in Oliver’s sheet: the date, Emma’s email, the course and forty-nine dollars.',
      },
      shot: { name: 'arkusz', alt: { pl: 'Arkusz z jednym wierszem sprzedaży kursu za 149 zł', en: 'A spreadsheet with one row for a $49 course sale' } },
      async run(r, { data }) {
        await drawSheet(r, data, await rows(r, data, 1));
        await r.shot(this.shot.name, [r.page.locator('main')], 4, 390);
      },
    },
    {
      say: {
        pl: 'Potem kupuje Adam. Arkusz dostaje drugi wiersz, a Olek niczego nie wpisuje.',
        en: 'Then Jack buys. The sheet gets a second row, and Oliver types nothing.',
      },
      shot: { name: 'arkusz-2', alt: { pl: 'Arkusz z dwoma wierszami sprzedaży kursu', en: 'A spreadsheet with two course sale rows' } },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await buy(r.page, `/${locale}/p/${data.slug}`, m, ...data.buyers[1]);
        await drawSheet(r, data, await rows(r, data, 2));
        await r.shot(this.shot.name, [r.page.locator('main')], 4, 390);
      },
    },
  ],
};

/** The template's own Format Row Data code, run on the messages the shop really sent about the purchases. */
async function rows(r, data, count) {
  const { readBuyerPayload } = await import('../../admin-panel/src/lib/webhooks/buyer-payload-storage.ts');
  const template = JSON.parse(readFileSync(new URL(`../../n8n/sellf-purchase-google-sheets${data.template}.json`, import.meta.url), 'utf8'));
  const code = template.nodes.find((node) => node.name === 'Format Row Data').parameters.jsCode;
  for (let attempt = 0; attempt < 60; attempt++) {
    const { data: logs, error } = await r.db.from('webhook_logs').select('payload').eq('event_type', 'purchase.completed').order('created_at');
    if (error) throw error;
    if (logs.length >= count) {
      const bodies = await Promise.all(logs.map((log) => readBuyerPayload(log.payload)));
      return bodies.map((body) => new Function('$input', code)({ first: () => ({ json: { body } }) })[0].json);
    }
    await r.page.waitForTimeout(1000);
  }
  throw new Error(`The shop sent fewer than ${count} purchase messages`);
}

/** A drawing of the sheet: the template's column names and the values it wrote. */
async function drawSheet(r, data, lines) {
  const columns = ['date', 'email', 'product', 'amount', 'currency'];
  if (lines.some((line, i) => line.email !== data.buyers[i][0] || line.amount !== data.price)) throw new Error(`Unexpected rows: ${JSON.stringify(lines)}`);
  const cell = (text, head, i) => `<${head ? 'th' : 'td'} data-column="${columns[i]}" style="border:1px solid #d1d5db;padding:6px 8px;text-align:left;overflow-wrap:anywhere">${text}</${head ? 'th' : 'td'}>`;
  const row = (values, head) => `<tr>${values.map((value, i) => cell(value, head, i)).join('')}</tr>`;
  await r.page.goto('about:blank');
  await r.page.setContent(`<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#e5e7eb;font:13px system-ui;color:#111827">
    <style>@media (max-width:500px){table,tbody,tr,td{display:block}colgroup,tr:first-child{display:none}tr+tr{margin-top:8px}td::before{content:attr(data-column) ': ';font-weight:600}}</style>
    <main style="box-sizing:border-box;width:min(720px,100vw);padding:14px;background:#fff;border-radius:12px">
      <div style="font:600 17px system-ui;margin-bottom:10px">${data.sheet}</div>
      <table style="width:100%;border-collapse:collapse;table-layout:fixed">
        <colgroup><col style="width:19%"><col style="width:27%"><col style="width:26%"><col style="width:13%"><col style="width:15%"></colgroup>
        ${row(columns, true)}${lines.map((line) => row(columns.map((key) => line[key]))).join('')}${lines.length ? '' : row(columns.map(() => '&nbsp;'))}
      </table></main></body>`);
  await r.look(r.page.locator('main'));
}

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}
