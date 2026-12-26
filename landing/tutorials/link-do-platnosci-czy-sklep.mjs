import { downloads, openPhone, pay, seedFiles } from './sprzedaz-planerow-do-druku.mjs';

export default {
  data: {
    pl: { name: 'Ćwiczenia na plecy', slug: 'plecy', currency: 'PLN', shop: 'Sklep Kuby', price: 49, note: 'Sklep Kuby. Zestaw ćwiczeń w PDF.', files: ['Ćwiczenia na plecy'] },
    en: { name: 'Back exercises', slug: 'back', currency: 'USD', shop: 'Jake’s Shop', price: 15, note: 'Jake’s Shop. Exercise guide in PDF.', files: ['Back exercises'] },
  },
  seed: seedFiles,
  steps: [
    {
      say: {
        pl: 'Czy mogę wysłać klientce jeden link na czacie, żeby sama zapłaciła i pobrała plik? Anna pyta Kubę o ćwiczenia na plecy. Kuba otwiera w Sellfie listę produktów.',
        en: 'Can I send a single link in a chat so my customer can pay and download the file herself? Anna asks Jake about his back exercises. Jake opens his product list in Sellf.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Zestaw ćwiczeń na liście produktów z przyciskiem kopiowania linku', en: 'Back exercises in the product list with the copy link button' } },
      async run(r, ctx) {
        const button = copyButton(r.page, ctx);
        await r.page.context().grantPermissions(['clipboard-write']);
        await r.go('/' + ctx.locale + '/dashboard/products', button);
        await r.page.addStyleTag({ content: 'table { zoom: .78 } html body [data-sonner-toaster] { display: block !important }' });
        await r.look(button.locator('xpath=ancestor::tr[1]').getByText(ctx.data.name, { exact: true }).first());
        await r.look(button);
        await r.shot(this.shot.name, [button.locator('xpath=ancestor::tr[1]')], 8, 520);
      },
    },
    {
      say: {
        pl: 'Przy ćwiczeniach klika Kopiuj link. Widzi potwierdzenie, że adres trafił do schowka. Teraz może go wkleić w odpowiedzi dla Anny.',
        en: 'He clicks Copy link next to the guide. A message tells him the link is on his clipboard, ready to paste into his reply to Anna.',
      },
      async run(r, ctx) {
        const button = copyButton(r.page, ctx);
        const toast = r.page.getByText(ctx.m('admin.products.linkCopied'), { exact: true }).first();
        await r.click(button, { wide: true, act: async () => { await button.click(); await toast.waitFor(); await toast.hover(); } });
        await r.look(toast);
      },
    },
    {
      say: {
        pl: 'Anna otwiera link na telefonie. Widzi zestaw za czterdzieści dziewięć złotych. Płaci kartą i dostaje wiadomość na swój adres mailowy.',
        en: 'Anna opens the link on her phone. The guide costs fifteen dollars. She pays by card and gets an email.',
      },
      async run(r, ctx) {
        await hideEmptyFrame(r.page);
        await openPhone(r, ctx);
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
        await pay(r, ctx);
      },
    },
    {
      say: {
        pl: 'Potwierdza adres i klika Pobierz. Za miesiąc może wrócić po ten sam plik. Kuba nie musi wysyłać jej załącznika.',
        en: 'She confirms her email and taps Download. A month later she can come back for another copy without asking Jake to resend it.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Ćwiczenia na plecy z przyciskiem Pobierz', en: 'Back exercises with a Download button' } },
      run: downloads,
    },
  ],
};

function copyButton(page, { data, m }) {
  return page.getByRole('button', { name: m('admin.products.copyLinkLabel').replace('{name}', data.name), exact: true });
}

async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
}
