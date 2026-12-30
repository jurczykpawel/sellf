/** Film and pictures of the post: a leaked license key revoked, a new one issued by hand, the mail on the buyer's phone. */
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';
import { buy } from './skad-przychodza-kupujacy.mjs';

export default {
  data: {
    pl: { slug: 'wtyczka-rezerwacji-ewy', name: 'Wtyczka do rezerwacji', price: 199, currency: 'PLN', vat: 23, shop: 'Sklep Marcina', buyer: ['ewa@example.com', 'Ewa Kowalska'] },
    en: { slug: 'booking-plugin-emma', name: 'Booking plugin', price: 49, currency: 'USD', shop: 'Martin’s Plugins', buyer: ['emma@example.com', 'Emma Smith'] },
  },

  async seed(db, { slug, name, price, currency, vat, shop }) {
    const named = await db.from('shop_config').update({ shop_name: shop, supabase_buyer_emails: true }).not('id', 'is', null);
    if (named.error) throw named.error;
    // A key is signed with the seller's signing key, so the product has to belong to the owner.
    const { data: seller, error } = await db.rpc('find_user_id_by_email', { p_email: 'marta@example.com' });
    if (error || !seller) throw error ?? new Error('no owner account');
    const content_config = { content_items: [{ id: 'file', type: 'download_link', title: name, order: 0, is_active: true, config: { download_url: 'https://drive.google.com/file/d/1aB2c3D4e5/view', file_name: 'plugin.zip' } }] };
    const added = await db.from('products').insert({ name, slug, price, currency, description: shop, is_active: true, content_delivery_type: 'content', content_config,
      seller_id: seller, issue_license_on_purchase: true, license_tier: 'pro', license_duration_days: 365, ...(vat ? { vat_rate: vat } : {}) });
    if (added.error) throw added.error;
  },

  steps: [
    {
      say: {
        pl: 'Marcin dostaje wiadomość, że klucz Ewy widać w poście na forum. Otwiera Licencje i w polu Szukaj po emailu wpisuje jej adres.',
        en: 'Martin hears that Emma’s key is visible in a forum post. He opens Licenses and types her address into Search email.',
      },
      shot: { name: 'szukaj', alt: { pl: 'Lista licencji znaleziona po adresie Ewy, z przyciskiem cofania', en: 'The license list found by Emma’s email, with the revoke button' } },
      async run(r, { locale, data, m, signIn }) {
        await r.page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
        // Off camera: the shop's signing key, then Emma's purchase and her account.
        await r.page.goto(`/${locale}/dashboard/settings?tab=license`, { timeout: 180_000 });
        const generate = r.page.getByRole('button', { name: m('settings.licenseKeys.generate'), exact: true });
        await waitForHydration(generate);
        await generate.click();
        await r.page.getByText(m('settings.licenseKeys.kid'), { exact: true }).waitFor({ timeout: 60_000 });
        await r.page.context().clearCookies({ name: /^sb-/ });
        await buy(r.page, `/${locale}/p/${data.slug}`, m, ...data.buyer);
        await asBuyer(r, data.buyer[0], `/${locale}/p/${data.slug}`, m);
        await signIn();
        const search = r.page.getByLabel(m('settings.issuedLicenses.search'));
        await r.go(`/${locale}/dashboard/licenses`, search);
        await r.type(search, data.buyer[0]);
        const table = r.page.locator('table');
        await r.page.getByText(m('settings.issuedLicenses.total').replace('{count}', '1')).waitFor({ timeout: 60_000 });
        await r.look(table);
        await r.shot(this.shot.name, [search.locator('..'), table], 10, 1100);
      },
    },
    {
      say: {
        pl: 'Klika Cofnij licencję i potwierdza. Stara licencja ma teraz stan Cofnięta, a zakup Ewy zostaje bez zmian.',
        en: 'He clicks Revoke license and confirms. The old license now shows Revoked, and Emma’s purchase stays as it was.',
      },
      async run(r, { locale, data, m, signIn }) {
        const revoke = r.page.getByRole('button', { name: m('settings.issuedLicenses.revoke'), exact: true });
        const revoked = r.page.locator('tbody').getByText(m('settings.issuedLicenses.revokedStatus'), { exact: true });
        r.page.once('dialog', (dialog) => dialog.accept());
        await r.click(revoke, { act: async () => { await revoke.click(); await revoked.waitFor({ timeout: 60_000 }); }, wide: true });
        await r.look(revoked);
        console.log('MEASURE after revoke:', await asBuyer(r, data.buyer[0], `/${locale}/p/${data.slug}`, m));
      },
    },
    {
      say: {
        pl: 'Potem w sekcji Wystaw licencję ręcznie wybiera wtyczkę, wpisuje adres Ewy i klika Wystaw licencję.',
        en: 'Then, under Issue a license manually, he picks the plugin, types Emma’s address and clicks Issue license.',
      },
      shot: { name: 'nowy-klucz', alt: { pl: 'Formularz ręcznej licencji z wybraną wtyczką i adresem Ewy', en: 'The manual license form with the plugin and Emma’s address' } },
      async run(r, { data, m }) {
        const { deleteAllMessages } = await mailbox();
        await deleteAllMessages();
        const email = r.page.locator('#license-email');
        await r.type(email, data.buyer[0]);
        const form = r.page.locator('form[data-tour="licenses-issue"]');
        await r.shot(this.shot.name, [form], 4, 1000);
        const issue = r.page.getByRole('button', { name: m('settings.issuedLicenses.issue'), exact: true });
        r.page.once('dialog', (dialog) => dialog.accept());
        const added = r.page.locator('tbody').getByText(m('settings.issuedLicenses.manual'), { exact: true });
        await r.click(issue, { act: async () => { await issue.click(); await added.waitFor({ timeout: 120_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Ewa otwiera na telefonie mail z nowym kluczem. Kopiuje go i wkleja we wtyczce. Nie kupuje niczego drugi raz i o nic nie musi pytać.',
        en: 'Emma opens the email with the new key on her phone, copies it and pastes it into the plugin. She buys nothing twice and has nothing to ask.',
      },
      shot: { name: 'mail', alt: { pl: 'Mail z nowym kluczem licencyjnym na telefonie Ewy', en: 'The email with the new license key on Emma’s phone' } },
      async run(r, { locale, data }) {
        const { waitForEmail } = await mailbox();
        const mail = await waitForEmail(data.buyer[0], { timeout: 90_000 });
        const [to, subject] = locale === 'pl' ? ['Do', 'Temat'] : ['To', 'Subject'];
        await r.page.goto('about:blank');
        await r.page.setContent(`<meta charset="utf-8"><body style="margin:0;background:#e5e7eb"><main style="max-width:390px;margin:auto;background:#fff;color:#111"><div style="font:15px system-ui;padding:12px 16px">${data.shop}<br>${to}: ${data.buyer[0]}<br><b>${subject}: ${mail.Subject}</b></div><div style="overflow-wrap:anywhere">${mail.HTML}</div></main>`);
        // Only the start of the key is shown, and the footer of a local stack carries its own address.
        await r.page.evaluate(() => {
          [...document.querySelectorAll('p')].find((p) => p.textContent.includes('©'))?.closest('tr').remove();
          const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let node; (node = walk.nextNode()); ) node.data = node.data.replace(/([A-Za-z0-9_-]{24})[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]+/g, '$1…');
        });
        const main = r.page.locator('main');
        await r.look(r.page.getByText(/[A-Za-z0-9_-]{24}…/).first());
        await r.shot(this.shot.name, [main], 0, 390);
      },
    },
    {
      say: {
        pl: 'U Marcina Ewa ma dwie licencje: Cofnięta i Aktywna. Zakup i dostęp do wtyczki zostają, a stary klucz z forum jest już cofnięty.',
        en: 'For Martin, Emma now has two licenses: Revoked and Active. Her purchase and access to the plugin stay, and the old key from the forum is revoked.',
      },
      shot: { name: 'dwa-klucze', alt: { pl: 'Dwie licencje Ewy: stara cofnięta i nowa aktywna', en: 'Emma’s two licenses: the old one revoked and the new one active' } },
      async run(r, { locale, data, m, signIn }) {
        console.log('MEASURE after new key:', await asBuyer(r, data.buyer[0], `/${locale}/p/${data.slug}`, m));
        await signIn();
        const search = r.page.getByLabel(m('settings.issuedLicenses.search'));
        await r.go(`/${locale}/dashboard/licenses?q=${encodeURIComponent(data.buyer[0])}`, search);
        const table = r.page.locator('table');
        await r.page.getByText(m('settings.issuedLicenses.total').replace('{count}', '2')).waitFor({ timeout: 60_000 });
        await r.look(table);
        await r.shot(this.shot.name, [table], 10, 1100);
      },
    },
  ],
};

async function mailbox() {
  process.env.MAILPIT_URL = 'http://127.0.0.1:45624';
  return import('../../admin-panel/tests/helpers/mailpit.ts');
}

/** What the signed-in buyer finds on the product page, read in a window of their own so the film does not move. */
async function asBuyer(r, email, path, m) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  const window = await r.page.context().browser().newContext({ baseURL: new URL(r.page.url()).origin });
  const page = await window.newPage();
  await setAuthSession(page, email, password);
  await page.goto(path, { timeout: 180_000 });
  const badge = page.locator('[data-license-status]');
  await badge.waitFor({ timeout: 120_000 });
  const seen = { status: await badge.getAttribute('data-license-status'), download: await page.getByText('plugin.zip').count(), keyShown: await page.getByRole('button', { name: m('productView.licenseCopy'), exact: true }).count() };
  await window.close();
  return JSON.stringify(seen);
}
