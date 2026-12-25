/** A buyer with an account who returns signed out is asked to sign in, whichever side finishes the order. */
import { describe, expect, it } from 'vitest';
import { db, interruptWrite, paidOrder } from '../payment/paid-order-fixture';
import { searchMessages, waitForEmail } from '../../helpers/mailpit';
import { sendTrustedMagicLink } from '@/lib/auth/magic-link/request';
import { buildPostCheckoutMagicLinkRedirect } from '@/lib/auth/magic-link-redirect';
import { mapVerifiedPaymentToStatus, verifyPaymentIntent, verifyPaymentSession } from '@/lib/payment/verify-payment';
import type { User } from '@supabase/supabase-js';

async function accountOrder(checkout: 'signed-in' | 'guest-form') {
  const order = await paidOrder();
  await db.from('payment_transactions').select('product_id').eq('id', order.id).single().throwOnError()
    .then(({ data }) => db.from('products').update({ issue_license_on_purchase: false }).eq('id', data.product_id!).throwOnError());
  const email = order.session.customer_email;
  const user = (await db.auth.admin.createUser({ email, email_confirm: true })).data.user!;
  if (checkout === 'signed-in') {
    Object.assign(order.session.metadata, { user_id: user.id });
    await db.from('payment_transactions').update({ user_id: user.id }).eq('id', order.id).throwOnError();
  }
  return { order, email, user };
}

/** What the page does for this answer: it mails the sign-in link only in the "link sent" state. */
async function openPage(result: Parameters<typeof mapVerifiedPaymentToStatus>[0], email: string) {
  const { paymentStatus } = mapVerifiedPaymentToStatus(result);
  if (paymentStatus !== 'magic_link_sent') return paymentStatus;
  const sent = await sendTrustedMagicLink({ email, retry: 'post_checkout', visitorRequest: true,
    redirectTo: buildPostCheckoutMagicLinkRedirect({ origin: process.env.SITE_URL!, productSlug: 'course', locale: 'en', sessionId: undefined, paymentIntentId: undefined }) });
  expect(sent).toMatchObject({ ok: true });
  return paymentStatus;
}

describe.each(['session', 'intent'] as const)('payment page opened by %s', entry => {
  describe.each(['signed-in', 'guest-form'] as const)('order placed %s', checkout => {
    it.each(['page first', 'webhook first', 'webhook still finishing'])('signed out, %s: sign-in prompt and one mail', async first => {
      const { order, email } = await accountOrder(checkout);
      const open = () => entry === 'session' ? verifyPaymentSession(order.session.id, null) : verifyPaymentIntent(order.pi.id, null);
      if (first === 'webhook first') expect(await order.webhook()).toBe(200);
      // The webhook recorded the order and stopped before closing its fulfillment.
      const resume = first === 'webhook still finishing' ? interruptWrite(order.session.id, 'OLD.fulfillment_pending AND NOT NEW.fulfillment_pending') : undefined;
      if (resume) expect(await order.webhook()).toBe(500);
      resume?.();
      const result = await open();
      if (first !== 'webhook first') expect(await order.webhook()).toBe(200);
      expect(result).toMatchObject({ access_granted: true, requires_login: true, send_magic_link: true });
      expect(await openPage(result, email)).toBe('magic_link_sent');
      await waitForEmail(email);
      expect(await searchMessages(email)).toHaveLength(1);
    });
  });

  // The receipt address may differ from the order's: the sign-in link belongs to the order's address.
  it.each(['page first', 'webhook first'])('another receipt address, %s: the link stays with the order address', async first => {
    const { order, email } = await accountOrder('guest-form');
    order.pi.receipt_email = `receipt-${email}`;
    if (first === 'webhook first') expect(await order.webhook()).toBe(200);
    const result = entry === 'session' ? await verifyPaymentSession(order.session.id, null) : await verifyPaymentIntent(order.pi.id, null);
    expect(result.customer_email).toBe(email);
  });

  it('signed in as the buyer: access with no prompt and no mail', async () => {
    const { order, email, user } = await accountOrder('signed-in');
    const caller = { id: user.id, email } as User;
    const result = await (entry === 'session' ? verifyPaymentSession(order.session.id, caller) : verifyPaymentIntent(order.pi.id, caller));
    expect(await openPage(result, email)).toBe('completed');
    expect(result.requires_login).toBeFalsy();
    expect(await searchMessages(email)).toHaveLength(0);
  });
});
