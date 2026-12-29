/**
 * Film and pictures of the post: the new-version notice, the version after the update and a free test sign-up.
 * The update itself is not filmed: the version numbers are made up by answering the panel's update check,
 * and everything else is the real panel and shop.
 */
import { nameShop } from './alternatywa-dla-kajabi.mjs';

const check = '**/api/v1/system/update-check*';
const answer = (current, latest) => (route) => route.fulfill({
  json: { data: {
    upgrade: { runtime: 'pm2', mode: 'in-place' }, current_version: current, started_at: '2026-12-28T08:00:00Z', latest_version: latest,
    update_available: current !== latest, release_notes: null, published_at: '2026-12-28T18:52:12Z', release_url: null,
  } },
});

export default {
  data: {
    pl: { shop: 'Pracownia Tomka', slug: 'lekcja-ostrzenia-dluta', name: 'Darmowa lekcja: ostrzenie dłuta', currency: 'PLN', email: 'proba@example.com' },
    en: { shop: 'Tom’s Workshop', slug: 'chisel-sharpening-lesson', name: 'Free lesson: sharpening a chisel', currency: 'USD', email: 'trial@example.com' },
  },

  async seed(db, { shop, slug, name, currency }) {
    await nameShop(db, shop);
    await db.from('products').insert({
      name, slug, price: 0, currency, is_active: true, icon: '🪚', description: `${shop}. ${name}.`,
      content_delivery_type: 'content', content_config: { content_items: [{ id: 'lesson', type: 'markdown_text', title: name, config: { markdown: name }, order: 0, is_active: true }] },
    }).throwOnError();
  },

  steps: [
    {
      say: {
        pl: 'Tomek sprzedaje kurs stolarstwa i nie ma administratora. W panelu pojawia się okno z nową wersją, z ostrzeżeniem o kopii bazy i przyciskiem Aktualizuj teraz.',
        en: 'Tom sells a woodworking course and has no admin. A window about a new version shows up in his panel, with a backup warning and the Upgrade now button.',
      },
      shot: { name: 'nowa-wersja', alt: { pl: 'Okno o nowej wersji z ostrzeżeniem o kopii bazy i przyciskiem Aktualizuj teraz', en: 'New version window with a backup warning and the Upgrade now button' } },
      async run(r, { locale, m }) {
        await r.page.route(check, answer('2026.12.6', '2026.12.7'));
        const upgrade = r.page.getByRole('button', { name: m('systemUpdate.modal.upgradeNow'), exact: true });
        // The dashboard carries its own notices; the product list keeps the window on a quiet page.
        await r.go(`/${locale}/dashboard/products`, upgrade);
        await r.look(upgrade);
        await r.shot(this.shot.name, [upgrade.locator('xpath=ancestor::div[contains(@class,"max-w-lg")][1]')], 0, 800);
      },
    },
    {
      say: {
        pl: 'Tomek wybiera Przypomnij później. Najpierw zrobi własną kopię bazy, a zaktualizuje o spokojnej godzinie.',
        en: 'Tom picks Remind me later. First he will make his own database copy, then update at a quiet hour.',
      },
      async run(r, { m }) {
        await r.click(r.page.getByRole('button', { name: m('systemUpdate.modal.remindLater'), exact: true }), { wide: true });
      },
    },
    {
      say: {
        pl: 'Samej aktualizacji w filmie nie ma. Po niej Tomek otwiera Ustawienia, zakładkę System, i sprawdza numer wersji. Widzi też, że to najnowsza.',
        en: 'The update itself is not in the film. After it, Tom opens Settings, the System tab, and checks the version number. It also says it is the latest.',
      },
      shot: { name: 'wersja-po', alt: { pl: 'Ustawienia, zakładka System z obecną wersją i komunikatem, że jest najnowsza', en: 'Settings, System tab with the current version and a note that it is the latest' } },
      async run(r, { locale, m }) {
        await r.page.unroute(check);
        await r.page.route(check, answer('2026.12.7', '2026.12.7'));
        // The security audit below judges the throwaway stack of the film, not a shop.
        await hide(r.page, 'div.border-2:has(> div > div > svg.lucide-shield)');
        const latest = r.page.getByText(m('systemUpdate.settings.upToDate'));
        await r.go(`/${locale}/dashboard/settings?tab=system`, latest);
        const version = r.page.getByTestId('current-version');
        await r.look(version);
        await r.look(latest);
        await r.shot(this.shot.name, [version.locator('xpath=ancestor::div[contains(@class,"border-2")][1]')], 8, 800);
      },
    },
    {
      say: {
        pl: 'Na koniec próba za zero złotych. Przy darmowej lekcji wpisuje adres i klika Wyślij magiczny link. Link poszedł, więc zapis działa.',
        en: 'Last, a test that costs nothing. On the free lesson he types an email and clicks Send Magic Link. The link goes out, so sign-up works.',
      },
      shot: { name: 'probny-zapis', alt: { pl: 'Próbny zapis na darmową lekcję z komunikatem o wysłanym magicznym linku', en: 'A test sign-up for a free lesson with a note that the magic link was sent' } },
      async run(r, { locale, data, m }) {
        await r.page.unroute(check);
        await r.page.context().clearCookies({ name: /^sb-/ });
        // A product without a picture would fill half of the screen with its empty frame.
        await hide(r.page, 'div.aspect-video.bg-sf-accent-soft');
        const field = r.page.locator('input[type="email"]').first();
        await r.go(`/${locale}/p/${data.slug}`, field);
        await r.type(field, data.email);
        const send = r.page.getByRole('button', { name: m('productView.sendMagicLink'), exact: true });
        const sent = r.page.getByText(m('productView.checkEmailForMagicLink')).first();
        await r.click(send, { act: async () => { await send.click(); await sent.waitFor({ timeout: 120_000 }); }, wide: true });
        // The whole card, with the sentence under the button.
        const card = r.page.getByRole('heading', { name: m('productView.getInstantAccess') }).locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]');
        await r.shot(this.shot.name, [card], 16, 440);
      },
    },
  ],
};

async function hide(page, selector) {
  await page.addInitScript((css) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, `${selector} { display: none !important }`);
}
