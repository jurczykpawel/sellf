/** Film and pictures of the post: a furniture price calculator on its own address, whose offer button opens for buyers. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { setupShop } from './faktura-ze-zwolnieniem-z-vat.mjs';
import { buy } from './skad-przychodza-kupujacy.mjs';

const port = 3957;
export const tool = `https://stolarnia.localtest.me:${port}`;
let server;
let current;
let snippet = '';

export default {
  data: {
    pl: {
      lang: 'pl', shop: 'Sklep Marka', slug: 'kalkulator-pro', name: 'Kalkulator Pro', price: 49, currency: 'PLN', unit: 'zł',
      note: 'Sklep Marka. Gotowa oferta dla klienta z kalkulatora wyceny.', title: 'Wycena mebli na wymiar',
      labels: ['Materiał (zł)', 'Godziny pracy', 'Stawka za godzinę (zł)'], values: ['800', '12', '90'], total: 'Cena dla klienta',
      button: 'Pobierz ofertę', more: 'Gotową ofertę odblokujesz w Kalkulatorze Pro', offer: 'Oferta dla klienta', line: 'Meble na wymiar, wykonanie i montaż',
      buyer: ['ewa@example.com', 'Ewa Nowak'],
    },
    en: {
      lang: 'en', shop: 'Mark’s Shop', slug: 'calculator-pro', name: 'Calculator Pro', price: 15, currency: 'USD', unit: '$',
      note: 'Mark’s Shop. A ready client quote from the price calculator.', title: 'Custom furniture quote',
      labels: ['Materials ($)', 'Hours of work', 'Hourly rate ($)'], values: ['400', '12', '45'], total: 'Price for the client',
      button: 'Download quote', more: 'Unlock the ready quote with Calculator Pro', offer: 'Quote for your client', line: 'Custom furniture, built and fitted',
      buyer: ['emma@example.com', 'Emma Smith'],
    },
  },

  async seed(db, data) {
    await setupShop(db, data);
    const item = { id: 'tool', type: 'markdown_text', title: data.title, config: { markdown: `[${data.title}](${tool})` }, order: 0, is_active: true };
    const { error } = await db.from('products').insert({ name: data.name, slug: data.slug, price: data.price, currency: data.currency, description: data.note, is_active: true, content_delivery_type: 'content', content_config: { content_items: [item] } });
    if (error) throw error;
    const admin = await db.from('admin_users').select('user_id').single();
    if (admin.error) throw admin.error;
    const settings = await db.from('seller_embed_settings').upsert({ seller_id: admin.data.user_id, allowed_embed_origins: [tool] });
    if (settings.error) throw settings.error;
    current = data;
    serve();
  },

  close: () => server?.close(),

  steps: [
    {
      say: {
        pl: 'Marek, stolarz, ma na stronie kalkulator wyceny mebli, z którego korzystają też inni stolarze. Gotową ofertę chce dawać kupującym. W menu produktu wybiera Generuj kod blokowania elementów i kopiuje kod.',
        en: 'Mark, a carpenter, has a furniture price calculator that other carpenters use too. He wants the ready quote for buyers. In the product menu he chooses Generate gating snippet and copies the code.',
      },
      shot: { name: 'krok-1-kod', alt: { pl: 'Okno z kodem do wklejenia w head strony z kalkulatorem', en: 'The window with the code to paste in the head of the calculator page' } },
      async run(r, { locale, data, m }) {
        await preparePage(r.page, data.shop);
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit.locator('xpath=ancestor::tr[1]').getByRole('button', { name: m('admin.products.moreActions') }));
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        await r.click(r.page.getByText(m('admin.products.generateGatingSnippet'), { exact: true }), { wide: true });
        const code = r.page.locator('pre').filter({ hasText: 'api/loginwall/gate.js' }).first();
        await code.waitFor();
        snippet = await r.page.evaluate(() => window.__snippet);
        if (!snippet) throw new Error('the gating snippet was not captured');
        await r.look(code);
        const copy = r.page.getByRole('button', { name: m('gateSnippet.copyCode') }).first();
        await r.shot(this.shot.name, [r.page.getByText(m('gateSnippet.snippetLabel').replace(/'/g, ''), { exact: true }), copy, code], 14, 440);
        await r.click(copy, { wide: true });
      },
    },
    {
      say: {
        pl: 'Marek otwiera swoją stronę jako gość. Materiał osiemset, dwanaście godzin po dziewięćdziesiąt. Wychodzi tysiąc osiemset osiemdziesiąt złotych. Przycisk Pobierz ofertę jest zamknięty, a nad nim stoi link do zakupu.',
        en: 'Mark opens his page as a guest. Materials four hundred, twelve hours at forty five. That makes nine hundred and forty dollars. Download quote is locked, with a link to buy above it.',
      },
      shot: { name: 'krok-2-gosc', alt: { pl: 'Kalkulator u gościa: wynik 1880 zł, przycisk Pobierz ofertę zamknięty', en: 'The calculator for a guest: $940, the Download quote button locked' } },
      async run(r, { data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        // The sample page has a certificate made for this recording.
        const browser = await r.page.context().newCDPSession(r.page);
        await browser.send('Security.setIgnoreCertificateErrors', { ignore: true });
        await openTool(r, data);
        await fill(r, data);
        await r.look(r.page.locator('#offer-button'));
        await r.shot(this.shot.name, [r.page.locator('header'), r.page.locator('main')], 0, 390);
      },
    },
    {
      say: {
        pl: 'Stolarka Ewa płaci za Kalkulator Pro czterdzieści dziewięć złotych. Potem potwierdza swój e-mail linkiem z wiadomości.',
        en: 'Emma, another carpenter, pays fifteen dollars for Calculator Pro. Then she confirms her email with the link in the message.',
      },
      async run(r, { locale, data, m }) {
        const sent = await buy(r.page, `/${locale}/p/${data.slug}`, m, ...data.buyer);
        await r.arrive(sent);
        await r.look(sent.locator('..'));
        await openMail(r, locale, data.buyer[0]);
      },
    },
    {
      say: {
        pl: 'Ewa wraca na stronę z kalkulatorem i liczy tę samą wycenę. Przycisk jest już włączony, więc pobiera ofertę.',
        en: 'She goes back to the calculator and works out the same price. The button is now on, so she downloads the quote.',
      },
      shot: { name: 'krok-3-oferta', alt: { pl: 'Oferta dla klienta na 1880 zł po kliknięciu Pobierz ofertę', en: 'The quote for a client for $940 after clicking Download quote' } },
      async run(r, { data }) {
        await openTool(r, data);
        await fill(r, data);
        const button = r.page.locator('#offer-button');
        await r.click(button);
        const offer = r.page.locator('#offer');
        await offer.waitFor({ state: 'visible' });
        await r.look(offer);
        await r.shot(this.shot.name, [button, offer], 16, 390);
      },
    },
  ],
};

/** Test-mode labels and the empty product picture stay out of the film. The calculator page is left alone: its snippet needs the local address. */
async function preparePage(page, shop) {
  await page.addInitScript(({ name, tool }) => {
    if (location.origin === tool) return;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
    new MutationObserver(() => {
      if (!document.body) return;
      // A reader's snippet carries the address of their shop; the film's page gets the original, kept before the swap.
      for (const el of document.querySelectorAll('pre')) {
        const local = /http:\/\/localhost:\d+/g;
        if (!el.textContent.match(local)) continue;
        if (el.textContent.includes('api/loginwall/gate.js')) window.__snippet = el.textContent;
        el.textContent = el.textContent.replace(local, 'https://shop.example.com');
      }
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) {
        if (/^(test mode|sandbox|tryb testowy|środowisko testowe)$/i.test(node.data.trim())) node.parentElement.style.visibility = 'hidden';
        if (/ sandbox$/i.test(node.data.trim())) node.data = name;
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, { name: shop, tool });
}

export async function openTool(r, data) {
  await r.page.goto(tool);
  const button = r.page.locator('#offer-button.sellf-feature-locked, #offer-button:enabled');
  await r.page.waitForFunction(() => window.SellfGate, null, { timeout: 120_000 });
  // The page has no React, so r.arrive would wait for hydration for ever.
  await button.waitFor();
  await r.look(r.page.getByRole('heading', { name: data.title }));
}

async function fill(r, data) {
  for (const [i, value] of data.values.entries()) await r.type(r.page.locator('input').nth(i), value);
}

/** The mail that came after the purchase, shown in the window; its link signs the buyer in to the shop. */
export async function openMail(r, locale, email) {
  // The stack of the film has its own mailbox; the helper reads the address when it is imported.
  process.env.MAILPIT_URL = 'http://127.0.0.1:45624';
  const { waitForEmail, extractMagicLink, openMagicLink } = await import('../../admin-panel/tests/helpers/mailpit.ts');
  const mail = await waitForEmail(email, { timeout: 60_000 });
  const link = extractMagicLink(mail.HTML);
  await r.page.goto('about:blank');
  await r.page.setContent(`<meta charset="utf-8"><div style="font:16px system-ui;padding:12px 16px;background:#fff;color:#111">${locale === 'pl' ? 'Do' : 'To'}: ${email}<br><b>${locale === 'pl' ? 'Temat' : 'Subject'}: ${mail.Subject}</b></div>${mail.HTML}`);
  // The footer of a local stack carries its own address.
  await r.page.evaluate(() => [...document.querySelectorAll('p')].find((p) => p.textContent.includes('©'))?.closest('tr').remove());
  const button = r.page.locator('a[href*="token_hash="]').first();
  await r.look(button);
  await r.click(button, { act: () => openMagicLink(r.page, link), wide: true });
}

/** A made-up calculator page with the snippet from the panel in its head. */
function serve() {
  if (server) return;
  const dir = mkdtempSync(`${tmpdir()}/sellf-tool-`);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`, '-days', '1', '-subj', '/CN=stolarnia.localtest.me'], { stdio: 'ignore' });
  server = createServer({ key: readFileSync(`${dir}/key.pem`), cert: readFileSync(`${dir}/cert.pem`) }, (request, response) => {
    const d = current;
    const buy = `<p><a href="${process.env.SITE_URL}/${d.lang}/p/${d.slug}">${d.more}</a></p>`;
    const money = (n) => (d.lang === 'pl' ? `${n} zł` : `$${n}`);
    const [material, hours, rate] = d.values.map(Number);
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html lang="${d.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${d.title}</title>
${snippet}
<style>body{margin:0;background:#f7f3ec;color:#2b2118;font:17px/1.4 system-ui}header{background:#6b4423;color:#fff;padding:10px 20px;font-weight:bold}main{max-width:520px;margin:auto;padding:4px 18px 24px}h1{font-size:23px;margin:10px 0}label{display:flex;justify-content:space-between;gap:12px;margin:6px 0}input{width:110px;font:inherit;padding:2px 8px}output{font-weight:bold}p{margin:8px 0}a{color:#8a4b12}button{font:inherit;font-weight:bold;padding:8px 18px;border:0;border-radius:8px;background:#6b4423;color:#fff}button:disabled{background:#c9bfb2}#offer{background:#fff;border:1px solid #d8cbb8;border-radius:8px;padding:6px 14px;margin-top:10px}</style></head>
<body><header>${d.lang === 'pl' ? 'Stolarnia Marka' : 'Mark’s Workshop'}</header><main><h1>${d.title}</h1>
${d.labels.map((label) => `<label>${label}<input inputmode="numeric"></label>`).join('')}
<p>${d.total}: <output></output></p>
<div data-sellf-product="${d.slug}"><div data-no-session>${buy}</div><div data-no-access>${buy}</div></div>
<button id="offer-button" data-sellf-feature="${d.slug}">${d.button}</button>
<div id="offer" hidden><b>${d.offer}</b><p>${d.line}<br><b>${money(material + hours * rate)}</b></p></div></main>
<script>
const inputs = [...document.querySelectorAll('input')];
const total = () => { const [m, h, r] = inputs.map((i) => Number(i.value)); return m + h * r; };
inputs.forEach((i) => i.addEventListener('input', () => { document.querySelector('output').textContent = ${d.lang === 'pl' ? "total() + ' zł'" : "'$' + total()"}; }));
document.querySelector('#offer-button').addEventListener('click', () => {
  document.querySelector('#offer').hidden = false;
  const file = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([document.querySelector('#offer').innerText])), download: 'oferta.txt' });
  file.click();
});
</script></body></html>`);
  }).listen(port);
}
