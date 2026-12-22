import { randomUUID } from 'node:crypto';
import type Stripe from 'stripe';
import { expect, it, vi } from 'vitest';
import { handleChargeDispute } from '@/app/api/webhooks/stripe/dispute-handlers';
import { createAdminClient } from '@/lib/supabase/admin';
import { scheduleGuestAccessMail, runAuthMailRetries } from '@/lib/auth/magic-link/retry';
import { mailOrderLicenses } from '@/lib/license-keys/license-mail';
import { generateSellerKeypair } from '@/lib/license-keys/keys';
import { signLicense } from '@/lib/license-keys/format';
import { useSupabaseBuyerEmails } from '../../helpers/buyer-email-setting';
import { searchMessages, waitForEmail, extractMagicLink } from '../../helpers/mailpit';

import * as delivery from '@/lib/auth/magic-link/deliver';

useSupabaseBuyerEmails();
const db = createAdminClient();
it.each(['retry','early','late','lost','already sent','managed'])('guest license after dispute (%s)', async scenario => {
  const id = randomUUID(), email = id+'@example.com', order = 'pi_'+id.replaceAll('-','');
  const products = Array.from({length: scenario === 'managed' ? 2 : 1}, () => ({
    id: randomUUID(), slug: 'kit-'+randomUUID(), name: 'Kit', issue_license_on_purchase: true, price: 10, currency: 'PLN',
  }));
  const seller = (await db.auth.admin.createUser({email:'owner-'+email,email_confirm:true})).data.user!;
  const pair = generateSellerKeypair(), created = Math.floor(Date.now()/1000);
  const licenses = products.map(p => ({productId:p.id, token:signLicense({
    v:1,kid:pair.kid,product:p.slug,email,order,tier:'pro',iat:created,
  },pair.privateKeyPem)}));
  const stripe = {charges:{retrieve:async()=>({payment_intent:order,amount_refunded:0,created})}} as unknown as Stripe;
  async function apply(status:string) {
    const event = {id:'dp_'+id,charge:'ch_'+id,status,created,amount:1000,currency:'pln',reason:'fraudulent'} as Stripe.Dispute;
    expect(await handleChargeDispute(event,db,stripe,status!=='needs_response',created,
      status==='needs_response'?'fulfillment':'webhook')).toMatchObject({processed:true});
  }
  async function tick() {
    await db.from('auth_mail_retries').update({next_attempt_at:new Date(0).toISOString()}).eq('email',email).throwOnError();
    for (let cycle = 0; cycle < 20; cycle++) {
      await runAuthMailRetries(db);
      const due = await db.from('auth_mail_retries').select('id').eq('email',email)
        .is('given_up_at',null).lte('next_attempt_at',new Date().toISOString()).throwOnError();
      if (!due.data.length) return;
    }
    throw new Error('Own mail still due');
  }
  const issue = () => db.from('issued_licenses').insert(licenses.map(l=>({seller_id:seller.id,
    product_id:l.productId,email,order_id:order,kid:pair.kid,license_key:l.token}))).throwOnError();
  const mail = () => mailOrderLicenses(db,{email,userId:null,locale:'pl',licenses});
  try {
    await db.from('products').insert(products).throwOnError();
    await db.from('payment_transactions').insert({id,product_id:products[0].id,customer_email:email,
      stripe_payment_intent_id:order,session_id:'cs_test_'+id.replaceAll('-',''),status:'completed',amount:1000,currency:'PLN',
      metadata:{locale:'pl'},fulfillment_pending:scenario==='managed',sales_mode:scenario==='managed'?'managed':'direct'}).throwOnError();
    await db.from('guest_purchases').insert(products.map(p=>({product_id:p.id,customer_email:email,
      transaction_id:id,session_id:'cs_test_'+p.id.replaceAll('-',''),transaction_amount:1000}))).throwOnError();
    if (scenario==='already sent') { await issue(); await mail(); }
    await apply('needs_response');
    if (scenario!=='already sent') {
      await issue();
      await scheduleGuestAccessMail(db,{email,order,productSlug:products[0].slug,locale:'pl'});
      if (scenario==='late') {
        // A licensed product without a standing purchase can wait through the 30-minute pending window.
        await db.from('auth_mail_retries').update({created_at:new Date(Date.now()-31*60_000).toISOString()})
          .eq('email',email).throwOnError();
        await tick();
        expect((await db.from('auth_mail_retries').select('id').eq('email',email).throwOnError()).data).toEqual([]);
      }
      expect(await searchMessages(email)).toHaveLength(0);
    }
    if (scenario==='lost') {
      await apply('lost');
      await tick();
      expect(await searchMessages(email)).toHaveLength(0);
      return;
    }
    if (scenario==='retry') {
      const refusal = vi.spyOn(delivery,'deliverMagicLink').mockResolvedValueOnce({ok:false,code:'send_failed'});
      try { await apply('won'); } finally { refusal.mockRestore(); }
      expect(await searchMessages(email)).toHaveLength(0);
    } else await apply('won');
    await apply('won');
    if (scenario==='retry') {
      expect(await searchMessages(email)).toHaveLength(0);
      const queued = await db.from('auth_mail_retries').select('data').eq('email',email).eq('kind','license').single();
      expect(queued.data?.data).toMatchObject({locale:'pl',license_key:licenses[0].token});
    }
    await tick();
    expect(await searchMessages(email)).toHaveLength(1);
    const message = await waitForEmail(email);
    for (const l of licenses) expect(message.HTML).toContain(l.token);
    expect(extractMagicLink(message.HTML!)).toBeTruthy();
    await mail();
    expect(await searchMessages(email)).toHaveLength(1);
  } finally {
    await db.from('auth_mail_retries').delete().eq('email',email);
    await db.from('guest_purchases').delete().eq('transaction_id',id);
    await db.from('payment_transactions').delete().eq('id',id);
    await db.from('products').delete().in('id',products.map(p=>p.id));
    const buyer = await db.rpc('find_user_id_by_email',{p_email:email});
    if (buyer.data) await db.auth.admin.deleteUser(buyer.data);
    await db.auth.admin.deleteUser(seller.id);
  }
});
