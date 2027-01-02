/** Film and pictures of the post: a physiotherapist's website banner is connected to the shop, and the client is asked only once. */
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { pion } from '../scripts/tutorial/pion.mjs';
import { viewport } from '../scripts/tutorial/record.mjs';
import { seedShop } from './reklamy-i-zgoda-na-ciasteczka.mjs';

// The stand-in website lives on the shop's origin (cookies are shared as on a real main domain) and shows its own address.
const site = '/__website';
const cdn = 'https://cdn.jsdelivr.net/npm/vanilla-cookieconsent@3/dist/';
const dist = `${import.meta.dirname}/../../admin-panel/node_modules/vanilla-cookieconsent/dist/`;

/** What the seller has on the website and pastes into the panel: the library and its start, which waits for the library. */
function code({ lang, banner: [title, text, accept, reject] }) {
  const config = {
    categories: { necessary: { enabled: true, readOnly: true }, analytics: {}, marketing: {} },
    language: { default: lang, translations: { [lang]: { consentModal: { title, description: text, acceptAllBtn: accept, acceptNecessaryBtn: reject }, preferencesModal: { sections: [] } } } },
  };
  return `<script src="${cdn}cookieconsent.umd.js"></script>
<script>
document.head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="${cdn}cookieconsent.css">');
var wait = setInterval(function () {
  if (!window.CookieConsent) return;
  clearInterval(wait);
  CookieConsent.run(${JSON.stringify(config)});
}, 50);
</script>`;
}

async function prepare(page, data) {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  const agent = await page.evaluate(() => navigator.userAgent);
  await page.setExtraHTTPHeaders({ 'user-agent': agent.replace('HeadlessChrome', 'Chrome') });
  await page.addInitScript(({ host, label, path }) => {
    if (window.top !== window) return;
    const shop = location.pathname === path ? host : location.pathname.includes('/p/') ? `${label}.${host}` : null;
    if (!shop) return;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`body { padding-top: 34px !important } html::after { content: ${JSON.stringify(shop)}; position: fixed; z-index: 2147483647; top: 0; left: 0; right: 0; padding: 8px 12px; background: #fde68a; color: #1f2937; font: 600 12px/18px ui-monospace, monospace } div.aspect-video.bg-sf-accent-soft { display: none !important }`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, { host: data.host, label: data.label, path: site });
  await page.route(`${cdn}*`, (route) => {
    const file = new URL(route.request().url()).pathname.split('/').pop();
    return route.fulfill({ contentType: file.endsWith('.css') ? 'text/css' : 'application/javascript', body: readFileSync(dist + file) });
  });
  await page.route(`**${site}`, (route) => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><meta name="viewport" content="width=device-width"><body style="font:18px/1.6 system-ui;margin:0;background:#f0fdfa;color:#134e4a"><main style="max-width:560px;margin:auto;padding:40px 24px"><h1>${data.gabinet}</h1><p>${data.about}</p><p><a style="display:inline-block;padding:10px 18px;background:#0f766e;color:#fff;text-decoration:none" href="/${data.lang}/p/${data.slug}">${data.see}</a></p></main>${code(data)}</body>`,
  }));
}

/** A new visitor accepts on the website and follows the link to the shop. */
async function visit(r, data, forget) {
  await r.page.context().clearCookies();
  if (forget) await r.page.evaluate(() => localStorage.clear()).catch(() => {});
  const accept = r.page.getByRole('button', { name: data.banner[2], exact: true });
  await r.page.goto(site);
  await accept.waitFor({ timeout: 60_000 });
  // The whole page first: its address tells the website from the shop.
  await r.look(r.page.locator('body'));
  await r.look(accept);
  await r.click(accept);
  const link = r.page.getByRole('link', { name: data.see });
  await r.click(link, { act: () => link.click() });
  const title = r.page.getByRole('heading', { name: data.name }).first();
  await r.arrive(title);
  return title;
}

/** A picture of the phone-wide screen as it is, with the banner at the bottom. */
async function phoneShot(r, name) {
  if (pion) return; // the pictures come from the wide recording only
  await r.page.setViewportSize({ width: 390, height: 700 });
  await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await r.page.waitForTimeout(1200);
  const png = await r.page.screenshot({ animations: 'disabled' });
  await sharp(png).resize({ width: 780, withoutEnlargement: true }).webp({ quality: 86 }).toFile(`${r.shots}/${name}.webp`);
  await r.page.setViewportSize(viewport);
}

export default {
  data: {
    pl: {
      lang: 'pl', shop: 'Gabinet Ewy', currency: 'PLN', slug: 'plan-cwiczen', name: 'Plan ćwiczeń na kręgosłup', host: 'twojastrona.pl', label: 'sklep', gabinet: 'Gabinet fizjoterapii Ewy', about: 'Terapia bólu pleców i plan ćwiczeń do domu.', see: 'Zobacz plan',
      banner: ['Twoja prywatność', 'Czy możemy mierzyć ruch na stronie?', 'Zgadzam się', 'Odmawiam'],
      products: [{ slug: 'plan-cwiczen', name: 'Plan ćwiczeń na kręgosłup', price: 79 }],
    },
    en: {
      lang: 'en', shop: 'Emma’s Practice', currency: 'USD', slug: 'exercise-plan', name: 'Back exercise plan', host: 'yoursite.com', label: 'shop', gabinet: 'Emma’s physiotherapy', about: 'Back pain therapy and an exercise plan to do at home.', see: 'See the plan',
      banner: ['Your privacy', 'May we measure traffic on this website?', 'Accept', 'Reject'],
      products: [{ slug: 'exercise-plan', name: 'Back exercise plan', price: 25 }],
    },
  },

  async seed(db, data) {
    await seedShop(db, data);
    const { error } = await db.from('integrations_config').upsert({ id: 1, cookie_consent_enabled: true, consent_provider: 'sellf' });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Ewa ma gabinet fizjoterapii i stronę z banerem. Klientka Ola zgadza się na ciasteczka, klika Zobacz plan i w sklepie dostaje to samo pytanie jeszcze raz.',
        en: 'Emma is a physiotherapist with a cookie banner on her website. Her client Olivia accepts, clicks See the plan, and the shop asks the same question again.',
      },
      shot: { name: 'dwa-banery', alt: { pl: 'Drugie pytanie o ciasteczka w sklepie', en: 'The second cookie question in the shop' } },
      async run(r, { data }) {
        r.shots = `${import.meta.dirname}/../public/assets/blog/wlasny-baner-cookies-w-sklepie/${data.lang}`;
        await prepare(r.page, data);
        await visit(r, data);
        const sellf = r.page.locator('#cc-main button').first();
        await sellf.waitFor({ timeout: 60_000 });
        await r.look(sellf);
        await phoneShot(r, this.shot.name);
      },
    },
    {
      say: {
        pl: 'Ewa otwiera Integracje, kartę Zgody. Wybiera Baner z Twojej strony, zostawia Wykryj sam, wkleja kod banera i klika Zapisz Konfigurację.',
        en: 'Emma opens Integrations, then Consents. She picks Banner from your site, leaves Detect automatically, pastes the banner code and clicks Save Config.',
      },
      shot: { name: 'kod-banera', alt: { pl: 'Wybrany Baner z Twojej strony i wklejony kod banera', en: 'Banner from your site selected and the banner code pasted' } },
      async run(r, { locale, data, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const tab = r.page.getByRole('button', { name: m('integrations.tabs.consents'), exact: true });
        await r.go(`/${locale}/dashboard/integrations`, tab);
        await r.click(tab);
        const external = r.page.locator('input[name="consent_provider"][value="external"]');
        await r.click(external, { act: () => external.check(), wide: true });
        const field = r.page.locator('#consent_code');
        await r.click(field, { act: () => field.fill(code(data)), wide: true });
        const save = r.page.getByRole('button', { name: m('integrations.saveConfig'), disabled: false });
        await r.click(save, { act: async () => {
          await save.click();
          await r.page.getByRole('button', { name: m('integrations.consentMode.check.button'), disabled: false }).waitFor({ timeout: 60_000 });
        } });
        if (pion) return; // the pictures come from the wide recording only
        const choice = external.locator('xpath=ancestor::label[1]');
        // Scrolled at the picture's width, so the chosen option is in it, below the panel's top bar.
        await r.page.setViewportSize({ width: 440, height: 1800 });
        await choice.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await r.shot(this.shot.name, [choice, field], 8, 440);
      },
    },
    {
      say: {
        pl: 'Teraz klika Sprawdź na żywo. Sklep wykrywa jej baner i widzi odpowiedź, którą dała na swojej stronie.',
        en: 'Then she clicks Check live. The shop finds her banner and sees the answer given on the website.',
      },
      shot: { name: 'sprawdz', alt: { pl: 'Wynik Sprawdź na żywo z wykrytym systemem vanilla-cookieconsent', en: 'Check live result with vanilla-cookieconsent detected' } },
      async run(r, { m }) {
        const button = r.page.getByRole('button', { name: m('integrations.consentMode.check.button'), exact: true });
        const ok = r.page.getByTestId('consent-check-ok');
        await r.click(button, { act: async () => { await button.click(); await ok.waitFor({ timeout: 90_000 }); }, wide: true });
        await r.look(ok);
        await r.shot(this.shot.name, [button, ok], 8, 440);
      },
    },
    {
      say: {
        pl: 'Ola przechodzi tę drogę jeszcze raz. Odpowiada na stronie, otwiera plan i w sklepie nikt już o nic nie pyta.',
        en: 'Olivia takes the same path again. She answers on the website, opens the plan, and the shop does not ask her anything.',
      },
      shot: { name: 'sklep-bez-banera', alt: { pl: 'Sklep z planem ćwiczeń, bez pytania o ciasteczka', en: 'Shop with the exercise plan, with no cookie question' } },
      async run(r, { data }) {
        const title = await visit(r, data, true);
        await r.page.locator('html[data-sellf-consent="all"]').waitFor({ timeout: 60_000 });
        if (await r.page.locator('#cc-main .cm:visible').count()) throw new Error('A banner is still shown in the shop');
        await r.look(title);
        await phoneShot(r, this.shot.name);
      },
    },
  ],
};
