/** Film and pictures of the post: a guest list that takes a purchase from the shop and rejects a made-up one. */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve4, resolveNs, Resolver } from 'node:dns/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { QUICK_TUNNEL_URL, tunnelPlan } from '../../admin-panel/scripts/cloudflared-tunnel.ts';
import { nameShop } from './alternatywa-dla-kajabi.mjs';
import { buy } from './skad-przychodza-kupujacy.mjs';

const port = 3958;
const list = `http://localhost:${port}`;
let receiver;
let secret;
let page;
let guests = [];
const seen = new Set();

export default {
  data: {
    pl: { lang: 'pl', slug: 'degustacja-serow', currency: 'PLN', price: 89, name: 'Degustacja serów', shop: 'Sklep Olka', url: 'https://goscie.example.com/zakup', title: 'Lista gości Olka', empty: 'Jeszcze nikogo', added: 'dopisano', rejected: 'odrzucone: zły podpis', buyer: ['kasia@example.com', 'Kasia Nowak'] },
    en: { lang: 'en', slug: 'cheese-tasting', currency: 'USD', price: 25, name: 'Cheese tasting', shop: 'Oliver’s Shop', url: 'https://guests.example.com/purchase', title: 'Oliver’s guest list', empty: 'Nobody yet', added: 'added', rejected: 'rejected: bad signature', buyer: ['kate@example.com', 'Kate Smith'] },
  },

  async seed(db, data) {
    await nameShop(db, data.shop);
    await db.from('products').insert({ name: data.name, slug: data.slug, price: data.price, currency: data.currency, description: `${data.shop}. ${data.name}.`, is_active: true }).throwOnError();
    page = data;
    guests = [];
    receiver ??= await guestList(data);
  },

  close: () => receiver?.close(),

  steps: [
    {
      say: {
        pl: 'Skąd Twój system ma wiedzieć, że informacja o zakupie przyszła ze sklepu? Olek sprzedaje bilety na degustacje serów i ma własną listę gości.',
        en: 'How can your system know that a purchase message came from your store? Oliver sells cheese tasting tickets and has his own guest list.',
      },
      async run(r) {
        await r.page.goto(`${list}/`);
        await r.look(r.page.locator('main'));
      },
    },
    {
      say: {
        pl: 'Otwiera Integracje Webhook i klika Dodaj Endpoint. Wkleja adres listy i zaznacza Zakup zakończony.',
        en: 'He opens Webhook Integrations and clicks Add Endpoint. He pastes the address of the list and ticks Purchase Completed.',
      },
      shot: { name: 'endpoint', alt: { pl: 'Nowy webhook z adresem listy gości i zdarzeniem Zakup zakończony', en: 'A new webhook with the guest list address and the Purchase Completed event' } },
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
        pl: 'Kopiuje Sekret Podpisu, bo w całości widać go tylko raz, i wpisuje go na serwerze listy.',
        en: 'He copies the Signing Secret, shown in full only once, and puts it on the server of the list.',
      },
      async run(r, { m }) {
        await r.page.addStyleTag({ content: '[role=dialog] input[readonly]{filter:blur(9px)!important}' });
        const dialog = r.page.getByRole('dialog');
        const created = r.page.waitForResponse((res) => res.url().endsWith('/api/v1/webhooks') && res.request().method() === 'POST');
        await r.click(dialog.getByRole('button', { name: m('admin.webhooks.create'), exact: true }), { wide: true });
        secret = (await (await created).json()).data.secret;
        if (!secret) throw new Error('No signing secret in the answer');
        await r.page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
        await r.click(dialog.getByRole('button', { name: m('admin.webhooks.copy'), exact: true }));
        await r.click(r.page.getByRole('button', { name: m('admin.webhooks.createdSecretDone') }), { wide: true });
      },
    },
    {
      say: {
        pl: 'Kasia płaci kartą za bilet.',
        en: 'Kate pays for a ticket by card.',
      },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const sent = await buy(r.page, `/${locale}/p/${data.slug}`, m, ...data.buyer);
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Sklep wysyła wiadomość, lista sprawdza podpis i dopisuje Kasię.',
        en: 'The store sends a message, the list checks the signature and adds Kate.',
      },
      shot: { name: 'lista', alt: { pl: 'Lista gości z dopisaną kupującą po zakupie biletu', en: 'The guest list with the buyer added after buying a ticket' } },
      async run(r, { data }) {
        await reloadUntil(r.page, data.buyer[0]);
        await r.look(r.page.locator('main'));
        await r.shot(this.shot.name, [r.page.locator('main')], 4, 390);
      },
    },
    {
      say: {
        pl: 'Teraz ktoś wysyła na ten sam adres zmyśloną wiadomość o zakupie. Lista pokazuje odrzucone: zły podpis i nikogo nie dopisuje.',
        en: 'Now someone sends a made-up purchase message to the same address. The list shows rejected: bad signature, and adds nobody.',
      },
      shot: { name: 'odrzucone', alt: { pl: 'Lista gości z wpisem odrzucone: zły podpis', en: 'The guest list with a rejected: bad signature entry' } },
      async run(r, { data }) {
        const forged = await fetch(receiver.url, {
          method: 'POST',
          headers: { 'x-sellf-signature': `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}` },
          body: JSON.stringify({ id: 'made-up', event: 'purchase.completed', data: { customer: { email: 'nobody@example.com' } } }),
        });
        if (forged.status !== 401) throw new Error(`The made-up message got HTTP ${forged.status}`);
        await reloadUntil(r.page, data.rejected);
        await r.look(r.page.locator('main'));
        await r.shot(this.shot.name, [r.page.locator('main')], 4, 390);
      },
    },
  ],
};

/** The shop sends right after the purchase, but the page does not refresh by itself. */
async function reloadUntil(target, text) {
  for (let attempt = 0; attempt < 30; attempt++) {
    await target.goto(`${list}/`);
    if (await target.getByText(text).count()) return;
    await target.waitForTimeout(2000);
  }
  throw new Error(`The guest list never showed: ${text}`);
}

/** The signature check is the very code of the post, taken from the text a developer reads. */
async function codeOfThePost() {
  const post = readFileSync(resolve(import.meta.dirname, '../src/content/blog/czy-webhook-o-zakupie-jest-prawdziwy.md'), 'utf8');
  const file = join(tmpdir(), `sellf-film-signature-${process.pid}.mjs`);
  writeFileSync(file, post.match(/```js\n([\s\S]*?)```/)[1]);
  return import(pathToFileURL(file).href);
}

/** Olek's guest list behind a temporary public https address, as in scripts/tutorial/tunnel.mjs. */
async function guestList() {
  const { isFromShop } = await codeOfThePost();
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      if (request.method !== 'POST') {
        const rows = guests.map(([text, note, bad]) => `<li class="${bad ? 'bad' : ''}"><b>${text}</b><span>${note}</span></li>`).join('');
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return response.end(`<!doctype html><html lang="${page.lang}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${page.title}</title>
<style>body{margin:0;background:#f3f1ea;color:#1f2a1f;font:18px/1.5 system-ui}main{max-width:560px;margin:auto;padding:16px}h1{font-size:26px}ul{list-style:none;padding:0}li{background:#fff;border-radius:12px;padding:12px 16px;margin:10px 0;display:flex;flex-direction:column}li.bad{background:#fde8e8;color:#8a1c1c}</style></head>
<body><main><h1>${page.title}</h1>${rows ? `<ul>${rows}</ul>` : `<p>${page.empty}</p>`}</main></body></html>`);
      }
      if (!isFromShop(body, request.headers['x-sellf-signature'], secret)) {
        // The probe of the tunnel carries no signature header and stays off the list.
        if (request.headers['x-sellf-signature']) guests.push([page.rejected, '', true]);
        response.statusCode = 401;
        return response.end();
      }
      const { id, event, data } = JSON.parse(body);
      if (event === 'purchase.completed' && !seen.has(id)) {
        seen.add(id);
        guests.push([data.customer.email, page.added]);
      }
      response.end('ok');
    });
  });
  await new Promise((done) => server.listen(port, done));
  const plan = tunnelPlan(undefined, `http://127.0.0.1:${port}`);
  const child = spawn('cloudflared', plan.args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (chunk) => (log += chunk));
  child.stderr.on('data', (chunk) => (log += chunk));
  const close = () => {
    child.kill();
    server.close();
    plan.dispose();
  };
  // The DNS record appears minutes late; asking the system resolver before that caches "no such host".
  const authority = new Resolver();
  let published = false;
  for (const deadline = Date.now() + 360_000; Date.now() < deadline && child.exitCode === null; await new Promise((done) => setTimeout(done, 2000))) {
    const url = log.match(QUICK_TUNNEL_URL)?.[0];
    if (!url) continue;
    const host = new URL(url).hostname;
    try {
      if (!published) {
        authority.setServers(await resolve4((await resolveNs(host.split('.').slice(1).join('.')))[0]));
        await authority.resolve4(host);
        published = true;
      }
      await resolve4(host);
      if ((await fetch(url, { signal: AbortSignal.timeout(5000) })).ok) return { url, close };
    } catch {
      // not published yet
    }
  }
  close();
  throw new Error(`No public address for the guest list: ${log.slice(-600)}`);
}
