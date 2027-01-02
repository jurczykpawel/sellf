/** Film and pictures of the post: access ends, the win-back template makes a coupon in the shop, the buyer pays with the link from the mail. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { nameShop } from './alternatywa-dla-kajabi.mjs';

const require = createRequire(import.meta.url);
const password = 'example-password-2';
let coupon;

export default {
  data: {
    pl: { slug: 'cwiczenia-na-plecy', name: '30 dni ćwiczeń na plecy', price: 80, currency: 'PLN', shop: 'Sklep Magdy', template: '-PL', email: 'robert@example.com', buyer: 'Robert Kowalski', paid: '64', host: 'twojsklep.pl', post: '', lesson: 'Dni po kolei', days: ['Dzień 1: koci grzbiet, 10 powtórzeń', 'Dzień 2: mostek biodrowy, 12 powtórzeń', 'Dzień 3: ptak-pies, 8 powtórzeń na stronę'] },
    en: { slug: 'back-exercises', name: '30 days of back exercises', price: 25, currency: 'USD', shop: 'Megan’s Shop', template: '', email: 'robert@example.com', buyer: 'Robert Smith', paid: '20', host: 'yourshop.com', post: 'en/', lesson: 'Day by day', days: ['Day 1: cat-cow, 10 reps', 'Day 2: glute bridge, 12 reps', 'Day 3: bird dog, 8 reps a side'] },
  },

  async seed(db, { slug, name, price, currency, shop, email, lesson, days }) {
    await nameShop(db, shop);
    const content_config = { content_items: [{ id: 'days', type: 'markdown_text', title: lesson, config: { markdown: days.map((day) => `- ${day}`).join('\n') }, order: 0, is_active: true }] };
    const product = await db.from('products')
      .insert({ name, slug, price, currency, description: `${shop}. ${name}.`, is_active: true, content_delivery_type: 'content', content_config, auto_grant_duration_days: 30 })
      .select('id').single();
    if (product.error) throw product.error;
    const account = await db.auth.admin.createUser({ email, password, email_confirm: true });
    if (account.error) throw account.error;
    // The month ended a moment ago.
    const day = 86_400_000;
    await db.from('user_product_access').insert({ user_id: account.data.user.id, product_id: product.data.id, access_granted_at: new Date(Date.now() - 31 * day).toISOString(), access_expires_at: new Date(Date.now() - day).toISOString() }).throwOnError();
    coupon = undefined;
  },

  steps: [
    {
      say: {
        pl: 'Magda sprzedaje trzydzieści dni ćwiczeń na plecy. Miesiąc Roberta właśnie się skończył i na stronie widzi Dostęp wygasł.',
        en: 'Megan sells thirty days of back exercises. Robert’s month has just ended, and his page says Access Expired.',
      },
      shot: { name: 'wygasl', alt: { pl: 'Ekran Dostęp wygasł z przyciskiem Kup ponownie', en: 'The Access Expired screen with a Purchase Again button' } },
      async run(r, { locale, data, m }) {
        await hideEmptyFrame(r.page);
        await asBuyer(r, data);
        const expired = r.page.getByRole('heading', { name: m('productView.accessExpired') });
        await r.go(`/${locale}/p/${data.slug}`, expired);
        await r.look(expired);
        await r.shot(this.shot.name, [expired.locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]')], 8, 390);
      },
    },
    {
      say: {
        pl: 'Mijają dwa dni. W panelu Magdy, wśród kuponów, jest nowy kod: dwadzieścia procent, tylko na adres Roberta. Utworzył go szablon.',
        en: 'Two days pass. Among Megan’s coupons there is a new code: twenty percent off, for Robert’s address only. The template made it.',
      },
      shot: { name: 'kupon', alt: { pl: 'Kupon BACK przypisany do adresu klienta', en: 'A BACK coupon tied to the customer’s email' } },
      async run(r, { locale, data, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        coupon = await winBack(r, data);
        const edit = r.page.getByRole('button', { name: m('admin.coupons.editNamed').replace('{code}', coupon.code), exact: true });
        await r.go(`/${locale}/dashboard/coupons`, edit);
        await r.look(edit.locator('xpath=ancestor::tr[1]'));
        await r.click(edit, { wide: true });
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        const code = r.page.locator('#coupon-code');
        const address = r.page.getByRole('dialog').getByText(data.email);
        await r.look(address);
        await r.shot(this.shot.name, [code.locator('xpath=../..'), address.locator('xpath=../..')], 16, 440);
      },
    },
    {
      say: {
        pl: 'Robert dostaje maila z kodem na dwadzieścia procent i linkiem prosto do kasy.',
        en: 'Robert gets an email with the code and a link straight to checkout.',
      },
      shot: { name: 'mail', alt: { pl: 'Drugi mail z kodem i linkiem do kursu', en: 'The second email with the code and a link to the course' } },
      async run(r, { data }) {
        const { subject, body } = mailOfThePost(data);
        await r.page.goto('about:blank');
        await r.page.setContent(`<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#e5e7eb;font-family:system-ui;color:#111827">
          <main style="box-sizing:border-box;width:min(520px,100vw);padding:16px;background:#fff;border-radius:14px">
            <div style="font-size:12px;color:#6b7280">${data.email}</div>
            <div style="font:600 16px system-ui;margin:4px 0 10px">${subject}</div>
            <div style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px;line-height:1.45">${body}</div>
          </main></body>`);
        await r.look(r.page.locator('main'));
        await r.shot(this.shot.name, [r.page.locator('main')], 4, 390);
      },
    },
    {
      say: {
        pl: 'Otwiera link i zamiast osiemdziesięciu złotych widzi sześćdziesiąt cztery.',
        en: 'He opens the link and sees twenty dollars instead of twenty-five.',
      },
      shot: { name: 'kasa', alt: { pl: 'Kasa z ceną 64 zł po rabacie 20%', en: 'Checkout at $20 after a 20% discount' } },
      async run(r, { locale, data, m }) {
        await asBuyer(r, data);
        const message = r.page.getByText(m('checkout.discountApplied').replace('{discount}', '20%'), { exact: true }).first();
        await r.go(`/checkout/${data.slug}?coupon=${coupon.code}`, message);
        const title = r.page.getByRole('heading', { name: data.name, exact: true }).first();
        const total = r.page.getByText(m('checkout.total'), { exact: true }).last().locator('xpath=ancestor::div[contains(@class,"justify-between")][1]');
        await r.look(total);
        if (!(await total.innerText()).includes(data.paid)) throw new Error(`Unexpected total: ${await total.innerText()}`);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, total, message], 60, 440);
      },
    },
    {
      say: {
        pl: 'Płaci kartą i wraca do ćwiczeń, a Magda nie musiała o niczym pamiętać.',
        en: 'He pays by card and is back to his exercises, and Megan did not have to remember a thing.',
      },
      async run(r, { locale, data, m }) {
        // The product's name is also on the checkout, so wait for the button only a finished payment shows.
        const open = r.page.getByRole('link', { name: m('paymentStatus.openPurchase') });
        await payByCard(r.page, m, data.buyer);
        await open.waitFor({ timeout: 120_000 });
        await r.arrive(open);
        await r.click(open, { wide: true });
        await r.look(r.page.getByText(data.days[0]).first());
      },
    },
  ],
};

/** The template's own nodes, on the event the shop reports: the coupon is made by its request against the film's shop. */
async function winBack(r, data) {
  const template = JSON.parse(readFileSync(new URL(`../../n8n/sellf-access-expired-winback${data.template}.json`, import.meta.url), 'utf8'));
  const node = (name) => template.nodes.find((item) => item.name === name).parameters;
  await r.db.rpc('capture_expired_access').throwOnError();
  const event = await r.db.from('business_events').select('payload').eq('event_type', 'access.expired').single();
  if (event.error) throw event.error;
  const [{ json: extracted }] = new Function('$input', 'require', node('Extract Expiry Data').jsCode)({ first: () => ({ json: { body: { data: event.data.payload } } }) }, require);
  const config = Object.fromEntries(node('Configuration (EDIT ME)').assignments.assignments.map((item) => [item.name, item.value]));
  const nodes = { 'Extract Expiry Data': extracted, 'Configuration (EDIT ME)': config };
  const body = new Function('$', `return ${node('Create Win-back Coupon').jsonBody.replace(/^=\{\{|\}\}$/g, '')}`)((name) => ({ item: { json: nodes[name] } }));
  const origin = new URL(r.page.url()).origin;
  const key = await r.page.request.post('/api/v1/api-keys', { data: { name: 'Win-back' }, headers: { origin } });
  if (!key.ok()) throw new Error(`API key: HTTP ${key.status()}`);
  const created = await r.page.request.post('/api/v1/coupons', { data: JSON.parse(body), headers: { Authorization: `Bearer ${(await key.json()).data.key}` } });
  if (!created.ok()) throw new Error(`Coupon: HTTP ${created.status()} ${await created.text()}`);
  const made = (await created.json()).data;
  mail = { nodes: { ...nodes, 'Verify Signature': { body: { data: event.data.payload } } }, json: { data: made } };
  return made;
}

let mail;

/** The second mail is the text the post tells the seller to paste, with its expressions filled the way n8n would. */
function mailOfThePost(data) {
  const post = readFileSync(new URL(`../src/content/blog/${data.post}kupon-po-koncu-dostepu.md`, import.meta.url), 'utf8');
  const [, text] = [...post.matchAll(/```text\n([\s\S]*?)```/g)].map((match) => match[1]);
  const $ = (name) => ({ item: { json: mail.nodes[name] }, first: () => ({ json: mail.nodes[name] }) });
  const filled = text.replace(/\{\{([\s\S]*?)\}\}/g, (_, expression) => new Function('$', '$json', `return ${expression}`)($, mail.json))
    .replace(/(twojsklep\.pl|yourshop\.com)/, data.host);
  const [subject, ...rest] = filled.trim().split('\n');
  return { subject: subject.replace(/^(Temat|Subject): /, ''), body: rest.join('\n').trim() };
}

/** Signed in as the buyer, the way his browser would still be. */
async function asBuyer(r, { email }) {
  const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  await r.page.context().clearCookies({ name: /^sb-/ });
  await setAuthSession(r.page, email, password);
}

async function payByCard(page, m, name) {
  await page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(name);
  const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
  await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
  await card.locator('input[name="expiry"]').fill('12/34');
  await card.locator('input[name="cvc"]').fill('123');
  await page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) }).click();
}

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}
