/** Film and pictures of the post: a lesson in PlayerStack on the seller's own page asks for an email halfway, the list arrives after the link. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { preparePage, setupShop } from './faktura-ze-zwolnieniem-z-vat.mjs';

const port = 3956;
const site = `http://localhost:${port}`;
/** The lead form accepts only an https video address, so the page asks this one and the browser answers it from the file below. */
const videoUrl = 'https://lessons.example.com/watercolour.webm';
const shop = 'http://localhost:3955';
const vendor = resolve(import.meta.dirname, '../public/vendor/playerstack/627286e');
let server;

export default {
  data: {
    pl: {
      shop: 'Pracownia Hani', currency: 'PLN', slug: 'lista-farb', name: 'Lista farb i pędzli', email: 'iga@example.com', lang: 'pl',
      page: 'Akwarela od zera', lead: 'Lekcja pokazowa: pierwsza plama.', list: '- Trzy tubki: żółta, niebieska i czerwona\n- Pędzel okrągły numer 8\n- Papier akwarelowy 300 g',
      item: 'Pędzel okrągły numer 8',
    },
    en: {
      shop: 'Hannah’s Studio', currency: 'USD', slug: 'paint-list', name: 'Paint and brush list', email: 'ivy@example.com', lang: 'en',
      page: 'Watercolour from scratch', lead: 'Sample lesson: the first wash.', list: '- Three tubes: yellow, blue and red\n- Round brush size 8\n- 300 gsm watercolour paper',
      item: 'Round brush size 8',
    },
  },

  async seed(db, data) {
    const { shop: name, currency, slug, list } = data;
    await setupShop(db, { shop: name, currency });
    const content_config = { content_items: [{ id: 'list', type: 'markdown_text', title: data.name, config: { markdown: list }, order: 0, is_active: true }] };
    await db.from('products').insert({ name: data.name, slug, price: 0, currency, description: name, is_active: true, embed_enabled: true, content_delivery_type: 'content', content_config }).throwOnError();
    const admin = await db.from('admin_users').select('user_id').single().throwOnError();
    await db.from('seller_embed_settings').upsert({ seller_id: admin.data.user_id, allowed_embed_origins: [site] }).throwOnError();
    await serve(data);
  },

  close: () => server?.close(),

  steps: [
    {
      say: {
        pl: 'Jak zbierać zapisy w trakcie filmu na własnej stronie? Hania uczy akwareli i ma na stronie lekcję pokazową. W połowie film staje, a w odtwarzaczu pojawia się pole na e-mail.',
        en: 'How do you collect signups while a video plays on your own site? Hannah teaches watercolour and has a sample lesson there. Halfway through, the video stops and an email field appears in the player.',
      },
      shot: { name: 'formularz', alt: { pl: 'Formularz zapisu w odtwarzaczu na stronie z lekcją akwareli', en: 'Signup form inside the player on a watercolour lesson page' } },
      async run(r, { data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await preparePage(r.page, data.shop);
        const bytes = await lesson();
        await r.page.route(videoUrl, (route) => route.fulfill({ body: bytes, contentType: 'video/webm', headers: { 'accept-ranges': 'bytes' } }));
        // A plain page without React, so r.go would wait for hydration for ever.
        await r.page.goto(`${site}/`);
        await r.page.waitForFunction(() => document.querySelector('player-stack video')?.readyState >= 2, null, { timeout: 60_000 });
        await r.look(r.page.locator('player-stack'));
        await r.page.locator('player-stack video').evaluate((video) => ((video.muted = true), video.play()));
        const gate = r.page.locator('.playerstack-email-gate');
        await gate.waitFor({ timeout: 30_000 });
        await r.look(gate);
        await r.shot(this.shot.name, [r.page.locator('h1'), r.page.locator('player-stack')], 12, 440);
      },
    },
    {
      say: {
        pl: 'Iga wpisuje adres i klika Wyślij link. Widzi prośbę o sprawdzenie poczty, a film leci dalej.',
        en: 'Ivy types her address and clicks Send access link. She is asked to check her email, and the video plays on.',
      },
      async run(r, { data }) {
        const gate = r.page.locator('.playerstack-email-gate');
        await r.type(gate.locator('input[type="email"]'), data.email);
        const send = gate.locator('button[type="submit"]');
        const done = r.page.locator('.playerstack-email-gate-status').filter({ hasText: data.lang === 'pl' ? 'Sprawdź pocztę' : 'Check your email' });
        await r.click(send, { act: async () => { await send.click(); await done.waitFor({ timeout: 60_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Otwiera maila od sklepu, klika link, potem Zaloguj się, i dopiero teraz dostaje listę farb i pędzli.',
        en: 'She opens the email from the shop, clicks the link, then Sign in, and only now gets the paint and brush list.',
      },
      shot: { name: 'lista', alt: { pl: 'Lista farb i pędzli otwarta po kliknięciu linku z maila', en: 'The paint and brush list opened from the email link' } },
      async run(r, { locale, data, m }) {
        process.env.MAILPIT_URL = 'http://127.0.0.1:45624';
        const { waitForEmail } = await import('../../admin-panel/tests/helpers/mailpit.ts');
        const mail = await waitForEmail(data.email, { timeout: 60_000 });
        const [to, subject] = locale === 'pl' ? ['Do', 'Temat'] : ['To', 'Subject'];
        await r.page.goto('about:blank');
        await r.page.setContent(`<meta charset="utf-8"><div style="font:16px system-ui;padding:12px 16px;background:#fff;color:#111">${data.shop}<br>${to}: ${data.email}<br><b>${subject}: ${mail.Subject}</b></div>${mail.HTML}`);
        // The footer of a local stack carries its own address.
        await r.page.evaluate(() => [...document.querySelectorAll('p')].find((p) => p.textContent.includes('©'))?.closest('tr').remove());
        const button = r.page.locator('a[href*="token"]').first();
        await r.look(button);
        const item = r.page.getByText(data.item).first();
        // The link was asked for on another site, so the shop first asks the reader to confirm the sign-in.
        const confirm = r.page.getByRole('button', { name: m('auth.emailLinkConfirm.button') });
        await r.click(button, { act: async () => { await button.click(); await confirm.waitFor({ timeout: 60_000 }); }, wide: true });
        await r.click(confirm, { act: async () => { await confirm.click(); await item.waitFor({ timeout: 180_000 }); }, wide: true });
        await r.arrive(item);
        await r.look(item);
        // Scrolling to the title would put it under the sticky header.
        await r.page.evaluate(() => scrollTo(0, 0));
        await r.shot(this.shot.name, [r.page.getByRole('heading').first(), item], 40, 440);
      },
    },
    {
      say: {
        pl: 'Hania w Użytkownikach klika Zarządzaj dostępem przy adresie Igi. Widzi, że lista została przyznana.',
        en: 'Under Users, Hannah clicks Manage Access next to Ivy’s address and sees that the list was given to her.',
      },
      shot: { name: 'panel', alt: { pl: 'Dostęp nowej osoby do listy farb w panelu sklepu', en: 'A new person’s access to the paint list in the store panel' } },
      async run(r, { locale, data, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const manage = r.page.getByRole('button', { name: m('admin.users.manageAccessLabel').replace('{email}', data.email) });
        await r.go(`/${locale}/dashboard/users`, manage);
        await r.click(manage, { wide: true });
        const dialog = r.page.getByRole('dialog');
        const owned = dialog.getByText(data.name, { exact: true }).first();
        await r.look(owned);
        // The dialog role covers the dimmed page too; the card is inside.
        await r.shot(this.shot.name, [dialog.locator(':scope > div > div')], 0, 440);
      },
    },
    {
      say: {
        pl: 'Treść zgody i Wersja zgody są w produkcie, w sekcji Dane w koszyku. Kod odtwarzacza wkleja osoba od strony.',
        en: 'The consent wording and Consent version sit in the product, under Checkout details. Whoever runs the site adds the player code.',
      },
      shot: { name: 'ustawienia', alt: { pl: 'Formularz zgłoszeń PlayerStack z treścią i wersją zgody', en: 'PlayerStack lead form with the consent wording and version' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.page.addStyleTag({ content: '.sf-modal-overlay > div > div { zoom: .8; height: 112vh !important; max-height: none !important }' });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.cart.title') }).first(), { wide: true });
        const form = r.page.locator('fieldset').filter({ has: r.page.getByText(m('admin.products.form.embedSection.leadTitle'), { exact: true }) });
        await r.look(form);
        await r.shot(this.shot.name, [form], 10, 440);
      },
    },
  ],
};

/** An 8 second lesson of our own: washes of paint appearing on paper. */
async function lesson() {
  const dir = resolve(import.meta.dirname, '../artifacts/tutorial/lesson');
  mkdirSync(dir, { recursive: true });
  const washes = [['#f2b63d', 220, 190], ['#3b7dd8', 370, 170], ['#d9534f', 300, 250], ['#4caf7d', 460, 240], ['#9b59b6', 180, 270], ['#f2b63d', 430, 120], ['#3b7dd8', 140, 140], ['#d9534f', 520, 180]];
  for (const [i] of washes.entries()) {
    const circles = washes.slice(0, i + 1).map(([colour, x, y]) => `<circle cx="${x}" cy="${y}" r="70" fill="${colour}" fill-opacity=".55" filter="url(#soft)"/>`).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><filter id="soft"><feGaussianBlur stdDeviation="9"/></filter><rect width="640" height="360" fill="#fbf7ee"/>${circles}</svg>`;
    await sharp(Buffer.from(svg)).png().toFile(`${dir}/${i}.png`);
  }
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-framerate', '1', '-i', `${dir}/%d.png`, '-r', '25', '-pix_fmt', 'yuv420p', '-c:v', 'libvpx-vp9', '-b:v', '300k', `${dir}/lesson.webm`]);
  return readFileSync(`${dir}/lesson.webm`);
}

/** The seller's own page: the player, its email gate set to the fourth second, fed by what the shop publishes for this product. */
async function serve(data) {
  server?.close();
  server = createServer((request, response) => {
    if (request.url.startsWith('/vendor/')) {
      response.writeHead(200, { 'content-type': 'text/javascript' });
      response.end(readFileSync(resolve(vendor, request.url.slice('/vendor/'.length).split('?')[0])));
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html lang="${data.lang}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${data.shop}</title>
<style>body{margin:0;background:#f6f1e7;color:#2b2621;font:17px/1.5 Georgia,serif}header{background:#7a4f2b;color:#fff;padding:12px 20px;font-weight:bold}main{max-width:600px;margin:auto;padding:6px 16px 24px}h1{font-size:26px;margin:8px 0}p{margin:0 0 10px}player-stack{display:block;aspect-ratio:16/10;min-height:300px}player-stack a{color:#9cc8ff}</style>
<!-- In the head: preparePage rewrites localhost in the text of the body, scripts included. -->
<script type="module">
  const api = await (await fetch('${shop}/api/products/${data.slug}/playerstack?locale=${data.lang}')).json();
  const player = document.querySelector('player-stack');
  player.dataset.config = JSON.stringify({ emailGate: { ...api.emailGate, at: 4,
    challengeUrl: '${shop}/api/leads/challenge?product=${data.slug}',
    webhookUrl: '${shop}/api/leads/submit?product=${data.slug}&locale=${data.lang}' } });
  player.setAttribute('src', '${videoUrl}');
  document.body.append(Object.assign(document.createElement('script'), { src: '/vendor/playerstack.min.js' }));
</script></head>
<body><header>${data.shop}</header><main><h1>${data.page}</h1><p>${data.lead}</p><player-stack></player-stack></main></body></html>`);
  });
  await new Promise((done) => server.listen(port, done));
}
