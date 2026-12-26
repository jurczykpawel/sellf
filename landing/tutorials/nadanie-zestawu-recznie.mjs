/** Film and pictures of the post: a bundle granted by hand, the customer's courses, and how to take it back. */
const slug = 'sewing-bundle';

export default {
  data: {
    pl: { buyer: 'kasia@example.com', currency: 'PLN', price: 249, name: 'Zestaw: trzy kursy szycia', courses: [['Szycie: pierwsze kroki', '🧵'], ['Torba z lnu', '👜'], ['Fartuch kuchenny', '🧑‍🍳']] },
    en: { buyer: 'kate@example.com', currency: 'USD', price: 59, name: 'Bundle: three sewing courses', courses: [['Sewing: first steps', '🧵'], ['A linen bag', '👜'], ['A kitchen apron', '🧑‍🍳']] },
  },

  async seed(db, { buyer, currency, price, name, courses }) {
    const base = { currency, is_active: true, vat_rate: 23 };
    const parts = await db.from('products').insert(courses.map(([title, icon], i) => ({ ...base, name: title, slug: `course-${i + 1}`, price: 99, description: title, icon }))).select('id,slug');
    if (parts.error) throw parts.error;
    const bundle = await db.from('products').insert({ ...base, name, slug, price, description: name, icon: '🎁', is_bundle: true }).select('id').single();
    if (bundle.error) throw bundle.error;
    const items = parts.data.sort((a, b) => a.slug.localeCompare(b.slug)).map((part, i) => ({ bundle_product_id: bundle.data.id, component_product_id: part.id, display_order: i }));
    const linked = await db.from('bundle_items').insert(items);
    if (linked.error) throw linked.error;
    // She has asked for a sign-in link once, so the shop knows the address.
    const user = await db.auth.admin.createUser({ email: buyer, email_confirm: true });
    if (user.error) throw user.error;
  },

  steps: [
    {
      say: {
        pl: 'Klientka zapłaciła za zestaw gotówką na targach. Jak dać jej dostęp? Ewa otwiera Użytkowników, przy jej adresie klika Zarządzaj dostępem, wybiera zestaw trzech kursów i przyznaje dostęp na stałe.',
        en: 'A customer paid for the bundle in cash at a fair. How do you give them access? Emma opens Users, clicks Manage Access next to their email, picks the bundle of three courses and grants permanent access.',
      },
      shot: { name: 'krok-1-nadanie', alt: { pl: 'Okno dostępu z wybranym zestawem, stałym dostępem i przyciskiem Przyznaj dostęp', en: 'The access window with the bundle picked, permanent access and the Grant Access button' } },
      async run(r, { locale, data, m }) {
        const manage = r.page.getByRole('button', { name: m('admin.users.manageAccessLabel').replace('{email}', data.buyer) });
        await r.go(`/${locale}/dashboard/users`, manage);
        await r.click(manage, { wide: true });
        const add = r.page.getByRole('button', { name: m('admin.users.accessModal.addNewAccess') });
        await r.click(add, { wide: true });
        const select = r.page.locator('#product-select');
        const value = await select.locator('option', { hasText: data.name }).getAttribute('value');
        await r.select(select, value);
        const permanent = r.page.getByRole('button', { name: m('admin.users.accessModal.permanent'), exact: true });
        await r.click(permanent);
        const grant = r.page.getByRole('button', { name: m('admin.users.accessModal.grantAccess'), exact: true });
        await r.shot(this.shot.name, [select.locator('xpath=..'), grant], 12, 440);
        const given = r.page.getByRole('heading', { name: data.courses[2][0], exact: true });
        await r.click(grant, { act: async () => { await grant.click(); await given.waitFor({ timeout: 60_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Klientka loguje się w sklepie i otwiera Moje produkty. Ma tam zestaw i wszystkie trzy kursy szycia, więc może od razu usiąść do maszyny i zacząć od pierwszej lekcji.',
        en: 'The customer signs in to the shop and opens My Products. The bundle and all three sewing courses are there, ready to start.',
      },
      shot: { name: 'krok-2-moje-produkty', alt: { pl: 'Moje produkty klientki: zestaw i trzy kursy szycia', en: 'The customer’s My Products page: the bundle and three sewing courses' } },
      async run(r, { locale, data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signInBuyer(r, data.buyer);
        const titles = [data.name, ...data.courses.map(([title]) => title)].map((title) => r.page.getByRole('heading', { name: title, exact: true }));
        await r.go(`/${locale}/my-products`, titles[0]);
        for (const title of titles.slice(1)) await r.look(title);
        await r.shot(this.shot.name, titles.map((title) => title.locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]')), 8, 800);
      },
    },
    {
      say: {
        pl: 'Gdyby Ewa się pomyliła, w tym samym oknie klika Usuń przy zestawie. O dostępie pisze do klientki sama, a paragon lub fakturę za gotówkę wystawia jej osobno, poza sklepem.',
        en: 'If Emma made a mistake, she clicks Remove next to the bundle in the same window. She writes to the customer herself and issues the cash receipt separately.',
      },
      shot: { name: 'krok-3-cofniecie', alt: { pl: 'Obecny dostęp klientki z przyciskiem Usuń przy zestawie', en: 'The customer’s current access with the Remove button on the bundle' } },
      async run(r, { locale, data, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const manage = r.page.getByRole('button', { name: m('admin.users.manageAccessLabel').replace('{email}', data.buyer) });
        await r.go(`/${locale}/dashboard/users`, manage);
        await r.click(manage, { wide: true });
        const title = r.page.getByRole('dialog').getByRole('heading', { name: data.name, exact: true });
        const card = title.locator('xpath=ancestor::div[contains(@class,"group")][1]');
        const remove = card.getByRole('button', { name: m('admin.users.accessModal.remove') });
        await r.look(card);
        await r.click(remove, { act: () => remove.hover() });
        await r.shot(this.shot.name, [card], 10, 440);
      },
    },
  ],
};

/** The customer's account has no password; the film gives it one instead of opening the mail. */
async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await setAuthSession(r.page, email, password);
}
