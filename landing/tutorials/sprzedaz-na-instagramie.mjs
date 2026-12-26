import { asPhone, phone } from './test-zakupu-przed-startem.mjs';
import { baseUrl } from '../scripts/tutorial/env.mjs';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

const slug = 'bag';
export default {
  data: {
    pl: { shop: 'Zosia szydełkuje', bio: 'Pokazuję, jak zrobić pierwszą torebkę.', link: 'Wzory na szydełko w PDF', names: ['Serduszko', 'Torebka', 'Kocyk'], prices: [0, 29, 39], currency: 'PLN', buyer: ['anna@example.com', 'Anna Nowak'] },
    en: { shop: 'Sophie crochets', bio: 'Follow along as we make your first bag.', link: 'PDF crochet patterns', names: ['Heart', 'Bag', 'Blanket'], prices: [0, 7, 9], currency: 'USD', buyer: ['emma@example.com', 'Emma Smith'] },
  },
  async seed(db, { shop, currency, names, prices, link }) {
    const config = { shop_name: shop, default_currency: currency };
    const named = await db.from('shop_config').update(config).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) await db.from('shop_config').insert(config).throwOnError();
    const rows = names.map((name, i) => ({
      name, slug: ['heart', slug, 'blanket'][i], price: prices[i], currency, is_active: true,
      description: shop + '. ' + link, content_delivery_type: 'content',
      content_config: { content_items: [{
        id: 'file', title: name, type: 'download_link', order: 0, is_active: true,
        config: { download_url: 'https://drive.google.com/file/d/pattern' + i + '/view', file_name: name + '.pdf' },
      }] },
    }));
    await db.from('products').insert(rows).throwOnError();
  },
  steps: [
    {
      say: {
        pl: 'Jak sprzedać wzór na szydełko, jeśli mam tylko profil na Instagramie? Zobacz, co robi Zosia. Pod opisem profilu wstawia jeden link do wszystkich swoich wzorów.',
        en: 'How can I sell a crochet pattern if all I have is an Instagram profile? Here’s what Sophie does. She puts one link to all her patterns in her bio.',
      },
      shot: { name: 'krok-1-profil', alt: { pl: 'Profil Zosi z linkiem do wzorów na szydełko w PDF', en: 'Sophie’s profile with a single link to PDF crochet patterns' } },
      async run(r, { data, locale }) {
        await asPhone(r);
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        await r.page.goto('about:blank');
        await r.page.setContent(`<style>body{background:#ffefd9;color:#612b32;text-align:center;font:18px system-ui;margin:32px 16px}main{padding:24px 12px;background:#fffbf5;border-radius:28px}h1{font: bold 32px Georgia}a{display:block;color:white;background:#923b48;padding:16px;border-radius:32px}</style>
          <main>🧶<h1>${data.shop}</h1><p>${data.bio}</p><a href="${baseUrl}/${locale}">${data.link}</a></main>`);
        await r.look(r.page.locator('main'));
        await r.look(r.page.locator('h1'));
        await r.look(r.page.getByRole('link'));
        await r.shot(this.shot.name, [r.page.locator('main')], 12, phone.width);
      },
    },
    {
      say: {
        pl: 'Klikasz i masz cały sklep. Serduszko możesz zrobić za darmo. Wzór na kocyk kosztuje trzydzieści dziewięć złotych, a na torebkę dwadzieścia dziewięć.',
        en: 'One tap opens the whole shop. You can try the heart for free. The blanket pattern costs nine dollars and the bag costs seven.',
      },
      shot: { name: 'krok-2-sklep', alt: { pl: 'Darmowe serduszko i płatne wzory torebki i kocyka w sklepie Zosi', en: 'Sophie’s free heart pattern and paid bag and blanket patterns' } },
      async run(r, { data }) {
        const profile = r.page.getByRole('link', { name: data.link });
        const cards = data.names.map(name => r.page.getByRole('article').filter({ hasText: name }));
        await r.click(profile, { wide: true, act: async () => {
          await profile.click();
          await cards[0].waitFor({ timeout: 120_000 });
          await waitForHydration(cards[0]);
          await cards[0].scrollIntoViewIfNeeded();
        } });
        for (const i of [0, 2, 1]) await r.look(cards[i]);
        await r.shot(this.shot.name, cards, 32, phone.width);
      },
    },
    {
      say: {
        pl: 'Wybierasz torebkę, wpisujesz adres mailowy i płacisz kartą. Tu używam karty testowej. Za chwilę w skrzynce masz link do zakupu.',
        en: 'Pick the bag, enter your email and pay by card. I’m using a test card here. Look in your inbox for the sign-in link.',
      },
      async run(r, { data, m }) {
        const bag = r.page.getByRole('article').filter({ hasText: data.names[1] }).getByRole('link');
        const field = r.page.getByPlaceholder('you@example.com').first();
        await r.click(bag, { wide: true, act: async () => {
          await bag.click();
          await field.waitFor({ timeout: 120_000 });
          await waitForHydration(field);
        } });
        await field.fill(data.buyer[0]);
        await r.page.getByPlaceholder(m('checkout.fullNamePlaceholder')).fill(data.buyer[1]);
        const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
        const number = card.locator('input[name="number"]');
        await number.fill('4242424242424242', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        await r.look(number);
        const terms = r.page.getByRole('checkbox', { name: new RegExp(m('checkout.iAgree')) });
        if (await terms.count()) await terms.first().check();
        const pay = r.page.getByRole('button', { name: new RegExp('^' + m('checkout.payButton').split(' ')[0]) });
        await r.click(pay, { wide: true, act: async () => {
          await pay.click();
          await r.page.getByText(m('paymentStatus.magicLinkSent')).waitFor({ timeout: 120_000 });
        } });
      },
    },
    {
      say: {
        pl: 'Otwierasz maila, klikasz link i pobierasz wzór na telefon. Zosia nie musi przerywać pracy, żeby wysłać Ci plik.',
        en: 'Open that link and download the pattern to your phone. Sophie can keep crocheting while you get started.',
      },
      shot: { name: 'krok-3-plik', alt: { pl: 'Wzór torebki w PDF z przyciskiem Pobierz', en: 'Bag pattern PDF with a Download button' } },
      async run(r, { data, locale, m }) {
        await signInBuyer(r, data.buyer[0]);
        const file = r.page.getByRole('link', { name: m('digitalContent.download'), exact: true }).locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        await r.go('/' + locale + '/p/' + slug, file);
        await r.look(file);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [file], 10, phone.width);
      },
    },
  ],
};

async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await setAuthSession(r.page, email, password);
}
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
}
