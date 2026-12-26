import { buy } from './skad-przychodza-kupujacy.mjs';

const slug = 'bread';
const path = locale => '/' + locale + '/p/' + slug;

export default {
  data: {
    pl: {
      shop: 'Piekarnia Hani', name: 'Pierwszy bochenek', buyer: 'kasia@example.com', student: 'Kasia Lis',
      description: 'Piekarnia Hani. Mini kurs pieczenia chleba na zakwasie.',
      lesson: 'Lekcja 1. Mąka i woda',
      text: 'Odważ 500 g mąki pszennej i 350 g wody. Wymieszaj je w misce, aż znikną suche grudki. Przykryj miskę na 30 minut.',
    },
    en: {
      shop: 'Hannah’s Bakery', name: 'Your first loaf', buyer: 'emma@example.com', student: 'Emma Green',
      description: 'Hannah’s Bakery. A short course in baking sourdough bread.',
      lesson: 'Lesson 1. Flour and water',
      text: 'Weigh out 500 g of bread flour and 350 g of water. Mix in a bowl until no dry patches remain. Cover the bowl for 30 minutes.',
    },
  },
  async seed(db, { name, description, shop, lesson, text }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: 'USD', shop_name: shop });
      if (added.error) throw added.error;
    }
    const item = { id: 'flour', type: 'markdown_text', title: lesson, config: { markdown: text }, is_active: true, order: 0 };
    const { error } = await db.from('products').insert({
      name, slug, description, price: 29, currency: 'USD', is_active: true,
      content_delivery_type: 'content', content_config: { content_items: [item] },
    });
    if (error) throw error;
  },
  steps: [
    {
      say: {
        pl: 'Czy muszę dalej płacić za Podię, skoro sprzedaję tylko jeden kurs? Hania ma już blog i listę mailową. Z przepisu na zakwas odsyła czytelników na tę stronę w Sellfie.',
        en: 'Do I need to keep paying for Podia if I only sell one course? Hannah already has a blog and an email list. Her sourdough starter recipe links straight to this page in Sellf.',
      },
      async run(r, { locale, data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await prepare(r.page, data.shop);
        const title = r.page.getByRole('heading', { name: data.name, exact: true }).first();
        await r.go(path(locale), title);
        await r.look(title);
        await r.look(r.page.getByPlaceholder('you@example.com').first());
      },
    },
    {
      say: {
        pl: 'Kasia wpisuje adres mailowy i płaci kartą dwadzieścia dziewięć dolarów. Dostaje link do logowania. Hania płaci za serwer i obsługę karty, a Sellf nie pobiera prowizji.',
        en: 'Emma enters her email and pays twenty-nine dollars by card. Her sign-in link arrives by email. Hannah pays for hosting and card processing. Sellf takes no commission.',
      },
      async run(r, { locale, data, m }) {
        const frame = 'iframe[src*="elements-inner-payment"]';
        await r.page.frameLocator(frame).locator('input[name="number"]').waitFor({ timeout: 120_000 });
        await r.look(r.page.locator(frame));
        const sent = await buy(r.page, path(locale), m, data.buyer, data.student);
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Po zalogowaniu Kasia otwiera pierwszą lekcję. Już wie, że ma odważyć pół kilo mąki i trzysta pięćdziesiąt gramów wody. Cały przepis ma pod ręką na stronie kursu.',
        en: 'Once she signs in, Emma opens the first lesson. She needs five hundred grams of flour and three hundred and fifty grams of water. She can follow the instructions right here on the course page.',
      },
      shot: { name: 'lekcja', alt: { pl: 'Pierwsza lekcja pieczenia chleba', en: 'First bread baking lesson' } },
      async run(r, { locale, data }) {
        await signInBuyer(r, data.buyer);
        const heading = r.page.getByRole('heading', { name: data.lesson, exact: true });
        await r.go(path(locale), heading);
        const lesson = heading.locator('..');
        await r.look(lesson);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [lesson], 12, 860);
      },
    },
  ],
};

async function prepare(page, shop) {
  await page.addInitScript((name) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display:none!important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    const clean = () => {
      if (!document.body) return;
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) {
        // The page's data travels in inline scripts; a change there would leave the page dead.
        if (node.parentElement.closest('script,style')) continue;
        if (/^(test mode|sandbox|tryb testowy|środowisko testowe)$/i.test(node.data.trim()))
          node.parentElement.style.visibility = 'hidden';
        else if (/ sandbox$/i.test(node.data.trim())) node.data = name;
      }
    };
    new MutationObserver(clean).observe(document, { subtree: true, childList: true, characterData: true });
  }, shop);
}

/** The buyer's account has no password; the film gives it one instead of opening the mail. */
async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  const saved = await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  if (saved.error) throw saved.error;
  await setAuthSession(r.page, email, password);
}
