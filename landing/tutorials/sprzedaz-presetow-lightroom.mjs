import { asPhone, phone } from './test-zakupu-przed-startem.mjs';
import { nameShop, prepareCheckout, payByCard } from './alternatywa-dla-clickfunnels.mjs';

const slug = 'autumn-presets';
const mobile = 'https://drive.google.com/file/d/autumnMobile/view';

export default {
  data: {
    pl: { shop: 'Zdjęcia Neli', name: 'Jesień w górach', price: 49, currency: 'PLN', note: 'Zdjęcia Neli. Osiem presetów.', files: ['Na telefon', 'Na komputer', 'Jak wczytać preset'], buyer: 'Anna Nowak', email: 'anna@example.com' },
    en: { shop: 'Nell’s Photos', name: 'Autumn in the Mountains', price: 12, currency: 'USD', note: 'Nell’s Photos. Eight presets.', files: ['For your phone', 'For desktop', 'How to import a preset'], buyer: 'Kate Smith', email: 'kate@example.com' },
  },
  async seed(db, data) {
    await nameShop(db, data);
    const configs = [
      { download_url: mobile, file_name: 'Autumn.dng' },
      { download_url: 'https://drive.google.com/file/d/autumnDesktop/view', file_name: 'Autumn.xmp' },
      { embed_url: 'https://youtu.be/AutumnDemo1' },
    ];
    const { error } = await db.from('products').insert({
      name: data.name, slug, description: data.note, price: data.price, currency: data.currency,
      is_active: true, content_delivery_type: 'content',
      content_config: { content_items: data.files.map((title, order) => ({
        id: 'autumn-' + order, title, order, is_active: true,
        type: order === 2 ? 'video_embed' : 'download_link', config: configs[order],
      })) },
    });
    if (error) throw error;
  },
  steps: [
    {
      say: {
        pl: 'Jak sprzedać presety, żeby klientka od razu wiedziała, co pobrać na telefon? Nela otwiera swój zestaw Jesień w górach.',
        en: 'How do I sell presets so buyers know which file to download on a phone? Nell opens her pack called Autumn in the Mountains.',
      },
      async run(r, { data, locale, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go('/' + locale + '/dashboard/products', edit);
        await r.click(edit, { wide: true });
        await r.page.addStyleTag({ content: '.sf-modal-overlay > div > div { zoom:.7; height:128vh!important; max-height:none!important }' });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.delivery.title') }).first(), { wide: true });
      },
    },
    {
      say: {
        pl: 'Tu jest plik na telefon, tu drugi na komputer. A pod nimi krótkie nagranie. Nela pokazuje w nim, jak wczytać preset.',
        en: 'Here’s the file for a phone and another for a computer. Underneath, Nell adds a short video showing how to import the preset.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Dwa pliki i instrukcja w edycji produktu Neli', en: 'Two files and a video guide in Nell’s product editor' } },
      async run(r) {
        const items = r.page.getByTestId('content-item');
        await items.nth(2).waitFor();
        await r.look(items.nth(0));
        await r.look(items.nth(1));
        await r.look(items.nth(2));
        await r.shot(this.shot.name, [items.first(), items.nth(2)], 8);
      },
    },
    {
      say: {
        pl: 'Anna kupuje zestaw na telefonie za czterdzieści dziewięć złotych. Płacę kartą testową. Po zakupie Anna dostaje na maila link do logowania.',
        en: 'Kate buys the pack on her phone for twelve dollars. I’m paying with a test card. Kate gets a sign-in link by email.',
      },
      async run(r, ctx) {
        await prepareCheckout(r.page, ctx.data.shop);
        await asPhone(r);
        await r.go('/' + ctx.locale + '/p/' + slug, r.page.getByPlaceholder('you@example.com').first());
        await payByCard(r, ctx, r.page.getByText(ctx.m('paymentStatus.magicLinkSent')));
      },
    },
    {
      say: {
        pl: 'Po otwarciu linku ma wszystko na jednej stronie. Może obejrzeć instrukcję i od razu pobrać pierwszy plik. Po drugi wróci, kiedy usiądzie przy komputerze.',
        en: 'She follows the link and finds everything on one page. She can watch the guide and download the first file now. The other file can wait until she gets home.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Materiały po zakupie z osobnym przyciskiem pobierania na telefon', en: 'Purchased materials with a separate download for phones' } },
      async run(r, { locale, data, m }) {
        await signInBuyer(r, data.email);
        const titles = data.files.map((name) => r.page.getByText(name, { exact: true }).first());
        await r.go('/' + locale + '/p/' + slug, titles[0]);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        const link = r.page.getByRole('link', { name: m('digitalContent.download'), exact: true }).first();
        const cards = titles.slice(0, 2).map((title) => title.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]'));
        await r.shot(this.shot.name, cards, 10, phone.width);
        await r.look(titles[2]);
        // The example Drive URL serves a local prop, never a customer's file.
        const context = r.page.context();
        await context.route(mobile, (route) => route.fulfill({
          contentType: 'application/octet-stream', headers: { 'Content-Disposition': 'attachment; filename="Autumn.dng"' },
          body: 'Tutorial download fixture',
        }));
        await r.click(link);
        await context.unroute(mobile);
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
  await r.page.context().clearCookies({ name: /^sb-/ });
  await setAuthSession(r.page, email, password);
}
