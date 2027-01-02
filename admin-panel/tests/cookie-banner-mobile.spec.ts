/** Section fixture, no servers: the consent banner must stay compact on phones and never cover page actions. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';

const lib = join(__dirname, '../node_modules/vanilla-cookieconsent/dist');
const globals = readFileSync(join(__dirname, '../src/app/globals.css'), 'utf8');
const compact = globals.slice(globals.indexOf('/* Cookie banner on narrow screens'));

for (const lang of ['pl', 'en'] as const) {
  test(`consent banner leaves the login button reachable at 390px (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('http://fixture.test/', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><meta charset=utf-8><style>${readFileSync(join(lib, 'cookieconsent.css'), 'utf8')}${compact}</style>
<main style="padding:40px"><button id="login" style="margin-top:560px">Login</button></main><script>${readFileSync(join(lib, 'cookieconsent.umd.js'), 'utf8')}</script>` }));
    await page.goto('http://fixture.test/');
    await page.evaluate((language) => (window as any).CookieConsent.run({
      mode: 'opt-in', hideFromBots: false, guiOptions: { consentModal: { layout: 'box', position: 'bottom right' } },
      categories: { necessary: { enabled: true, readOnly: true }, analytics: {} },
      language: { default: language, translations: { [language]: {
        consentModal: { title: 'We use cookies', description: 'We use cookies to analyse traffic and improve the shop. You can accept all, reject them or manage preferences.', acceptAllBtn: 'Accept all', acceptNecessaryBtn: 'Reject all', showPreferencesBtn: 'Manage preferences' },
        preferencesModal: { title: 'x', acceptAllBtn: 'a', acceptNecessaryBtn: 'b', savePreferencesBtn: 'c', sections: [{ title: 'n', linkedCategory: 'necessary' }] },
      } } },
    }), lang);
    const banner = page.locator('#cc-main .cm');
    await expect(banner).toBeVisible();
    const box = (await banner.boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(844 * 0.3);
    // "Accept" and "Reject" stand side by side as equals: same top and same height.
    const accept = (await page.locator('#cc-main .cm [data-role="all"]').boundingBox())!;
    const reject = (await page.locator('#cc-main .cm [data-role="necessary"]').boundingBox())!;
    expect(reject.x).toBeGreaterThan(accept.x);
    expect([reject.y, reject.height]).toEqual([accept.y, accept.height]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // The primary action is not under the banner, and the page can scroll it further up.
    const login = (await page.locator('#login').boundingBox())!;
    expect(login.y + login.height).toBeLessThan(box.y);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight)).toBe(true);
  });
}

// REG-rc4-C U1: a modal dialog opened while the banner is shown (e.g. the buyer's refund request) keeps
// its buttons above the banner. Focus is trapped in the dialog, so the banner cannot be dismissed first.
// The overlay and dialog copy BaseModal's layout (Tailwind classes written out; the overlay class is real).
for (const lang of ['pl', 'en'] as const) {
  test(`consent banner leaves the buttons of an open dialog reachable at 390px (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const filler = '<p style="margin:0 0 12px">Opisz powód prośby o zwrot. Odpowiemy w ciągu kilku dni roboczych.</p>'.repeat(9);
    await page.route('http://fixture.test/', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><meta charset=utf-8><style>${readFileSync(join(lib, 'cookieconsent.css'), 'utf8')}${compact}</style>
<main style="padding:40px">Moje zakupy</main>
<div class="sf-modal-overlay" role="dialog" aria-modal="true" style="position:fixed;inset:0;z-index:50;overflow-y:auto;background:rgba(0,0,0,.5)">
  <div style="display:flex;min-height:100%;align-items:center;justify-content:center;padding:16px;box-sizing:border-box">
    <div style="width:100%;max-width:28rem;max-height:90vh;margin:32px 0;background:#fff;display:flex;flex-direction:column;padding:16px;box-sizing:border-box">
      <h2>Prośba o zwrot</h2>${filler}<textarea rows="4"></textarea>
      <div style="display:flex;gap:8px;margin-top:12px"><button id="cancel" style="padding:12px 16px">Anuluj</button><button id="submit" style="padding:12px 16px">Wyślij prośbę</button></div>
    </div>
  </div>
</div><script>${readFileSync(join(lib, 'cookieconsent.umd.js'), 'utf8')}</script>` }));
    await page.goto('http://fixture.test/');
    await page.evaluate((language) => (window as any).CookieConsent.run({
      mode: 'opt-in', hideFromBots: false, guiOptions: { consentModal: { layout: 'box', position: 'bottom right' } },
      categories: { necessary: { enabled: true, readOnly: true }, analytics: {} },
      language: { default: language, translations: { [language]: {
        consentModal: { title: 'We use cookies', description: 'We use cookies to analyse traffic and improve the shop. You can accept all, reject them or manage preferences.', acceptAllBtn: 'Accept all', acceptNecessaryBtn: 'Reject all', showPreferencesBtn: 'Manage preferences' },
        preferencesModal: { title: 'x', acceptAllBtn: 'a', acceptNecessaryBtn: 'b', savePreferencesBtn: 'c', sections: [{ title: 'n', linkedCategory: 'necessary' }] },
      } } },
    }), lang);
    const banner = (await page.locator('#cc-main .cm').boundingBox())!;
    // The buyer scrolls the dialog's overlay to its end, as with any long dialog on a phone.
    await page.locator('.sf-modal-overlay').evaluate(el => el.scrollTo(0, el.scrollHeight));
    for (const id of ['#cancel', '#submit']) {
      const button = (await page.locator(id).boundingBox())!;
      expect(button.y + button.height, id).toBeLessThanOrEqual(banner.y);
    }
  });
}
