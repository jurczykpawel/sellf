/** Film and pictures of the post: the shop audit, a temporary mailbox refused and a real reader getting the free guide. */
import { startApp } from '../scripts/tutorial/env.mjs';

process.env.ALTCHA_HMAC_KEY ??= 'film-altcha-key';
let stopProtected;

export default {
  data: {
    pl: { slug: 'poradnik-o-roslinach', currency: 'PLN', guide: 'Poradnik o roślinach', text: 'Podlewaj, gdy ziemia na głębokości palca jest sucha.', temp: 'ktos@10minutemail.com', reader: 'kasia@example.com' },
    en: { slug: 'houseplant-guide', currency: 'USD', guide: 'Houseplant guide', text: 'Water when the soil is dry a finger deep.', temp: 'someone@10minutemail.com', reader: 'kate@example.com' },
  },

  async seed(db, { slug, currency, guide, text }) {
    const content_config = { content_items: [{ id: 'text', type: 'markdown_text', title: guide, config: { markdown: text }, order: 0, is_active: true }] };
    const { error } = await db.from('products').insert({ name: guide, slug, price: 0, currency, description: text, is_active: true, vat_rate: 0, content_delivery_type: 'content', content_config });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Na listę Marty trafiają boty i skrzynki na dziesięć minut. Marta otwiera Ustawienia, potem System. Audyt bezpieczeństwa rusza sam. Po rozwinięciu pozycji o captchy widać, że ochrona jest skonfigurowana.',
        en: 'Bots and ten minute mailboxes are joining Martha’s list. She opens Settings, then System. The security audit runs by itself. She opens the captcha check: the protection is configured.',
      },
      shot: { name: 'krok-1-audyt', alt: { pl: 'Audyt bezpieczeństwa z zaliczoną pozycją o ochronie przed botami', en: 'Security audit with a passed bot protection check' } },
      async run(r, { locale, m }) {
        await protectPanel();
        const tab = r.page.getByRole('tab', { name: m('settings.tabs.system') }).or(r.page.getByRole('button', { name: m('settings.tabs.system'), exact: true })).first();
        await r.go(`/${locale}/dashboard/settings`, tab);
        await r.click(tab, { wide: true });
        const check = r.page.getByRole('button', { name: m('securityAudit.checks.captchaName') });
        const message = r.page.getByText(m('securityAudit.checks.captchaMessage4'));
        await check.waitFor({ timeout: 120_000 });
        await r.click(check, { act: async () => { await check.click(); await message.waitFor(); }, wide: true });
        await r.look(message);
        await r.shot(this.shot.name, [check, message], 6, 440);
      },
    },
    {
      say: {
        pl: 'Ktoś wpisuje adres ze skrzynki na chwilę i klika Wyślij magiczny link. Sklep odpowiada: niedozwolony lub jednorazowy adres e-mail. Taki adres nie trafi na listę Marty.',
        en: 'Someone types a throwaway address and clicks Send Magic Link. The shop answers: invalid or disposable email address not allowed. That address never reaches Martha’s list.',
      },
      shot: { name: 'krok-2-odmowa', alt: { pl: 'Formularz darmowego poradnika odrzuca adres tymczasowy', en: 'The free guide form refuses a temporary address' } },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        const send = r.page.getByRole('button', { name: m('productView.sendMagicLink') });
        await r.go(`/${locale}/p/${data.slug}`, send);
        await r.type(r.page.locator('input#email'), data.temp);
        const refused = r.page.getByText(m('productView.invalidEmailDisposable'));
        await r.click(send, { act: async () => { await send.click(); await refused.waitFor({ timeout: 60_000 }); }, wide: true });
        await r.look(refused);
        await r.shot(this.shot.name, [r.page.locator('input#email'), refused, send], 34, 440);
      },
    },
    {
      say: {
        pl: 'Potem czytelniczka wpisuje swój stały adres. Nie rozwiązuje żadnych zagadek, przeglądarka robi to sama. Na skrzynkę przychodzi link.',
        en: 'Then a reader types her own permanent address. She solves no puzzles, her browser does that by itself. A link arrives in her inbox.',
      },
      async run(r, { data, m }) {
        await r.type(r.page.locator('input#email'), data.reader);
        const send = r.page.getByRole('button', { name: m('productView.sendMagicLink') });
        const sent = r.page.getByText(m('productView.checkEmailForMagicLink'));
        await r.click(send, { act: async () => { await send.click(); await sent.waitFor({ timeout: 60_000 }); }, wide: true });
        await r.look(sent);
      },
    },
    {
      say: {
        pl: 'Czytelniczka klika link z wiadomości i otwiera poradnik. Hasła nie wymyśla. Kto nie kliknie w link, dostępu nie dostanie.',
        en: 'She clicks the link in the email and opens the guide. No password to make up. Whoever does not click gets no access.',
      },
      shot: { name: 'krok-3-poradnik', alt: { pl: 'Otwarty poradnik po kliknięciu linku z wiadomości', en: 'The open guide after clicking the link in the message' } },
      async run(r, { data, m }) {
        // The stack of the film has its own mailbox; the helper reads the address when it is imported.
        process.env.MAILPIT_URL = 'http://127.0.0.1:45624';
        const { waitForEmail, extractMagicLink, openMagicLink } = await import('../../admin-panel/tests/helpers/mailpit.ts');
        const mail = await waitForEmail(data.reader, { timeout: 60_000 });
        await openMagicLink(r.page, extractMagicLink(mail.HTML));
        const open = r.page.getByText(m('paymentStatus.openPurchase'), { exact: true });
        await r.arrive(open);
        const lesson = r.page.getByText(data.text).last();
        await r.click(open, { act: async () => { await open.click(); await lesson.waitFor({ timeout: 120_000 }); }, wide: true });
        await r.look(lesson);
        await r.shot(this.shot.name, [lesson.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')], 14, 440);
      },
    },
  ],

  close: () => stopProtected?.(),
};

/** The recording stack starts the panel with the captcha switched off; this film needs it on, so it starts its own. */
async function protectPanel() {
  if (stopProtected) return;
  const { execFileSync } = await import('node:child_process');
  const pid = execFileSync('lsof', ['-ti', 'tcp:3955', '-sTCP:LISTEN'], { encoding: 'utf8' }).trim().split('\n')[0];
  const group = execFileSync('ps', ['-o', 'pgid=', '-p', pid], { encoding: 'utf8' }).trim();
  process.kill(-Number(group));
  await new Promise((done) => setTimeout(done, 3000));
  stopProtected = await startApp({ ...process.env, NEXT_PUBLIC_TURNSTILE_TEST_MODE: 'false' });
}

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
}
