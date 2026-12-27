import { baseUrl } from '../scripts/tutorial/env.mjs';
import { phone } from './test-zakupu-przed-startem.mjs';
import { seedFiles, startPhone, payOnPhone } from './sprzedaz-wykrojow-krawieckich.mjs';
import access from './klient-zaplacil-i-nie-ma-dostepu.mjs';

const code = 'LENA20';
export default {
  data: {
    pl: { shop: 'Przerwa z Leną', name: 'Rozciąganie przy biurku', slug: 'rozciaganie', price: 15, currency: 'USD', files: ['Ćwiczenia w PDF'], links: ['Poranna rozgrzewka', 'E-book dla obserwujących', 'Plan zajęć'] },
    en: { shop: 'Take a break with Lena', name: 'Desk stretches', slug: 'stretches', price: 15, currency: 'USD', files: ['Exercises PDF'], links: ['Morning warm-up', 'E-book for followers', 'Class schedule'] },
  },
  async seed(db, data) {
    const id = await seedFiles(db, data);
    await db.from('coupons').insert({
      code, discount_type: 'percentage', discount_value: 20, allowed_product_ids: [id], is_active: true,
    }).throwOnError();
  },
  steps: [
    {
      say: {
        pl: 'Jak dać obserwującym rabat, żeby nikt nie musiał przepisywać kodu z telefonu? Lena ma w profilu trzy linki. Pod środkowym jest jej e-book z ćwiczeniami przy biurku.',
        en: 'How can I give followers a discount without making them copy a code on their phones? Lena has three links on her page. The middle one is for her book of desk stretches.',
      },
      shot: { name: 'linki', alt: { pl: 'Trzy linki Leny, w tym E-book dla obserwujących', en: 'Lena’s three links including E-book for followers' } },
      async run(r, { data, locale }) {
        // The disposable film stack shares its inbox across languages.
        process.env.MAILPIT_URL = 'http://127.0.0.1:45624';
        const { deleteAllMessages } = await import('../../admin-panel/tests/helpers/mailpit.ts');
        await deleteAllMessages();
        await startPhone(r, data.shop);
        const url = baseUrl + '/' + locale + '/p/' + data.slug + '?coupon=' + code;
        await r.page.goto('about:blank');
        await r.page.setContent(`<style>
          body{margin:24px 14px;background:#fff7e9;color:#163d38;font:17px system-ui}
          main{background:white;padding:22px;border-top:6px solid #df663f}
          h1{font: bold 27px Georgia;margin:6px 0 24px}
          a{display:block;color:inherit;padding:18px 10px;border-bottom:1px solid #ddd}
          a:nth-of-type(2){background:#174f46;color:white}
        </style><main><h1>${data.shop}</h1>
          <a href="#morning">${data.links[0]}</a><a href="${url}">${data.links[1]}</a><a href="#classes">${data.links[2]}</a></main>`);
        await r.look(r.page.getByRole('heading', { name: data.shop }));
        await r.look(r.page.getByRole('link', { name: data.links[1] }));
        await r.shot(this.shot.name, [r.page.locator('main')], 12, phone.width);
      },
    },
    {
      say: {
        pl: 'Do adresu książki Lena dopisała kod kuponu. Klikam i od razu mam dwadzieścia procent rabatu. Z piętnastu dolarów robi się dwanaście.',
        en: 'Lena added the coupon code to the end of the book’s address. One tap takes twenty percent off. Fifteen dollars becomes twelve.',
      },
      shot: { name: 'kasa', alt: { pl: 'Kasa Leny z kodem LENA20, rabatem 20% i kwotą 12 $', en: 'Checkout with LENA20 applied, 20% off and a $12 total' } },
      async run(r, { data, m }) {
        const link = r.page.getByRole('link', { name: data.links[1] });
        const applied = r.page.getByText(m('checkout.discountApplied').replace('{discount}', '20%')).first();
        const total = r.page.getByTestId('order-summary-total').last();
        await r.click(link, { wide: true, act: async () => {
          await link.click();
          await applied.waitFor({ timeout: 120_000 });
          await total.filter({ hasText: /\b12\b/ }).waitFor({ timeout: 120_000 });
        } });
        await r.look(applied.locator('..'));
        await r.look(total);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.name }).first(), applied.locator('..'), total.locator('..')], 12, phone.width);
      },
    },
    {
      say: {
        pl: 'Wpisuję adres mailowy i płacę kartą testową. Na przycisku widzę już kwotę po rabacie.',
        en: 'I enter my email and pay with a test card. The button shows the lower price.',
      },
      run: payOnPhone,
    },
    {
      say: {
        pl: 'Teraz otwieram wiadomość od sklepu i potwierdzam swój adres.',
        en: 'I open the shop’s email and confirm my address.',
      },
      run: access.steps[2].run,
    },
    {
      say: {
        pl: 'Mogę już pobrać ćwiczenia i mieć je pod ręką przy biurku.',
        en: 'Now I can download the exercises and keep them handy at my desk.',
      },
      async run(r, { locale, data, m }) {
        const download = r.page.getByRole('link', { name: m('digitalContent.download'), exact: true });
        await r.go('/' + locale + '/p/' + data.slug, download);
        await r.look(download);
      },
    },
  ],
};
