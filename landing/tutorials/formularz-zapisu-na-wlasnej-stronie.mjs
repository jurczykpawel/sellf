/** Film and pictures of the post: a checkout and a free signup pasted into a plain blog page served on another port. */
import { createServer } from 'node:http';

const slug = 'plants';
const free = 'watering';
const port = 3956;
const blog = `http://localhost:${port}`;
let server;
let page;

export default {
  data: {
    pl: { currency: 'PLN', price: 39, lang: 'pl', name: 'E-book o roślinach', freeName: 'Kalendarz podlewania', site: 'Zielony parapet', title: 'Dlaczego liście żółkną?', text: 'Najczęściej winna jest woda. Sprawdź palcem ziemię, zanim znowu podlejesz.', more: 'Wszystkie porady zebrałam w e-booku.', freeMore: 'Pobierz darmowy kalendarz podlewania.' },
    en: { currency: 'USD', price: 12, lang: 'en', name: 'Plant care e-book', freeName: 'Watering calendar', site: 'Green windowsill', title: 'Why do the leaves turn yellow?', text: 'Water is usually to blame. Feel the soil with a finger before you water again.', more: 'All my tips are in the e-book.', freeMore: 'Get the free watering calendar.' },
  },

  async seed(db, data) {
    const item = { id: 'file', type: 'markdown_text', title: data.name, config: { markdown: data.text }, order: 0, is_active: true };
    const common = { currency: data.currency, description: data.text, is_active: true, vat_rate: 23, content_delivery_type: 'content', content_config: { content_items: [item] } };
    const { error } = await db.from('products').insert([
      { ...common, name: data.name, slug, price: data.price, embed_enabled: false },
      { ...common, name: data.freeName, slug: free, price: 0, embed_enabled: true },
    ]);
    if (error) throw error;
    const admin = await db.from('admin_users').select('user_id').single();
    if (admin.error) throw admin.error;
    const settings = await db.from('seller_embed_settings').upsert({ seller_id: admin.data.user_id, allowed_embed_origins: [blog] });
    if (settings.error) throw settings.error;
    page = data;
    serve();
  },

  close: () => server?.close(),

  steps: [
    {
      say: {
        pl: 'Masz własną stronę i chcesz na niej sprzedawać e-booka. Jak dodać do niej płatność? Otwórz produkt w Sellfie, włącz osadzanie na innej stronie i zapisz.',
        en: 'You have your own website and want to sell an e-book on it. How do you add checkout? Edit the product in Sellf, turn on embedding and save.',
      },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.sales.title') }).first(), { wide: true });
        await r.click(r.page.getByText(m('admin.products.form.embedSection.toggleLabel')), { wide: true });
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        const act = async () => {
          await save.click();
          await save.waitFor({ state: 'detached' });
        };
        await r.click(save, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'W menu przy produkcie wybierz Generuj kod osadzania koszyka. Potem skopiuj te dwie linijki. Adres swojej strony dopisujesz raz, w ustawieniach hostingu sklepu.',
        en: 'In the product menu, choose Generate embed checkout snippet. Then copy these two lines. Add your page address once, in your store’s hosting settings.',
      },
      shot: { name: 'krok-1-kod', alt: { pl: 'Okno z gotowym kodem do wklejenia na swoją stronę', en: 'The window with the snippet to paste on your own page' } },
      async run(r, { data, m }) {
        const row = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) }).locator('xpath=ancestor::tr[1]');
        await r.click(row.getByRole('button', { name: m('admin.products.moreActions') }));
        const code = r.page.locator('pre code');
        // The film's screen is low: the panel caps the dialog's height there and the snippet would hang below its white background.
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        await r.click(r.page.getByText(m('admin.products.generateEmbedSnippet'), { exact: true }), { wide: true });
        // The film runs on localhost; a reader's snippet carries the address of their shop.
        await code.evaluate((el) => (el.textContent = el.textContent.replace(/http:\/\/localhost:\d+/, 'https://shop.example.com')));
        await r.look(code);
        const copy = r.page.getByRole('button', { name: m('embedSnippet.copyCode') }).first();
        await r.shot(this.shot.name, [r.page.getByText(m('embedSnippet.snippetLabel'), { exact: true }), copy, r.page.locator('pre').filter({ has: r.page.locator('code') })], 14, 440);
        await r.click(copy, { wide: true });
      },
    },
    {
      say: {
        pl: 'Wklej je na swojej stronie, tam, gdzie ma być kasa. Klientka podaje e-mail i płaci kartą prosto pod Twoim artykułem.',
        en: 'Paste them on your page where the checkout should be. The buyer types their email and pays by card right under your article.',
      },
      shot: { name: 'krok-2-kasa', alt: { pl: 'Kasa Sellfa osadzona pod artykułem na blogu', en: 'Sellf checkout embedded under a blog article' } },
      async run(r, { data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        // A hung field has to end the run with a picture, not hold the browser queue.
        r.page.setDefaultTimeout(120_000);
        const frame = r.page.frameLocator('iframe[name="embedded-checkout"]');
        const email = frame.locator('input[name="email"]');
        await r.page.goto(`${blog}/article`);
        await email.waitFor({ timeout: 120_000 });
        // The last parts of Stripe's form arrive after the email field.
        await r.page.waitForTimeout(3000);
        // Stripe offers a visitor from Poland złoty first; the English reader should see the dollar price.
        if (data.currency === 'USD') {
          await frame.getByText(`$${data.price}.00`).first().click();
          await r.page.waitForTimeout(3000);
        }
        await mask(r.page, data.site);
        // The blog has no React, so r.go and r.arrive would wait for hydration for ever.
        await r.look(r.page.locator('h1'));
        const embed = r.page.locator('[data-sellf-embed]');
        await r.look(embed.locator('iframe'));
        await r.shot(this.shot.name, [r.page.locator('h1'), embed], 12, 390);
        const { declineLinkSignup } = await import('../../admin-panel/tests/helpers/stripe-link.ts');
        await r.type(email, 'anna@example.com');
        const card = frame.getByTestId('card-accordion-item');
        const number = frame.locator('input[name="cardNumber"]');
        if (await card.isVisible()) await r.click(card);
        await r.type(number, '4242424242424242');
        await frame.locator('input[name="cardExpiry"]').fill('1234');
        await frame.locator('input[name="cardCvc"]').fill('123');
        await declineLinkSignup(frame);
        const name = frame.locator('input[name="billingName"]');
        if (await name.isVisible()) await name.fill('Anna Nowak');
        const pay = frame.getByTestId('hosted-payment-submit-button');
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        const act = async () => {
          // Stripe's form grows after it scrolls into view, which would move the button from under the click.
          await pay.evaluate((el) => el.scrollIntoView({ block: 'center' }));
          await r.page.waitForTimeout(2000);
          await pay.click();
          await sent.waitFor({ timeout: 120_000 });
        };
        await r.click(pay, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Po płatności dostaje na e-mail link, którym wraca po swojego e-booka.',
        en: 'After paying they get a link by email to come back for the e-book.',
      },
      async run(r, { m }) {
        await r.look(r.page.getByText(m('paymentStatus.magicLinkSent')).locator('..'));
      },
    },
    {
      say: {
        pl: 'Przy darmowym materiale zamiast kasy jest pole na e-mail. Po kliknięciu czytelnik widzi: Sprawdź pocztę. I zostaje na Twojej stronie.',
        en: 'For free material there is an email field instead of checkout. After the click the reader sees Check your email, and stays on your page.',
      },
      shot: { name: 'krok-3-zapis', alt: { pl: 'Darmowy materiał na blogu: pole na e-mail i komunikat o sprawdzeniu poczty', en: 'Free material on a blog: email field and a message to check your inbox' } },
      async run(r, { data }) {
        await r.page.goto(`${blog}/free`);
        const field = r.page.locator('[data-sellf-embed] input[type=email]');
        await r.look(field);
        await r.type(field, 'anna@example.com');
        // The captcha solves itself a moment after the form appears.
        await r.page.waitForTimeout(4000);
        const send = r.page.locator('[data-sellf-embed] button[type=submit]');
        const done = r.page.getByText(data.lang === 'pl' ? 'Sprawdź pocztę.' : 'Check your email.');
        const act = async () => {
          await send.click();
          await done.waitFor({ timeout: 60_000 });
        };
        await r.click(send, { act, wide: true });
        await r.look(done);
        await r.shot(this.shot.name, [r.page.locator('h1'), r.page.locator('[data-sellf-embed]')], 12, 390);
      },
    },
  ],
};

/** Stripe names the account behind the test keys and flags test mode; the film shows the made-up shop instead. */
async function mask(page, site) {
  for (const frame of page.frames().filter((f) => f.url().includes('stripe')))
    await frame.evaluate((site) => {
      const clean = () => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node; (node = walker.nextNode()); ) {
          if (/ sandbox/i.test(node.data)) node.data = node.data.replace(/( (?:w|at) ).+? sandbox/i, `$1${site}`);
          if (!/^(test mode|sandbox|tryb testowy)$/i.test(node.data.trim())) continue;
          // The whole badge: every wrapper that holds nothing but this label.
          let badge = node.parentElement;
          while (badge.parentElement !== document.body && badge.parentElement.textContent.trim() === node.data.trim()) badge = badge.parentElement;
          badge.style.visibility = 'hidden';
        }
      };
      clean();
      new MutationObserver(clean).observe(document.body, { subtree: true, childList: true, characterData: true });
    }, site).catch(() => {});
}

/** A made-up blog: two static pages with the snippet in each, on an origin of its own. */
function serve() {
  if (server) return;
  server = createServer((request, response) => {
    const isFree = request.url.startsWith('/free');
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html lang="${page.lang}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${page.site}</title>
<style>body{margin:0;background:#f4f7f1;color:#1f2a1f;font:17px/1.5 Georgia,serif}header{background:#2f5d3a;color:#fff;padding:14px 20px;font-weight:bold}main{max-width:560px;margin:auto;padding:12px 16px 40px}h1{font-size:28px;margin:12px 0}[data-sellf-embed]{background:#fff;border-radius:12px;overflow:hidden}</style></head>
<body><header>${page.site}</header><main><h1>${isFree ? page.freeName : page.title}</h1><p>${isFree ? page.freeMore : `${page.text} ${page.more}`}</p>
<div data-sellf-embed data-product-slug="${isFree ? free : slug}"></div><script src="http://localhost:3955/embed/v1/checkout.js"></script></main></body></html>`);
  }).listen(port);
}
