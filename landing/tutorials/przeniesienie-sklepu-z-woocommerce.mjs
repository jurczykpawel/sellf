/** Film and pictures of the post: orders imported from WooCommerce in the panel, then the customer signs in and opens the course. */
import { createHash, randomBytes } from 'node:crypto';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';
import { baseUrl } from '../scripts/tutorial/env.mjs';
import { nameShop } from './alternatywa-dla-kajabi.mjs';

export default {
  // Vertical cut: the old order number, the type and the date.
  columns: { payments: [1, 3], orders: [1, 4, 7] },
  data: {
    pl: {
      shop: 'Pracownia Doroty', slug: 'akwarela-od-podstaw', name: 'Akwarela od podstaw', price: 149, currency: 'PLN', gateway: 'przelewy24',
      lesson: 'Lekcja 1: mokre na mokrym', text: 'Zwilż kartkę czystą wodą i dotknij ją pędzlem z farbą. Patrz, jak kolor sam się rozchodzi.',
      buyers: [['monika@example.com', 'Monika Zielińska'], ['agnieszka@example.com', 'Agnieszka Wiśniewska'], ['karolina@example.com', 'Karolina Mazur']],
    },
    en: {
      shop: 'Helen’s Studio', slug: 'watercolor-basics', name: 'Watercolor Basics', price: 39, currency: 'USD', gateway: 'paypal',
      lesson: 'Lesson 1: wet on wet', text: 'Wet the paper with clean water and touch it with a loaded brush. Watch the color spread on its own.',
      buyers: [['grace@example.com', 'Grace Miller'], ['chloe@example.com', 'Chloe Brown'], ['emily@example.com', 'Emily Davis']],
    },
  },

  async seed(db, data) {
    const { shop, slug, name, price, currency, lesson, text, gateway, buyers } = data;
    const locale = currency === 'PLN' ? 'pl' : 'en';
    await nameShop(db, shop);
    const content_config = { content_items: [{ id: 'lesson', type: 'markdown_text', title: lesson, config: { markdown: text }, order: 0, is_active: true }] };
    await db.from('products').insert({ name, slug, price, currency, description: shop, is_active: true, content_delivery_type: 'content', content_config }).throwOnError();
    // The orders come in through the real import API, with a key like the one an agent gets.
    const { data: admin } = await db.from('admin_users').select('id').limit(1).single().throwOnError();
    const key = `sf_live_${randomBytes(32).toString('hex')}`;
    await db.from('api_keys').insert({ name: 'Import', key_prefix: key.slice(0, 16), key_hash: createHash('sha256').update(key).digest('hex'), admin_user_id: admin.id }).throwOnError();
    const post = async (path, body) => {
      const response = await fetch(`${baseUrl}/api/v1${path}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = await response.json();
      if (!response.ok || json.data.counts?.invalid || json.data.counts?.conflict) throw new Error(`import ${path} failed: ${JSON.stringify(json)}`);
      return json.data;
    };
    const { id } = await post('/imports', { source_system: 'woocommerce' });
    await post(`/imports/${id}/items`, { items: buyers.map(([email, buyer], i) => ({ kind: 'customer', ref: `c-${i + 1}`, email, name: buyer, locale })) });
    const dates = ['2026-03-12T10:15:00Z', '2026-05-20T17:40:00Z', '2026-08-03T08:05:00Z'];
    const amount = price * 100;
    await post(`/imports/${id}/items`, {
      items: buyers.map(([email], i) => ({
        kind: 'order', ref: ['4512', '4698', '5031'][i], email, placed_at: dates[i], currency, total: amount, status: 'paid', gateway,
        lines: [{ product: slug, quantity: 1, unit_price: amount }], access: [{ product: slug }],
      })),
    });
    await post(`/imports/${id}/complete`, {});
  },

  steps: [
    {
      say: {
        pl: 'Czy po przeprowadzce z WooCommerce klientki nadal mają swoje kursy? Dorota zagląda do Sellfa. W Płatnościach widzi przeniesione zamówienia z dawnymi numerami.',
        en: 'Will customers keep their courses after you leave WooCommerce? Helen looks in Sellf. Under Payments she sees the imported orders with their old numbers.',
      },
      async run(r, { locale }) {
        await hideEmptyFrame(r.page);
        const origin = r.page.getByTestId('import-origin');
        await r.go(`/${locale}/dashboard/payments`, origin);
        await r.look(origin.filter({ hasText: '#4512' }).locator('xpath=ancestor::tr[1]'));
      },
    },
    {
      say: {
        pl: 'Otwiera Zamówienia. W kolumnie Typ jest Import, nazwa starego sklepu i dawny numer. Daty też zostały: marzec, maj i sierpień.',
        en: 'She opens Orders. The Type column says Import, the old shop and the old number. The dates stayed too: March, May and August.',
      },
      shot: { name: 'zamowienia', alt: { pl: 'Zamówienia z WooCommerce w Sellfie z dawnymi numerami i datami', en: 'WooCommerce orders in Sellf with their old numbers and dates' } },
      async run(r, { m }) {
        await r.click(r.page.getByRole('tab', { name: m('admin.payments.orders.title'), exact: true }));
        const table = r.page.locator('table').filter({ has: r.page.getByRole('columnheader', { name: m('admin.payments.orders.columns.type'), exact: true }) });
        await table.getByText('#4512').waitFor({ timeout: 60_000 });
        await r.look(table.getByText('#4512'));
        await r.look(table);
        // Customer, product and status would make the picture too wide to read on a phone.
        const narrow = await r.page.addStyleTag({ content: [2, 3, 5].map((n) => `th:nth-child(${n}), td:nth-child(${n})`).join(', ') + ' { display: none !important }' });
        await r.shot(this.shot.name, [table], 4, 800);
        await narrow.evaluate((el) => el.remove());
      },
    },
    {
      say: {
        pl: 'Klientka Monika nie dostaje nowego hasła. Na stronie logowania wpisuje ten sam e-mail co dawniej i klika Wyślij magiczny link.',
        en: 'Her customer Grace gets no new password. On the sign-in page she types the same email as before and clicks Send Magic Link.',
      },
      async run(r, { locale, data, m }) {
        await (await mailbox()).deleteAllMessages();
        await r.page.context().clearCookies({ name: /^sb-/ });
        const field = r.page.locator('#email');
        await r.page.goto(`/${locale}/login`, { timeout: 180_000 });
        await field.waitFor({ timeout: 120_000 });
        await waitForHydration(field);
        await shopSignInForm(r.page, m);
        await r.arrive(field);
        await r.type(field, data.buyers[0][0]);
        const terms = r.page.locator('#terms-checkbox');
        if (await terms.count()) await r.click(terms.locator('xpath=..'));
        const send = r.page.getByRole('button', { name: m('auth.sendMagicLink'), exact: true });
        const sent = r.page.getByText(m('productView.checkEmailForMagicLink'));
        await r.click(send, { act: async () => { await send.click(); await sent.first().waitFor({ timeout: 120_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'W skrzynce czeka wiadomość ze sklepu. Monika klika przycisk w środku i już jest zalogowana.',
        en: 'A message from the shop is waiting. Grace clicks the button inside and she is signed in.',
      },
      async run(r, { locale, data, m }) {
        const email = data.buyers[0][0];
        const mail = await (await mailbox()).waitForEmail(email, { timeout: 60_000 });
        await r.page.goto('about:blank');
        const to = locale === 'pl' ? 'Do' : 'To';
        const subject = locale === 'pl' ? 'Temat' : 'Subject';
        await r.page.setContent(`<meta charset="utf-8"><div style="font:16px system-ui;padding:12px 16px;background:#fff;color:#111">${data.shop}<br>${to}: ${email}<br><b>${subject}: ${mail.Subject}</b></div>${mail.HTML}`);
        // The logo does not load from a local stack, and its footer carries the local address.
        await r.page.evaluate(() => document.querySelectorAll('img').forEach((img) => img.remove()));
        await r.page.evaluate(() => [...document.querySelectorAll('p')].find((p) => p.textContent.includes('©'))?.closest('tr').remove());
        const button = r.page.locator('a[href*="token"]').first();
        await r.look(r.page.locator('body > div').first());
        const act = async () => {
          await button.click();
          await r.page.waitForURL((url) => url.protocol.startsWith('http'), { timeout: 180_000 });
          const confirm = r.page.getByRole('button', { name: m('auth.emailLinkConfirm.button') });
          // A second click is asked for when the link opens without the first browser's cookie.
          if (await confirm.waitFor({ timeout: 8000 }).then(() => true, () => false)) await confirm.click();
          await r.page.waitForURL((url) => !url.pathname.includes('/auth/'), { timeout: 180_000 });
        };
        await r.click(button, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Na stronie Moje produkty ma kurs kupiony jeszcze w starym sklepie. Otwiera pierwszą lekcję i może malować dalej.',
        en: 'Under My Products she finds the course she bought in the old shop. She opens the first lesson and carries on painting.',
      },
      shot: { name: 'moje-produkty', alt: { pl: 'Kurs akwareli klientki na stronie Moje produkty', en: 'The customer’s watercolor course on the My Products page' } },
      async run(r, { locale, data }) {
        const title = r.page.getByRole('heading', { name: data.name, exact: true }).first();
        await r.go(`/${locale}/my-products`, title);
        const card = title.locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]');
        await r.look(card);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [card], 12, 440);
        const lesson = r.page.getByText(data.text).first();
        await r.go(`/${locale}/p/${data.slug}`, lesson);
        await r.look(lesson);
      },
    },
  ],
};

/** The film runs with password sign-in switched on; show the form a shop shows: e-mail and the magic link. */
async function shopSignInForm(page, m) {
  await page.addStyleTag({ content: 'div:has(> #password), form button[type="submit"] { display: none !important }' });
  await page.evaluate(([hint, ownHint, link, ownLink]) => {
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node; (node = texts.nextNode()); ) {
      if (node.nodeValue === hint) node.nodeValue = ownHint;
      if (node.nodeValue === link) {
        node.nodeValue = ownLink;
        node.parentElement.className = node.parentElement.closest('form').querySelector('button[type="submit"]').className;
      }
    }
  }, [m('auth.buyerPasswordLoginHint'), m('auth.magicLinkLoginHint'), m('auth.emailSignInLink'), m('auth.sendMagicLink')]);
}

/** The stack of the film has its own mailbox; the helper reads the address when it is imported. */
async function mailbox() {
  process.env.MAILPIT_URL = 'http://127.0.0.1:45624';
  return import('../../admin-panel/tests/helpers/mailpit.ts');
}

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}
