import { useSupabaseBuyerEmails as enableSupabaseBuyerEmails } from '../../helpers/buyer-email-setting';
enableSupabaseBuyerEmails();
/** Render actual Supabase auth emails through the local Mailpit stack. */
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { purchaseEventMail } from '@/lib/events/mail';
import { allowMailToAddress } from '@/lib/auth/magic-link/address-limit';
import { deliverMagicLink } from '@/lib/auth/magic-link/deliver';
import { operateTransfer } from '@/lib/orders/bank-transfer-admin';
import { paidNoticeCandidates } from '@/lib/orders/bank-transfer-service';
import { sendOrderNotice } from '@/lib/orders/transfer-mail';
import recordedPurchase from '../../fixtures/stripe/initial-subscription-purchase.json';
import { waitForEmail, searchMessages, extractMagicLink } from '../../helpers/mailpit';
import { getTestDatabaseContainer } from '../../helpers/database-container';

/** Text of every table row as the buyer reads it: cells joined by one space. */
function visibleRows(html: string): string[] {
  return [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(row => [...row[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)]
    .map(cell => cell[1].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ')).filter(Boolean);
}

it.each(['pl', 'en'])('renders confirmation and magic link purchase details in %s', async locale => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  for (const confirmed of [false, true]) {
    const email = `mail-${locale}-${confirmed}-${crypto.randomUUID()}@example.com`;
    let id: string | undefined;
    try {
      if (confirmed) {
        const result = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { locale: 'pl', purchase_product: 'Previous product' } });
        expect(result.error).toBeNull(); id = result.data.user!.id;
      }
      const data = { locale, event_date: locale === 'pl' ? '10 gru 2026, 18:00 (Europe/Warsaw)' : '10 Dec 2026, 18:00 (Europe/Warsaw)',
        event_online_url: 'https://example.com/online', purchase_product: 'Mail workshop', purchase_amount: '67 PLN',
        transfer: { holder: 'Workshop Shop', account: 'PL61 1090 1014 0000 0712 1981 2874', bank: 'Test bank', title: 'Order 97', amount: '67 PLN', due: locale === 'pl' ? '10 grudnia 2026' : '10 December 2026' } };
      const result = await deliverMagicLink({ email, shouldCreateUser: true,
        redirectTo: `${process.env.SITE_URL}/auth/callback?flow=login`, data });
      expect(result).toEqual({ ok: true });
      const mail = await waitForEmail(email);
      expect(mail.Subject.replace(/ \([^()]*\)$/, "")).toBe(locale === 'en' ? 'Thank you for your purchase: Mail workshop' : 'Dziękujemy za zakup: Mail workshop');
      const html = mail.HTML!;
      for (const value of [data.event_date, data.event_online_url, data.purchase_product, data.purchase_amount]) expect(html).toContain(value);
      expect(visibleRows(html)).toEqual(expect.arrayContaining(locale === 'pl'
        ? ['Odbiorca Workshop Shop', 'Numer konta PL61 1090 1014 0000 0712 1981 2874', 'Bank Test bank', 'Tytuł Order 97', 'Kwota 67 PLN', 'Termin 10 grudnia 2026']
        : ['Recipient Workshop Shop', 'Account number PL61 1090 1014 0000 0712 1981 2874', 'Bank Test bank', 'Reference Order 97', 'Amount 67 PLN', 'Due date 10 December 2026']));
      expect(html).not.toContain('transfer_text');
      expect(html).toContain(locale === 'pl' ? 'Dołącz online' : 'Join online');
      expect(html).not.toContain('Previous product');
      expect(html).toContain(confirmed ? 'type=magiclink' : 'type=signup');
      expect(html).not.toContain('{{');
    } finally {
      if (!id) id = (await db.auth.admin.listUsers({ perPage: 1000 })).data.users.find(user => user.email === email)?.id;
      if (id) await db.auth.admin.deleteUser(id);
    }
  }
});

// Supabase Auth escapes HTML characters in the subject as it does in the body; the subject is not
// HTML, so the buyer would read the entity. Each of those characters arrives as its look-alike, quotes
// as an opening and closing pair (R pkt 8).
it.each(['pl', 'en'])('shows a product name with special characters in the %s subject as typed', async locale => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const name = `Pakiet A&B+C 'Żółć' "Łódź" <1>`;
  const shown = 'Pakiet A＆B＋C ‘Żółć’ “Łódź” ‹1›';
  for (const [confirmed, purchase] of [[false, true], [true, true], [true, false]]) {
    const email = `subject-${locale}-${confirmed}-${purchase}-${crypto.randomUUID()}@example.com`;
    let id: string | undefined;
    try {
      if (confirmed) {
        const result = await db.auth.admin.createUser({ email, email_confirm: true });
        expect(result.error).toBeNull(); id = result.data.user!.id;
      }
      const data = { locale, purchase_product: name, ...(purchase ? { purchase_amount: '67 PLN' } : {}) };
      expect(await deliverMagicLink({ email, shouldCreateUser: true, redirectTo: `${process.env.SITE_URL}/auth/callback?flow=login`, data })).toEqual({ ok: true });
      const mail = await waitForEmail(email);
      const title = purchase ? (locale === 'en' ? 'Thank you for your purchase' : 'Dziękujemy za zakup') : (locale === 'en' ? 'Your sign-in link' : 'Twój link do logowania');
      expect(mail.Subject.replace(/ \([^()]*\)$/, "")).toBe(`${title}: ${shown}`);
      expect(mail.HTML).toContain('Pakiet A&amp;B&#43;C &#39;Żółć&#39; &#34;Łódź&#34; &lt;1&gt;');
    } finally {
      if (!id) id = (await db.auth.admin.listUsers({ perPage: 1000 })).data.users.find(user => user.email === email)?.id;
      if (id) await db.auth.admin.deleteUser(id);
    }
  }
});

it('delivers labeled transfer instructions with a Polish due date and purchase amount @J231', async () => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const email = `transfer-mail-${crypto.randomUUID()}@example.com`;
  const { data: product, error } = await db.from('products').insert({ name: 'Transfer workshop', slug: `transfer-${crypto.randomUUID()}`, price: 123, currency: 'PLN' }).select('id').single();
  expect(error).toBeNull();
  const pid = product!.id;
  try {
    const { data: tx, error: txError } = await db.from('payment_transactions').insert({ product_id: pid,
      customer_email: email, amount: 12300, currency: 'PLN', status: 'awaiting_payment', payment_provider: 'bank_transfer', pricing_snapshot_version: 1,
      payment_due_at: '2026-12-10T00:00:00Z', metadata: { access_on_placement: true, locale: 'pl' },
      transfer_details: { holder: 'Workshop Shop', account: 'PL61109010140000071219812874', bank: 'Test bank', title: 'Zamówienie 97' },
    }).select('id').single();
    expect(txError).toBeNull();
    await sendOrderNotice(db, tx!.id, 'placed');
    const mail = await waitForEmail(email);
    expect(mail.Subject).toBe('Dane do przelewu za zamówienie: Transfer workshop');
    expect(mail.HTML).toContain('Transfer workshop');
    const rows = visibleRows(mail.HTML!);
    expect(rows).toEqual(expect.arrayContaining(['Odbiorca Workshop Shop', 'Numer konta PL61 1090 1014 0000 0712 1981 2874', 'Bank Test bank', 'Tytuł Zamówienie 97', 'Termin 10 grudnia 2026 01:00 CET']));
    expect(rows.some(row => /^Kwota 123/.test(row))).toBe(true);
    expect(mail.HTML).not.toContain('PL61109010140000071219812874');
    expect(mail.HTML).not.toContain('2026-12-10');
  } finally {
    const user = (await db.auth.admin.listUsers({ perPage: 1000 })).data.users.find(u => u.email === email);
    if (user) await db.auth.admin.deleteUser(user.id);
    await db.from('payment_transactions').delete().eq('product_id', pid);
    await db.from('products').delete().eq('id', pid);
  }
});

it.each([['reminder', 'Przypomnienie o płatności', 'zapłać online na stronie zamówienia'], ['cancelled', 'Zamówienie anulowane', 'Zmiana terminu warsztatu']] as const)(
  'delivers the %s notice with the signed order link to a new address', async (notice, heading, text) => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const email = `notice-${notice}-${crypto.randomUUID()}@example.com`;
  const { data: product } = await db.from('products').insert({ name: 'Reminder workshop', slug: `notice-${crypto.randomUUID()}`, price: 123, currency: 'PLN' }).select('id').single();
  const pid = product!.id;
  try {
    const { data: tx, error } = await db.from('payment_transactions').insert({ product_id: pid, customer_email: email, amount: 12300, currency: 'PLN',
      status: notice === 'reminder' ? 'awaiting_payment' : 'cancelled', cancel_reason: notice === 'cancelled' ? 'admin' : null, cancel_note: notice === 'cancelled' ? 'Zmiana terminu warsztatu' : null,
      payment_provider: 'bank_transfer', pricing_snapshot_version: 1, payment_due_at: '2026-12-10T11:00:00Z', release_at: '2026-12-10T11:00:00Z', reminder_at: '2026-12-09T11:00:00Z',
      metadata: { access_on_placement: false, locale: 'pl' }, transfer_details: { holder: 'Workshop Shop', account: 'PL61109010140000071219812874', title: 'Zamówienie 98' },
    }).select('id').single();
    expect(error).toBeNull();
    await sendOrderNotice(db, tx!.id, notice);
    const mail = await waitForEmail(email);
    expect(mail.HTML).toContain(heading); expect(mail.HTML).toContain(text);
    const link = mail.HTML.match(/href="([^"]*\/order\/[^"]*)"/)?.[1]?.replaceAll('&amp;', '&');
    expect(link).toContain(`/pl/order/${tx!.id}/transfer?token=`);
    const { data: saved } = await db.from('payment_transactions').select('reminder_mail_sent_at,cancelled_mail_sent_at').eq('id', tx!.id).single();
    expect(notice === 'reminder' ? saved?.reminder_mail_sent_at : saved?.cancelled_mail_sent_at).toBeTruthy();
  } finally {
    const user = (await db.auth.admin.listUsers({ perPage: 1000 })).data.users.find(u => u.email === email);
    if (user) await db.auth.admin.deleteUser(user.id);
    await db.from('payment_transactions').delete().eq('product_id', pid);
    await db.from('products').delete().eq('id', pid);
  }
});

it('renders the first purchase email while transaction and guest access arrive after the request', async () => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const email = `first-purchase-${crypto.randomUUID()}@example.com`;
  const sessionId = `cs_test_${crypto.randomUUID().replaceAll('-', '')}`;
  const product = await db.from('products').insert({ name: 'First purchase workshop', slug: `first-${crypto.randomUUID()}`, price: recordedPurchase.invoice.amount_paid / 100, currency: recordedPurchase.invoice.currency.toUpperCase() }).select('id').single();
  expect(product.error).toBeNull();
  const pid = product.data!.id;
  const dataPromise = purchaseEventMail(email, pid, sessionId, undefined, 'pl');
  const persistence = (async () => {
    await new Promise(resolve => setTimeout(resolve, 200));
    const tx = await db.from('payment_transactions').insert({ product_id: pid, session_id: sessionId, customer_email: email, amount: recordedPurchase.invoice.amount_paid, currency: recordedPurchase.invoice.currency.toUpperCase(), status: 'completed' }).select('id').single();
    expect(tx.error).toBeNull();
    await new Promise(resolve => setTimeout(resolve, 200));
    expect((await db.from('guest_purchases').insert({ product_id: pid, customer_email: email, transaction_id: tx.data!.id, transaction_amount: recordedPurchase.invoice.amount_paid })).error).toBeNull();
  })();
  try {
    const data = await dataPromise;
    expect(await deliverMagicLink({ email, shouldCreateUser: true, redirectTo: `${process.env.SITE_URL}/auth/callback?flow=login`, data: { ...data, locale: 'pl' } })).toEqual({ ok: true });
    const mail = await waitForEmail(email);
    expect(mail.Subject.replace(/ \([^()]*\)$/, "")).toBe('Dziękujemy za zakup: First purchase workshop');
    expect(mail.HTML).toContain('First purchase workshop');
    expect(mail.HTML).toContain('11,00\u00a0zł');
    expect(recordedPurchase.checkout.livemode).toBe(false);
    expect(recordedPurchase.checkout).not.toHaveProperty('payment_intent');
  } finally {
    await persistence;
    const user = (await db.auth.admin.listUsers({ perPage: 1000 })).data.users.find(u => u.email === email);
    if (user) await db.auth.admin.deleteUser(user.id);
    await db.from('guest_purchases').delete().eq('product_id', pid);
    await db.from('payment_transactions').delete().eq('product_id', pid);
    await db.from('products').delete().eq('id', pid);
  }
});

it('tells the buyer the payment was received once the transfer is booked, exactly once @J232', async () => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const email = `transfer-paid-${crypto.randomUUID()}@example.com`;
  const { data: product, error } = await db.from('products').insert({ name: 'Paid workshop', slug: `paid-${crypto.randomUUID()}`, price: 123, currency: 'PLN' }).select('id').single();
  expect(error).toBeNull();
  const pid = product!.id;
  try {
    const { data: tx, error: txError } = await db.from('payment_transactions').insert({ product_id: pid, customer_email: email, amount: 12300, currency: 'PLN',
      status: 'completed', payment_provider: 'bank_transfer', pricing_snapshot_version: 1, payment_due_at: '2026-12-10T00:00:00Z', metadata: { locale: 'pl' },
      transfer_details: { holder: 'Workshop Shop', account: 'PL61109010140000071219812874', title: 'Zamówienie 97' } }).select('id').single();
    expect(txError).toBeNull();
    await sendOrderNotice(db, tx!.id, 'paid');
    const mail = await waitForEmail(email);
    expect(mail.Subject).toBe('Płatność otrzymana: Paid workshop');
    expect(mail.HTML).toContain('Płatność otrzymana');
    expect(mail.HTML).toContain('Paid workshop');
    expect(mail.HTML).toMatch(/123,00\s?zł/);
    expect(visibleRows(mail.HTML!).some(row => row.startsWith('Numer konta'))).toBe(false);
    expect((await db.from('payment_transactions').select('transfer_paid_mail_sent_at').eq('id', tx!.id).single()).data?.transfer_paid_mail_sent_at).not.toBeNull();
    const before = (await searchMessages(email)).length;
    await sendOrderNotice(db, tx!.id, 'paid');
    const after = (await searchMessages(email)).length;
    expect(after).toBe(before);
  } finally {
    const user = (await db.auth.admin.listUsers({ perPage: 1000 })).data.users.find(u => u.email === email);
    if (user) await db.auth.admin.deleteUser(user.id);
    await db.from('payment_transactions').delete().eq('product_id', pid);
    await db.from('products').delete().eq('id', pid);
  }
});

it('delivers one usable payment link to a guest after a cancelled transfer is accepted and Auth throttles the first send @J232', async () => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const buyer = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!);
  const email = `late-transfer-${crypto.randomUUID()}@example.com`;
  const product = { id: crypto.randomUUID(), slug: `late-transfer-${crypto.randomUUID()}`, name: 'Late transfer workshop' };
  const id = crypto.randomUUID();
  const now = Date.now();
  let userId: string | undefined;
  const setConfirmationTime = (time: string) => {
    userId = execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-qtA',
      '-v', 'ON_ERROR_STOP=1', '-v', `email=${email}`, '-v', `sent_at=${time}`], {
      input: "UPDATE auth.users SET confirmation_sent_at = :'sent_at' WHERE email = :'email' RETURNING id;", encoding: 'utf8',
    }).trim() || userId;
  };
  vi.stubEnv('RATE_LIMIT_TEST_MODE', 'true');
  try {
    expect((await db.from('products').insert({ ...product, price: 47, currency: 'PLN' })).error).toBeNull();
    const placed = await db.from('payment_transactions').insert({ id, product_id: product.id, customer_email: email,
      amount: 4700, currency: 'PLN', status: 'awaiting_payment', payment_provider: 'bank_transfer', pricing_snapshot_version: 1,
      metadata: { locale: 'pl', access_on_placement: true }, payment_due_at: new Date(now + 86400000).toISOString(),
    }).select('created_at').single();
    expect(placed.error).toBeNull();
    expect(await sendOrderNotice(db, id, 'placed')).toMatchObject({ sent: true });
    const initial = new URL(extractMagicLink((await waitForEmail(email)).HTML!)!);
    const { data: actor, error } = await db.from('admin_users').select('user_id').order('user_id').limit(1).single();
    expect(error).toBeNull();
    setConfirmationTime(new Date(now - 120000).toISOString());
    expect(await operateTransfer(db, actor!.user_id, id, { action: 'cancel', reason: 'Not received' })).toMatchObject({ success: true });
    expect((await searchMessages(email)).map(mail => mail.Subject)).toContain('Zamówienie anulowane');
    expect((await buyer.auth.verifyOtp({ token_hash: initial.searchParams.get('token_hash')!, type: 'signup' })).error?.code).toBe('otp_expired');

    expect(await allowMailToAddress(email)).toBe(true);
    expect(await allowMailToAddress(email)).toBe(true);
    setConfirmationTime(new Date(Date.now() + 30000).toISOString());
    const booked = await operateTransfer(db, actor!.user_id, id, { action: 'mark-paid', amount: 4700,
      paidAt: placed.data!.created_at, acceptCancelled: true, reason: 'Transfer received' });
    expect(booked, booked.code).toMatchObject({ success: true });
    expect((await db.from('payment_transactions').select('status,fulfillment_pending,transfer_paid_mail_sent_at').eq('id', id).single()).data)
      .toEqual({ status: 'completed', fulfillment_pending: false, transfer_paid_mail_sent_at: null });
    expect((await searchMessages(email))).toHaveLength(2);
    expect((await db.from('guest_purchases').select('claimed_at').eq('transaction_id', id).single()).data).toEqual({ claimed_at: null });

    setConfirmationTime(new Date(Date.now() - 120000).toISOString());
    const bookedAt = Date.now();
    const candidates = async (at: number) => {
      const due = await paidNoticeCandidates(db, new Date(at)).eq('id', id);
      expect(due.error).toBeNull(); return due.data;
    };
    expect(await candidates(bookedAt + 60000)).toEqual([]);
    expect(await candidates(bookedAt + 121000)).toEqual([{ id }]);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(bookedAt + 60000);
    try {
      expect(await sendOrderNotice(db, id, 'paid')).toEqual({ sent: false, outcome: 'skipped' });
      expect(await searchMessages(email)).toHaveLength(2);
      clock.mockReturnValue(bookedAt + 121000);
      const raced = await Promise.all([sendOrderNotice(db, id, 'paid'), sendOrderNotice(db, id, 'paid')]);
      expect(raced.filter(result => result.sent)).toHaveLength(1);
    } finally {
      clock.mockRestore();
    }
    const inbox = await searchMessages(email);
    const notices = inbox.filter(mail => mail.Subject === `Płatność otrzymana: ${product.name}`);
    expect(notices).toHaveLength(1);
    const paidMail = await waitForEmail(email, { subject: `Płatność otrzymana: ${product.name}` });
    const paidLink = new URL(extractMagicLink(paidMail.HTML!)!);
    expect(paidLink.searchParams.get('redirect_to')).toBe(`/pl/auth/product-access?product=${product.slug}`);
    const verified = await buyer.auth.verifyOtp({ token_hash: paidLink.searchParams.get('token_hash')!, type: 'signup' });
    expect(verified.error).toBeNull();
    expect(verified.data.user?.email).toBe(email);
    const grant = await buyer.from('user_product_access').select('product_id').eq('product_id', product.id).single();
    expect(grant.error).toBeNull();
    expect(grant.data?.product_id).toBe(product.id);
    expect((await db.from('guest_purchases').select('claimed_by_user_id').eq('transaction_id', id).single()).data)
      .toEqual({ claimed_by_user_id: verified.data.user?.id });
    expect(await candidates(Date.now())).toEqual([]);
    expect(await sendOrderNotice(db, id, 'paid')).toEqual({ sent: false, outcome: 'skipped' });
    expect((await searchMessages(email))).toHaveLength(3);
  } finally {
    vi.unstubAllEnvs();
    await db.from('guest_purchases').delete().eq('transaction_id', id);
    await db.from('payment_transactions').delete().eq('id', id);
    if (userId) await db.auth.admin.deleteUser(userId);
    await db.from('products').delete().eq('id', product.id);
  }
});

it('escapes markup stored in transfer details in the real mail (W146 B3)', async () => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const email = `transfer-xss-${crypto.randomUUID()}@example.com`;
  try {
    const result = await deliverMagicLink({ email, shouldCreateUser: true, redirectTo: `${process.env.SITE_URL}/auth/callback?flow=login`,
      data: { locale: 'pl', mail_kind: 'transfer_placed', purchase_product: 'P', purchase_amount: '1 PLN', transfer: { holder: '<script>x</script>', bank: '<b>B</b>', title: 'T', account: 'PL61 1090', amount: '1 PLN', due: 'd' } } });
    expect(result).toEqual({ ok: true });
    const html = (await waitForEmail(email)).HTML!;
    expect(html).not.toContain('<script>x</script>');
    expect(html).not.toContain('<b>B</b>');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
  } finally {
    const user = (await db.auth.admin.listUsers({ perPage: 1000 })).data.users.find(u => u.email === email);
    if (user) await db.auth.admin.deleteUser(user.id);
  }
});

it.each(['pl', 'en'])('renders the license deadline in both Auth mail templates in %s', async locale => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  for (const confirmed of [false, true]) {
    const email = `license-expiry-${crypto.randomUUID()}@example.com`;
    let id: string | undefined;
    try {
      if (confirmed) {
        const created = await db.auth.admin.createUser({ email, email_confirm:true });
        expect(created.error).toBeNull(); id=created.data.user!.id;
      }
      const expires = locale === 'pl' ? '10 grudnia 2026 12:00' : '10 December 2026 at 12:00';
      expect(await deliverMagicLink({ email, shouldCreateUser:true, redirectTo:`${process.env.SITE_URL}/auth/callback?flow=login`,
        data:{ locale, license_key:'payload.signature', license_expires_at:'2026-12-10T11:00:00.000Z', license_expires_text:expires } })).toEqual({ok:true});
      const mail=await waitForEmail(email);
      expect(mail.HTML).toContain(locale === 'pl' ? 'Licencja ważna do' : 'License valid until');
      expect(mail.HTML).toContain(expires);
      expect(mail.HTML).toContain('payload.signature');
      id ??= (await db.auth.admin.listUsers({ perPage:1000 })).data.users.find(u=>u.email===email)?.id;
      expect((await db.rpc('prepare_event_mail',{ p_email:email,p_data:{locale} })).error).toBeNull();
      const user=await db.auth.admin.getUserById(id!);
      expect(user.data.user!.user_metadata).not.toHaveProperty('license_expires_at');
      expect(user.data.user!.user_metadata).not.toHaveProperty('license_expires_text');
    } finally {
      id ??= (await db.auth.admin.listUsers({ perPage:1000 })).data.users.find(u=>u.email===email)?.id;
      if(id) await db.auth.admin.deleteUser(id);
    }
  }
});


it.each(['pl', 'en'])('first transfer mail follows the order access policy in %s @J147', async locale => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const config = await db.from('bank_transfer_config').select('*').single();
  expect(config.error).toBeNull();
  const product = await db.from('products').insert({ name: 'Policy workshop', slug: `policy-${crypto.randomUUID()}`, price: 10, currency: 'PLN', checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['organization'], bank_transfer_for: ['organization'] }] } }).select('id').single();
  expect(product.error).toBeNull();
  try {
    for (const confirmed of [false, true]) for (const access of [false, true]) {
      const email = `policy-${crypto.randomUUID()}@example.com`;
      let userId: string | undefined;
      try {
        if (confirmed) {
          const user = await db.auth.admin.createUser({ email, email_confirm: true });
          expect(user.error).toBeNull(); userId = user.data.user!.id;
        }
        expect((await db.from('bank_transfer_config').update({ bank_transfer_enabled: true, bank_account_holder: 'Workshop', bank_account_number: 'PL61109010140000071219812874', bank_transfer_grant_access_on_placement: access }).eq('id', true)).error).toBeNull();
        const order = await db.rpc('bank_transfer_order', {
          p_order: { product_id: product.data!.id, customer_email: email, ...(userId ? { user_id: userId } : {}), currency: 'PLN', metadata: { locale }, order_details: { v: 1, buyer: { type: 'organization', terms_accepted: true } } },
          p_lines: [{ product_id: product.data!.id, item_type: 'main_product', quantity: 1, unit_price: 10, total_price: 10, discounted_total: 10, currency: 'PLN' }],
        });
        expect(order.error).toBeNull();
        const orderId = (order.data as { transaction_id: string }).transaction_id;
        expect((await db.from('bank_transfer_config').update({ bank_transfer_grant_access_on_placement: !access }).eq('id', true)).error).toBeNull();
        await sendOrderNotice(db, orderId, 'placed');
        const mail = await waitForEmail(email);
        const immediate = confirmed
          ? (locale === 'pl' ? 'Dostęp jest już aktywny' : 'Your access is already active')
          : (locale === 'pl' ? 'Dostęp otrzymujesz po potwierdzeniu adresu email' : 'You get access after confirming your email');
        const afterPayment = locale === 'pl' ? 'dostęp otrzymasz po zaksięgowaniu wpłaty' : 'you get access once the payment is booked';
        expect(mail.HTML).toContain(access ? immediate : afterPayment);
        if (confirmed && access) expect(mail.HTML).not.toContain(locale === 'pl' ? 'po potwierdzeniu adresu email' : 'after confirming your email');
        expect(mail.HTML).not.toContain(access ? afterPayment : immediate);
        const link = extractMagicLink(mail.HTML!);
        expect(link).not.toBeNull();
        const url = new URL(link!);
        const auth = createClient(process.env.SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
        const verified = await auth.auth.verifyOtp({ token_hash: url.searchParams.get('token_hash')!, type: url.searchParams.get('type') as 'signup' | 'magiclink' });
        expect(verified.error).toBeNull(); userId = verified.data.user!.id;
        const grants = await db.from('user_product_access').select('id').eq('user_id', userId).eq('product_id', product.data!.id);
        expect(grants.error).toBeNull(); expect(grants.data).toHaveLength(access ? 1 : 0);

      } finally {
        userId ??= (await db.auth.admin.listUsers({ perPage: 1000 })).data.users.find(u => u.email === email)?.id;
        if (userId) await db.auth.admin.deleteUser(userId);
        await db.from('payment_transactions').delete().eq('customer_email', email);
      }
    }
  } finally {
    await db.from('guest_purchases').delete().eq('product_id', product.data!.id);
    await db.from('products').delete().eq('id', product.data!.id);
    if (config.data) expect((await db.from('bank_transfer_config').upsert(config.data)).error).toBeNull();
  }
});

it.each(['pl', 'en'])('lists the order bump next to the main product in the purchase mail, new and returning buyer, in %s', async locale => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const run = crypto.randomUUID().slice(0, 8);
  const main = await db.from('products').insert({ name: `Bump course ${run}`, slug: `bump-main-${run}`, price: 40, currency: 'PLN' }).select('id').single();
  const bump = await db.from('products').insert({ name: `Bump workbook ${run}`, slug: `bump-extra-${run}`, price: 8, currency: 'PLN' }).select('id').single();
  expect(main.error).toBeNull(); expect(bump.error).toBeNull();
  const ids = [main.data!.id, bump.data!.id];
  const emails: string[] = [];
  try {
    for (const confirmed of [false, true]) {
      const email = `bump-mail-${locale}-${confirmed}-${run}@example.com`; emails.push(email);
      if (confirmed) expect((await db.auth.admin.createUser({ email, email_confirm: true })).error).toBeNull();
      const sessionId = `cs_bump_${confirmed}_${run}`;
      const tx = await db.from('payment_transactions').insert({ product_id: ids[0], session_id: sessionId, customer_email: email,
        amount: 4800, currency: 'PLN', status: 'completed', pricing_snapshot_version: 1 }).select('id').single();
      expect(tx.error).toBeNull();
      expect((await db.from('payment_line_items').insert([
        { transaction_id: tx.data!.id, product_id: ids[0], item_type: 'main_product', quantity: 1, unit_price: 40, total_price: 40, currency: 'PLN', product_name: `Bump course ${run}` },
        { transaction_id: tx.data!.id, product_id: ids[1], item_type: 'order_bump', quantity: 1, unit_price: 8, total_price: 8, currency: 'PLN', product_name: `Bump workbook ${run}` },
      ])).error).toBeNull();
      const data = await purchaseEventMail(email, ids[0], sessionId, undefined, locale, { wait: false });
      expect(await deliverMagicLink({ email, shouldCreateUser: true, redirectTo: `${process.env.SITE_URL}/auth/callback?flow=login`, data: { ...data, locale } })).toEqual({ ok: true });
      const mail = await waitForEmail(email);
      const text = mail.HTML!.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\u00a0/g, ' ').replace(/\s+/g, ' ');
      expect(text).toContain(`${locale === 'pl' ? 'Produkt' : 'Product'}: Bump course ${run}`);
      expect(text).toContain(`${locale === 'pl' ? 'Dodatki' : 'Add-ons'}: Bump workbook ${run}`);
      expect(text).toContain(locale === 'pl' ? 'Kwota: 48,00 zł' : 'Amount: PLN 48.00');
    }
  } finally {
    for (const email of emails) {
      const user = (await db.auth.admin.listUsers({ perPage: 1000 })).data.users.find(u => u.email === email);
      if (user) await db.auth.admin.deleteUser(user.id);
    }
    const txs = await db.from('payment_transactions').select('id').in('product_id', ids);
    if (txs.data?.length) await db.from('payment_line_items').delete().in('transaction_id', txs.data.map(t => t.id));
    await db.from('payment_transactions').delete().in('product_id', ids);
    await db.from('products').delete().in('id', ids);
  }
});

it('drops the add-on list of an earlier purchase from the next mail data', async () => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const email = `bump-reset-${crypto.randomUUID()}@example.com`;
  const created = await db.auth.admin.createUser({ email, email_confirm: true });
  expect(created.error).toBeNull();
  try {
    expect((await db.rpc('prepare_event_mail', { p_email: email, p_data: { locale: 'en', purchase_product: 'Course', purchase_amount: '48 PLN', purchase_addons: 'Workbook' } })).error).toBeNull();
    expect((await db.auth.admin.getUserById(created.data.user!.id)).data.user!.user_metadata.purchase_addons).toBe('Workbook');
    expect((await db.rpc('prepare_event_mail', { p_email: email, p_data: { locale: 'en', purchase_product: 'Course', purchase_amount: '40 PLN' } })).error).toBeNull();
    expect((await db.auth.admin.getUserById(created.data.user!.id)).data.user!.user_metadata).not.toHaveProperty('purchase_addons');
    expect((await db.rpc('prepare_event_mail', { p_email: email, p_data: { locale: 'en', purchase_addons: 'x'.repeat(2001) } })).error?.code).toBe('22023');
  } finally {
    await db.auth.admin.deleteUser(created.data.user!.id);
  }
});

it.each(['pl', 'en'])('shows the consent to immediate delivery in both mail templates in %s', async locale => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  for (const confirmed of [false, true]) {
    const email = `consent-${locale}-${confirmed}-${crypto.randomUUID()}@example.com`;
    let id: string | undefined;
    try {
      if (confirmed) {
        const result = await db.auth.admin.createUser({ email, email_confirm: true });
        expect(result.error).toBeNull(); id = result.data.user!.id;
      }
      const delivery_consent = { at: '25 grudnia 2026, 11:42', items: [{ text: 'Chcę dostać produkt od razu', products: 'TakeOS, Pakiet' }],
        terms_url: 'https://shop.test/pl/terms', privacy_url: 'https://shop.test/pl/privacy' } as never;
      expect(await deliverMagicLink({ email, shouldCreateUser: true, redirectTo: `${process.env.SITE_URL}/auth/callback?flow=login`,
        data: { locale, purchase_product: 'TakeOS, Pakiet', delivery_consent } })).toEqual({ ok: true });
      const html = (await waitForEmail(email)).HTML!;
      for (const value of [locale === 'pl' ? '„Chcę dostać produkt od razu”' : '“Chcę dostać produkt od razu”', 'TakeOS, Pakiet', '25 grudnia 2026, 11:42', 'https://shop.test/pl/terms', 'https://shop.test/pl/privacy',
        locale === 'pl' ? 'Regulamin' : 'Terms of service']) expect(html).toContain(value);
      expect(html).not.toContain('{{');
    } finally {
      if (!id) id = (await db.auth.admin.listUsers({ perPage: 1000 })).data.users.find(user => user.email === email)?.id;
      if (id) await db.auth.admin.deleteUser(id);
    }
  }
});
