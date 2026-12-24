/** Film and pictures of the post: a lesson on a plain blog, served on another port, opens only for the buyer. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';

const slug = 'repotting';
const buyer = 'kasia@example.com';
const visitor = 'jan@example.com';
const port = 3956;
// The login wall returns a visitor only to a public https address; this name points at the recording machine.
const blog = `https://blog.localtest.me:${port}`;
let server;
let page;
let snippet = '';

export default {
  data: {
    pl: { currency: 'PLN', price: 79, lang: 'pl', name: 'Kurs o roślinach w domu', site: 'Zielony parapet', title: 'Jak przesadzać rośliny', text: 'Wybierz doniczkę o dwa centymetry większą. Na dno wsyp keramzyt, potem świeżą ziemię. Po przesadzeniu podlej raz i postaw roślinę w półcieniu.' },
    en: { currency: 'USD', price: 19, lang: 'en', name: 'Houseplant course', site: 'Green windowsill', title: 'How to repot a plant', text: 'Pick a pot two centimetres wider. Put clay pebbles at the bottom, then fresh soil. Water once after repotting and keep the plant out of direct sun.' },
  },

  async seed(db, data) {
    const item = { id: 'lesson', type: 'markdown_text', title: data.title, config: { markdown: `[${data.title}](${blog}/lesson)` }, order: 0, is_active: true };
    const { data: product, error } = await db.from('products')
      .insert({ name: data.name, slug, price: data.price, currency: data.currency, description: data.title, is_active: true, vat_rate: 23, content_delivery_type: 'content', content_config: { content_items: [item] } })
      .select('id').single();
    if (error) throw error;
    const admin = await db.from('admin_users').select('user_id').single();
    if (admin.error) throw admin.error;
    const settings = await db.from('seller_embed_settings').upsert({ seller_id: admin.data.user_id, allowed_embed_origins: [blog] });
    if (settings.error) throw settings.error;
    for (const email of [buyer, visitor]) {
      const { data: created, error: userError } = await db.auth.admin.createUser({ email, email_confirm: true });
      if (userError) throw userError;
      if (email !== buyer) continue;
      const access = await db.from('user_product_access').insert({ user_id: created.user.id, product_id: product.id });
      if (access.error) throw access.error;
    }
    page = data;
    serve();
  },

  close: () => server?.close(),

  steps: [
    {
      say: {
        pl: 'Jak pokazać lekcję z bloga tylko kupującym? W menu przy produkcie wybierz Generuj kod login wall, skopiuj go i wklej w sekcji head swojej strony z lekcją.',
        en: 'How do you show a lesson on your blog only to buyers? In the product menu choose Generate login wall snippet, copy the code and paste it in the head of your lesson page.',
      },
      shot: { name: 'krok-1-kod', alt: { pl: 'Okno z kodem login wall do wklejenia na stronę', en: 'The window with the login wall code to paste on a page' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        // The film runs on localhost; a reader's snippet carries the address of their shop. Swapped before the first
        // paint of the window, so the local address is never in a frame; the blog of the film needs the original.
        await r.page.addInitScript(() => new MutationObserver(() => {
          const el = document.querySelector('pre code');
          const local = /http:\/\/localhost:\d+/g;
          if (!el || !el.textContent.match(local)) return;
          window.__snippet = el.textContent;
          el.textContent = el.textContent.replace(local, 'https://shop.example.com');
        }).observe(document, { subtree: true, childList: true, characterData: true }));
        await r.go(`/${locale}/dashboard/products`, edit);
        const row = edit.locator('xpath=ancestor::tr[1]');
        await r.click(row.getByRole('button', { name: m('admin.products.moreActions') }));
        // The film's screen is low: the panel caps the dialog's height there and the text would hang below its white background.
        // The instructions box is hidden too: in this version the panel prints a raw message key there.
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important } div.bg-sf-accent-soft:has(> ol) { display: none !important }' });
        await r.click(r.page.getByText(m('admin.products.generateLoginwallSnippet'), { exact: true }), { wide: true });
        const code = r.page.locator('pre code');
        await code.waitFor();
        snippet = await r.page.evaluate(() => window.__snippet);
        await r.look(code);
        const copy = r.page.getByRole('button', { name: m('loginwallSnippet.copyCode') }).first();
        await r.shot(this.shot.name, [r.page.getByText(m('loginwallSnippet.snippetLabel'), { exact: true }), copy, r.page.locator('pre')], 14, 440);
        await r.click(copy, { wide: true });
      },
    },
    {
      say: {
        pl: 'Kasia kupiła kurs. Otwiera lekcję, podaje swój e-mail i klika link z wiadomości. Wraca prosto na lekcję i czyta. Nie potrzebuje hasła.',
        en: 'Kate bought the course. She opens the lesson, types her email and clicks the link in the message. She comes straight back to the lesson and reads it, with no password.',
      },
      shot: { name: 'krok-2-lekcja', alt: { pl: 'Lekcja o przesadzaniu roślin na blogu po zalogowaniu', en: 'The repotting lesson on a blog after signing in' } },
      async run(r, { locale, data, m }) {
        await plainLogin(r.page, m);
        // The sample blog has a certificate made for this recording.
        const browser = await r.page.context().newCDPSession(r.page);
        await browser.send('Security.setIgnoreCertificateErrors', { ignore: true });
        const heading = r.page.getByRole('heading', { name: data.title });
        await signInByMail(r, locale, m, buyer, true);
        await r.page.waitForURL(`${blog}/lesson**`, { timeout: 120_000 });
        // The blog has no React, so r.arrive would wait for hydration for ever.
        await r.look(heading);
        await r.look(r.page.locator('p').first());
        await r.shot(this.shot.name, [r.page.locator('header'), r.page.locator('main')], 12, 390);
      },
    },
    {
      say: {
        pl: 'Jan nie kupił. Po zalogowaniu trafia na stronę produktu z ceną i może kupić kurs. Twoja strona zostaje pod tym samym adresem, na Twoim blogu.',
        en: 'John did not buy. After signing in he gets the product page with the price instead, and can buy the course there. Your page stays where it was, on your own blog.',
      },
      shot: { name: 'krok-3-produkt', alt: { pl: 'Strona produktu z ceną, na którą trafia osoba bez zakupu', en: 'The product page with the price, where a visitor without a purchase ends up' } },
      async run(r, { locale, data, m }) {
        await signInByMail(r, locale, m, visitor);
        await r.page.waitForURL(`**/p/${slug}**`, { timeout: 120_000 });
        const name = r.page.getByRole('heading', { name: data.name }).first();
        await r.arrive(name);
        const pay = r.page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) }).first();
        await pay.waitFor({ timeout: 120_000 });
        const price = r.page.getByText(m('checkout.total'), { exact: true }).last().locator('xpath=ancestor::div[contains(@class,"justify-between")][1]');
        await r.look(price);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [name, price], 16, 390);
      },
    },
  ],
};

/** A new visitor opens the lesson, signs in on the shop's page and follows the link from the mail. */
async function signInByMail(r, locale, m, email, show = false) {
  // The stack of the film has its own mailbox; the helper reads the address when it is imported.
  process.env.MAILPIT_URL = 'http://127.0.0.1:45624';
  const { waitForEmail, extractMagicLink, openMagicLink } = await import('../../admin-panel/tests/helpers/mailpit.ts');
  await r.page.context().clearCookies({ name: /^sb-/ });
  await r.page.goto(`${blog}/lesson`);
  const field = r.page.locator('#email');
  await r.arrive(field);
  await r.type(field, email);
  const terms = r.page.locator('#terms-checkbox');
  await r.click(terms.locator('xpath=..'));
  const send = r.page.getByRole('button', { name: m('auth.sendMagicLink') });
  await r.click(send, { act: async () => { await send.click(); await r.page.waitForTimeout(1500); }, wide: true });
  const mail = await waitForEmail(email, { timeout: 60_000 });
  const link = extractMagicLink(mail.HTML);
  if (!show) return openMagicLink(r.page, link);
  const pl = locale === 'pl';
  await r.page.goto('about:blank');
  await r.page.setContent(`<meta charset="utf-8"><div style="font:16px system-ui;padding:12px 16px;background:#fff;color:#111">${pl ? 'Do' : 'To'}: ${email}<br><b>${pl ? 'Temat' : 'Subject'}: ${mail.Subject}</b></div>${mail.HTML}`);
  // The footer of a local stack carries its own address.
  await r.page.evaluate(() => [...document.querySelectorAll('p')].find((p) => p.textContent.includes('©'))?.closest('tr').remove());
  const button = r.page.locator('a[href*="token_hash="]').first();
  await r.look(button);
  await r.click(button, { act: () => openMagicLink(r.page, link), wide: true });
}

/** The test stack adds a password field to the sign-in page; a real shop shows only the email and the link. */
async function plainLogin(screen, m) {
  await screen.addInitScript(({ label, hint, oldHint, placeholder }) => {
    new MutationObserver(() => {
      const password = document.querySelector('input#password');
      if (!password) return;
      const form = password.closest('form');
      const submit = form.querySelector('button[type=submit]');
      const link = [...form.querySelectorAll('button[type=button]')].at(-1);
      const set = (el, key, value) => el && el[key] !== value && (el[key] = value);
      for (const el of [password.parentElement, submit]) if (el.style.display !== 'none') el.style.display = 'none';
      set(link, 'textContent', label);
      set(link, 'className', submit.className);
      set(form.querySelector('#email'), 'placeholder', placeholder);
      for (const el of document.querySelectorAll('main p, main div')) if (!el.children.length && el.textContent === oldHint) el.textContent = hint;
    }).observe(document, { subtree: true, childList: true });
  }, { label: m('auth.sendMagicLink'), hint: m('auth.magicLinkLoginHint'), oldHint: m('auth.buyerPasswordLoginHint'), placeholder: m('auth.emailPlaceholder') });
}

/** A made-up blog: one lesson with the snippet from the panel in its head. */
function serve() {
  if (server) return;
  const dir = mkdtempSync(`${tmpdir()}/sellf-blog-`);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`, '-days', '1', '-subj', '/CN=blog.localtest.me'], { stdio: 'ignore' });
  server = createServer({ key: readFileSync(`${dir}/key.pem`), cert: readFileSync(`${dir}/cert.pem`) }, (request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html lang="${page.lang}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${page.title}</title>
${snippet}
<style>body{margin:0;background:#f4f7f1;color:#1f2a1f;font:19px/1.55 Georgia,serif}header{background:#2f5d3a;color:#fff;padding:14px 20px;font-weight:bold}main{max-width:560px;margin:auto;padding:12px 18px 40px}h1{font-size:28px;margin:12px 0}</style></head>
<body><header>${page.site}</header><main><h1>${page.title}</h1><p>${page.text}</p></main></body></html>`);
  }).listen(port);
}
