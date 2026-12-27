import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';
import { asPhone, phone } from './test-zakupu-przed-startem.mjs';
import { showPayment } from './skad-przychodza-kupujacy.mjs';
import { maskStripePage, seedProduct, signInBuyer } from './sprzedaz-planow-treningowych.mjs';

const slug = 'night-train';
const email = 'anna@example.com';
const cover = 'https://example.com/night-train.svg';
const files = ['Album, MP3', 'Album, FLAC'];
let desktop;

export default {
  data: {
    pl: { name: 'Nocny pociąg', fileName: 'nocny-pociag', shop: 'Muzyka Igora', currency: 'PLN', price: 40, chosen: 60, note: 'Muzyka Igora. Album od 40 zł. MP3 i FLAC.' },
    en: { name: 'Night Train', fileName: 'night-train', shop: 'Owen’s Music', currency: 'USD', price: 10, chosen: 15, note: 'Owen’s Music. Album from $10. MP3 and FLAC.' },
  },
  async seed(db, { name, fileName, shop, currency, price, chosen, note }) {
    const content_items = files.map((title, order) => ({
      id: 'album-' + order, type: 'download_link', title, order, is_active: true,
      config: { download_url: 'https://drive.google.com/file/d/1aB2c3D4e5' + order + '/view', file_name: fileName + (order ? '.flac' : '.mp3') },
    }));
    await seedProduct(db, shop, currency, {
      name, slug, price, description: note, image_url: cover, content_config: { content_items },
      allow_custom_price: true, custom_price_min: price, show_price_presets: true, custom_price_presets: [price, chosen, price * 2],
    });
  },
  steps: [
    {
      say: {
        pl: 'Jak sprzedać album za czterdzieści złotych i pozwolić słuchaczom zapłacić więcej? Igor wystawia Nocny pociąg w swoim sklepie. Anna otwiera stronę na telefonie.',
        en: 'How do I sell an album for ten dollars and let fans pay more if they want to? Owen puts Night Train up for sale. Anna opens his store on her phone.',
      },
      async run(r, { locale, data, m }) {
        desktop = await asPhone(r);
        await r.page.context().clearCookies({ name: /^sb-/ });
        await maskStripePage(r.page);
        await r.page.route(cover, route => route.fulfill({
          contentType: 'image/svg+xml',
          body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">
            <rect width="640" height="360" fill="#121936"/><circle cx="490" cy="122" r="77" fill="#ffce87"/>
            <path fill="#374775" d="M0 220L144 142L254 210L396 127L508 213L640 130V360H0Z"/>
            <path fill="#0b1027" d="M0 190L220 225L365 185L640 248V360H0Z"/>
            <path fill="#ee654f" d="M0 218H410Q443 218 491 278H0Z"/>
            <path stroke="#ffe8aa" stroke-width="23" stroke-dasharray="34 14" d="M0 242H430"/>
            <path stroke="#8095bc" stroke-width="4" d="M0 287H640M0 301H640"/>
            <text x="34" y="88" font-family="Georgia,serif" font-size="46" fill="#fff1cd">${data.name}</text>
          </svg>`,
        }));
        const title = r.page.getByRole('heading', { name: data.name, exact: true }).first();
        await r.go('/' + locale + '/p/' + slug, title);
        await waitForHydration(r.page.getByPlaceholder('you@example.com').first());
        // On a phone the Polish symbol breaks in the middle of "zł"; remove once the preset buttons keep their amount on one line.
        await r.page.addStyleTag({ content: 'button.px-4.py-2.text-sm { white-space: nowrap; padding-inline: 12px }' });
        await r.look(title);
        await r.look(r.page.getByRole('heading', { name: m('checkout.customPrice.title') }).locator('..'));
      },
    },
    {
      say: {
        pl: 'Może zapłacić czterdzieści, sześćdziesiąt albo osiemdziesiąt złotych. Może też wpisać własną kwotę. Wybiera środkowy przycisk i płaci kartą.',
        en: 'She can pay ten, fifteen or twenty dollars, or enter her own amount. She taps the middle button and pays by card.',
      },
      shot: { name: 'kwota', alt: { pl: 'Trzy kwoty do wyboru, Anna wybiera 60 zł', en: 'Three suggested amounts with $15 selected' } },
      async run(r, { locale, data, m }) {
        const block = r.page.getByRole('heading', { name: m('checkout.customPrice.title') }).locator('..');
        await r.click(block.getByRole('button').filter({ hasText: String(data.chosen) }), { wide: true });
        await r.shot(this.shot.name, [block], 12, phone.width);
        // Keep this checkout open so the chosen amount survives.
        await r.page.getByPlaceholder('you@example.com').first().fill(email);
        await r.page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(locale === 'pl' ? 'Anna Nowak' : 'Anna Smith');
        const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const pay = r.page.getByRole('button', { name: new RegExp('^' + m('checkout.payButton').split(' ')[0]) });
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(pay, { wide: true, act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); } });
      },
    },
    {
      say: {
        pl: 'Po zakupie potwierdza adres mailowy i ma do pobrania dwie wersje tej samej płyty. Na telefon bierze mniejszy plik, a na komputer może pobrać album bez straty jakości.',
        en: 'After confirming her email, she gets both versions of the record. She can download the smaller file on her phone and the lossless version on her computer.',
      },
      shot: { name: 'pliki', alt: { pl: 'Album, MP3 i Album, FLAC do pobrania', en: 'Album, MP3 and Album, FLAC downloads' } },
      async run(r, { locale, m }) {
        await signInBuyer(r, email);
        const download = r.page.getByText(m('digitalContent.download'), { exact: true });
        const cards = files.map(title => r.page.getByText(title, { exact: true }).locator('../..').filter({ has: download }).first());
        await r.go('/' + locale + '/p/' + slug, cards[0]);
        await cards[1].waitFor();
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, cards, 10, phone.width);
        for (const card of cards) await r.look(card);
      },
    },
    {
      say: {
        pl: 'Igor otwiera Płatności na komputerze. Przy adresie Anny widzi sześćdziesiąt złotych. Dostał za album o dwadzieścia złotych więcej, niż zaproponował.',
        en: 'Owen opens Payments on his computer. Next to Anna’s email he sees fifteen dollars. That’s five more than his asking price.',
      },
      shot: { name: 'wplata', alt: { pl: 'Wpłata 60 zł i e-mail Anny w Płatnościach', en: 'Anna’s email and $15 payment in Payments' } },
      async run(r, { locale, data, signIn }) {
        await desktop();
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const row = await showPayment(r, locale, email);
        const amount = row.locator('td').filter({ hasText: new RegExp('(?:^|[^0-9])' + data.chosen + '[.,]00') }).first();
        await amount.waitFor();
        await r.look(amount);
        await r.shot(this.shot.name, [row.getByText(email, { exact: true }).first(), amount], 18, 800);
      },
    },
  ],
};
