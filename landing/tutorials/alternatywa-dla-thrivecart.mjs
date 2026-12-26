import { createServer } from 'node:http';

const slug = 'watercolor';
const port = 3956;
const blog = `http://localhost:${port}`;
let server;
let snippet;
let course;

export default {
  data: {
    pl: { currency: 'USD', lang: 'pl', name: 'Kurs akwareli', shop: 'Pracownia Kasi', label: 'Kupuję kurs', text: 'Namaluj ze mną jezioro o świcie. Zacznij od mokrego papieru.' },
    en: { currency: 'USD', lang: 'en', name: 'Watercolor course', shop: 'Kate’s Studio', label: 'Buy the course', text: 'Paint a lake at dawn with me. Start with wet paper.' },
  },

  async seed(db, data) {
    await nameShop(db, data);
    const item = { id: 'lake', type: 'markdown_text', title: data.name, config: { markdown: data.text }, order: 0, is_active: true };
    const { error } = await db.from('products').insert({
      name: data.name, slug, price: 49, currency: data.currency, description: data.shop, is_active: true,
      embed_enabled: true, content_delivery_type: 'content', content_config: { content_items: [item] },
    });
    if (error) throw error;
    const admin = await db.from('admin_users').select('user_id').single();
    if (admin.error) throw admin.error;
    const settings = await db.from('seller_embed_settings').upsert({ seller_id: admin.data.user_id, allowed_embed_origins: [blog] });
    if (settings.error) throw settings.error;
    course = data;
    if (server) return;
    server = createServer((request, response) => {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(`<!doctype html><html lang="${course.lang}"><head><title>${course.shop}</title>
<style>body{margin:0;background:#f8f6ef;color:#1c4051;text-align:center;font:22px/1.5 Georgia}header{padding:24px;background:#224755;color:white}main{max-width:620px;margin:6vh auto}section{height:140px;background:radial-gradient(circle at 65% 48%,#fff5cd 0 6%,transparent 7%),linear-gradient(#8db6cd,#ffdbb3 58%,#689697 60%,#bbd7da)}</style></head>
<body><header>${course.shop}</header><main><section></section><h1>${course.name}</h1><p>${course.text}</p>${snippet}</main></body></html>`);
    }).listen(port);
  },

  close() {
    server?.close();
    server = undefined;
  },

  steps: [
    {
      say: {
        pl: 'Jak dodać kasę do strony, którą już mam? Kasia sprzedaje kurs akwareli za czterdzieści dziewięć dolarów. W menu kursu wybiera generowanie kodu osadzania koszyka.',
        en: 'How do I add checkout to the website I already have? Kate sells a watercolor course for forty-nine dollars. She opens the product menu to generate the checkout snippet.',
      },
      async run(r, { data, locale, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        const row = edit.locator('xpath=ancestor::tr[1]');
        await r.look(row.getByText(/49[.,]00/).first());
        await r.click(row.getByRole('button', { name: m('admin.products.moreActions') }));
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height:none!important;zoom:.78 }' });
        const open = r.page.getByText(m('admin.products.generateEmbedSnippet'), { exact: true });
        const act = async () => {
          await open.click();
          // The panel runs on localhost here; a seller sees the shop's own address, also after each option changes the code.
          await r.page.locator('pre code').evaluate((el) => {
            const fix = () => {
              if (el.firstChild?.data.includes(location.origin)) el.firstChild.data = el.textContent.replace(location.origin, 'https://shop.example.com');
            };
            fix();
            new MutationObserver(fix).observe(el, { childList: true, characterData: true, subtree: true });
          });
        };
        await r.click(open, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Zaznacza tryb modal, wpisuje Kupuję kurs i włącza cenę na przycisku. Kopiuje kod i wkleja go pod zdjęciem akwareli.',
        en: 'She selects modal mode, types Buy the course and turns on the price. She copies the code and pastes it below her painting.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Tryb modal z tekstem Kupuję kurs i włączoną ceną', en: 'Modal mode with Buy the course entered and the price option checked' } },
      async run(r, { data, m }) {
        const modal = r.page.getByRole('checkbox', { name: m('embedSnippet.optionModalLabel') });
        const price = r.page.getByRole('checkbox', { name: m('embedSnippet.optionShowPrice') });
        await r.click(modal);
        await r.type(r.page.getByPlaceholder(m('embedSnippet.optionLabelPlaceholder'), { exact: true }), data.label);
        await r.click(price);
        const code = r.page.locator('pre code');
        snippet = (await code.textContent()).replace('https://shop.example.com', new URL(r.page.url()).origin);
        if (!snippet.includes('data-show-price="true"') || !snippet.includes(data.label)) throw new Error('Missing button options');
        await r.shot(this.shot.name, [modal.locator('..'), price.locator('..')], 6, 440);
        await r.click(r.page.getByRole('button', { name: m('embedSnippet.copyCode') }).first(), { wide: true });
      },
    },
    {
      say: {
        pl: 'Tak wygląda strona Kasi. Ania klika przycisk i nad stroną otwiera się okienko. Tutaj podaje adres mailowy i płaci kartą próbną.',
        en: 'Here’s Kate’s page. Anna clicks the button and a window opens over the page. She enters her email address and pays with a test card.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Kasa w okienku z ceną kursu akwareli i polem na e-mail', en: 'Checkout window showing the course price and email field' } },
      async run(r, { data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await mask(r.page, data.shop);
        r.page.setDefaultTimeout(120_000);
        await r.page.goto(blog);
        const trigger = r.page.locator('[data-sellf-embed] button').filter({ hasText: /49/ });
        await trigger.waitFor();
        await r.look(r.page.locator('h1'));
        await r.click(trigger, { wide: true });
        const frame = r.page.frameLocator('iframe[name="embedded-checkout"]');
        const email = frame.locator('input[name="email"]');
        await email.waitFor();
        const dollars = frame.getByText(/^(\$49\.00|49,00\sUSD)$/).first();
        await dollars.waitFor();
        await dollars.click();
        await r.look(email);
        await r.shot(this.shot.name, [r.page.locator('dialog.sellf-modal')], 8, 420);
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
        pl: 'Po zapłacie Ania widzi, że link do logowania czeka już na nią w skrzynce.',
        en: 'After payment Anna sees a message telling her to check her inbox for the sign-in link.',
      },
      async run(r, { m }) {
        await r.look(r.page.getByText(m('paymentStatus.magicLinkSent')));
      },
    },
  ],
};

async function nameShop(db, { shop, currency }) {
  const named = await db.from('shop_config').update({ shop_name: shop, default_currency: currency }).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
    if (added.error) throw added.error;
  }
}

async function mask(page, shop) {
  await page.addInitScript((site) => {
    if (!location.hostname.includes('stripe')) return;
    document.addEventListener('DOMContentLoaded', () => {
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
    });
  }, shop);
}
