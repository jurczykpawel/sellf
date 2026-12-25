import { randomUUID } from 'node:crypto';
import type Stripe from 'stripe';
import { expect, it, vi } from 'vitest';
import { handleChargeDispute } from '@/app/api/webhooks/stripe/dispute-handlers';
import { createAdminClient } from '@/lib/supabase/admin';
import { runAuthMailRetries } from '@/lib/auth/magic-link/retry';
import { fulfillPaidOrder } from '@/lib/services/fulfill-paid-order';
import * as licenseMail from '@/lib/license-keys/license-mail';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
vi.mock('@/lib/license/resolve', () => ({checkFeature: async () => true}));
import { useSupabaseBuyerEmails } from '../../helpers/buyer-email-setting';
import { searchMessages, waitForEmail, extractMagicLink } from '../../helpers/mailpit';

import * as issuance from '@/lib/license-keys/issue';
import { WebhookDispatcher } from '@/lib/services/webhook-queue/dispatcher';
import * as delivery from '@/lib/auth/magic-link/deliver';

useSupabaseBuyerEmails();
const db = createAdminClient();
it.each(['partial','bundle','bump','ordinary','discard','account','claimed','demo','race','retry','early','late','lost','already sent','managed','stuck','stuck fresh','queue race'])('order license delivery (%s)', async scenario => {
  let id = '';
  const seed = randomUUID(), email = seed+'@example.com', order = 'pi_'+seed.replaceAll('-','');
  const sessionId = 'cs_test_'+seed.replaceAll('-','');
  const bundle = ['partial','bundle','ordinary','managed','race','stuck','stuck fresh'].includes(scenario);
  const stuck = scenario.startsWith('stuck');
  const bump = scenario==='bump';
  const products = Array.from({length: bundle || bump ? 2 : 1}, () => ({
    id: randomUUID(), slug: 'kit-'+randomUUID(), name: 'Kit', issue_license_on_purchase: true, price: 10, currency: 'PLN',
  }));
  const seller = (await db.auth.admin.createUser({email:'owner-'+email,email_confirm:true})).data.user!;
  const pair = generateSellerKeypair(), created = Math.floor(Date.now()/1000);
  let open = !['ordinary','discard','already sent','queue race'].includes(scenario);
  // Stripe retries a failed payment delivery for about 3 days from the charge.
  const chargeCreated = scenario==='stuck' ? created - 4*86400 : created;
  const event = {id:'dp_'+seed,charge:'ch_'+seed,status:'needs_response',created,amount:bump?2000:1000,currency:'pln',reason:'fraudulent'} as Stripe.Dispute;
  const stripe = {checkout:{sessions:{listLineItems:async()=>({data:[]}),
    retrieve:async()=>({currency:'pln',amount_total:event.amount,total_details:{amount_tax:0}})}},disputes:{list:async()=>({data:open?[event]:[]})},
    charges:{retrieve:async()=>({payment_intent:order,amount_refunded:0,created:chargeCreated})}} as unknown as Stripe;
  const fulfill = () => fulfillPaidOrder({supabase:db, stripe,sessionId,paymentIntentId:order,
    productId:products[0].id,customerEmail:email,amount:event.amount,currency:'PLN',metadata:{locale:'pl'}});
  async function apply(status:Stripe.Dispute.Status, processed=true) {
    expect(await handleChargeDispute({...event,status},db,stripe,status!=='needs_response')).toMatchObject({processed});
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
  const dispatch = vi.spyOn(WebhookDispatcher,'dispatch').mockResolvedValue({
    ok:true,httpStatus:200,responseBody:null,errorMessage:null,durationMs:1,
  });
  const closed = () => dispatch.mock.calls.filter(([endpoint,event])=>endpoint.id===seed && event==='dispute.closed');
  const account = async () => expect((await db.auth.admin.createUser({email,email_confirm:true})).error).toBeNull();
  try {
    await storeSellerKey(db,{sellerId:seller.id,...pair,custody:'managed'});
    if (scenario==='account') await account();
    await db.from('products').insert(products.map((p,i)=>({...p,issue_license_on_purchase:!(stuck && i===1),is_active:true,is_bundle:bundle && i===0,seller_id:seller.id}))).throwOnError();
    if (bundle) await db.from('bundle_items').insert({bundle_product_id:products[0].id,component_product_id:products[1].id,display_order:0}).throwOnError();
    if (bump) await db.from('order_bumps').insert({main_product_id:products[0].id,bump_product_id:products[1].id,bump_title:'Extra'}).throwOnError();
    const paid = await db.rpc('process_stripe_payment_completion_with_bump',{session_id_param:sessionId,
      product_id_param:products[0].id,customer_email_param:email,amount_total:event.amount,currency_param:'PLN',
      stripe_payment_intent_id:order,...(bump?{bump_product_ids_param:[products[1].id]}:{})}).throwOnError();
    expect(paid.data).toMatchObject({success:true});
    const tx = await db.from('payment_transactions').select('id,user_id').eq('session_id',sessionId).single().throwOnError();
    id = tx.data.id;
    expect(Boolean(tx.data.user_id)).toBe(scenario==='account');
    if (scenario!=='account') expect((await db.from('guest_purchases').select('product_id').eq('transaction_id',id)).data).toEqual([{product_id:products[0].id}]);
    if (bundle) expect((await db.rpc('order_granted_components',{p_transaction_id:id})).data).toContain(products[1].id);
    if (bump) expect((await db.from('payment_line_items').select('product_id').eq('transaction_id',id).eq('item_type','order_bump')).data).toEqual([{product_id:products[1].id}]);
    const refusal = ['ordinary','discard','queue race'].includes(scenario) ?
      vi.spyOn(delivery,'deliverMagicLink').mockResolvedValueOnce({ok:false,code:'send_failed'}) : null;
    if (scenario==='managed') await db.from('payment_transactions').update({sales_mode:'managed'}).eq('id',id).throwOnError();
    const issue = issuance.issueLicense;
    const intercept = scenario==='partial' ? vi.spyOn(issuance,'issueLicense').mockImplementation(async (...args)=>{
      if (args[1].productId===products[1].id) {
        await apply('won');
        expect(await searchMessages(email)).toHaveLength(0);
        open=false;
      }
      return issue(...args);
    }) : null;
    try { await fulfill(); } finally { refusal?.mockRestore(); intercept?.mockRestore(); }
    const licenses = (await db.from('issued_licenses').select('token:license_key,revoked_at').eq('order_id',order).throwOnError()).data;
    expect(licenses).toHaveLength(stuck ? 1 : products.length);
    expect(licenses.every(l=>Boolean(l.revoked_at)===open)).toBe(true);
    open=false;
    if (stuck) {
      // Fulfillment stopped for good, then the seller turned licenses on for the component.
      await db.from('payment_transactions').update({fulfillment_pending:true}).eq('id',id).throwOnError();
      await db.from('products').update({issue_license_on_purchase:true}).eq('id',products[1].id).throwOnError();
      await apply('won');
      await apply('won');
      if (scenario==='stuck fresh') {
        expect(await searchMessages(email)).toHaveLength(0);
        const scheduled = await db.from('auth_mail_retries').select('next_attempt_at').eq('email', email).eq('kind','license').throwOnError();
        expect(scheduled.data.map(r => Date.parse(r.next_attempt_at))).toEqual([(chargeCreated + 72*3600)*1000]);
      }
      await tick();
      const mails = await searchMessages(email);
      expect(mails).toHaveLength(1);
      expect((await waitForEmail(email)).HTML).toContain(licenses[0].token);
      return;
    }
    if (scenario==='queue race') {
      await apply('needs_response');
      await db.from('auth_mail_retries').update({next_attempt_at:new Date(0).toISOString()}).eq('email',email).throwOnError();
      let won = false;
      // The dispute is won between the worker's validity check and its removal of the queued mail.
      const rpc = db.rpc.bind(db);
      const worker = new Proxy(db,{get(target,key){
        if (key==='rpc') return async (name:string,args:object) => {
          const result = await rpc(name as never,args as never);
          if (name==='license_mail_is_current' && !won) { won = true; expect(result.data).toBe(false); await apply('won'); }
          return result;
        };
        const value = Reflect.get(target,key); return typeof value==='function' ? value.bind(target) : value;
      }});
      await runAuthMailRetries(worker);
      expect(won).toBe(true);
      // One delivery of the won event is enough; a second one adds no mail.
      await tick();
      expect(await searchMessages(email)).toHaveLength(1);
      expect((await waitForEmail(email)).HTML).toContain(licenses[0].token);
      await apply('won');
      await tick();
      expect(await searchMessages(email)).toHaveLength(1);
      return;
    }
    if (scenario==='ordinary' || scenario==='discard') {
      expect(await searchMessages(email)).toHaveLength(0);
      expect((await db.from('auth_mail_retries').select('id').eq('email',email).eq('kind','license')).data).toHaveLength(1);
    }
    if (scenario==='ordinary') {
      await tick();
      expect(await searchMessages(email)).toHaveLength(1);
      const message = await waitForEmail(email);
      for (const l of licenses) expect(message.HTML).toContain(l.token);
      return;
    }
    if (scenario==='discard' || scenario==='already sent') await apply('needs_response');
    if (scenario==='discard') {
      await tick();
      const key = licenseMail.licenseMailKey(email,order);
      expect((await db.from('license_mail_receipts').select('mail_key').eq('mail_key',key)).data).toEqual([]);
    }
    if (scenario==='managed') await db.from('payment_transactions').update({sales_mode:'managed',fulfillment_pending:true}).eq('id',id).throwOnError();
    if (scenario==='claimed') {
      await account();
      await db.from('webhook_endpoints').insert({id:seed,url:'https://receiver.example/'+seed,
        secret:'fixture-license-event-secret',events:['dispute.closed'],is_active:true,product_filter_mode:'selected'}).throwOnError();
      await db.from('webhook_endpoint_products').insert({webhook_endpoint_id:seed,product_id:products[0].id}).throwOnError();
      const failure = vi.spyOn(licenseMail,'mailOrderLicenses').mockResolvedValueOnce('failed');
      try { await apply('won',false); } finally { failure.mockRestore(); }
      expect(closed()).toHaveLength(1);
      expect((await db.from('payment_transactions').select('user_id').eq('id',id).single()).data?.user_id).toBeTruthy();
    }
    if (scenario==='demo') {
      vi.stubEnv('DEMO_MODE','true');
      try { await apply('won'); } finally { vi.unstubAllEnvs(); }
      expect(await searchMessages(email)).toHaveLength(0);
      return;
    }
    if (scenario==='race') {
      await db.from('payment_transactions').update({fulfillment_pending:true}).eq('id',id).throwOnError();
      await Promise.all([fulfill(),apply('won')]);
    }
    if (['partial','already sent','race'].includes(scenario)) {
      expect(await searchMessages(email)).toHaveLength(1);
    } else {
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
    if (scenario==='claimed') expect(closed()).toHaveLength(1);
    await fulfill();
    expect(await searchMessages(email)).toHaveLength(1);
  } finally {
    dispatch.mockRestore();
    await db.from('webhook_endpoints').delete().eq('id',seed);
    await db.from('auth_mail_retries').delete().eq('email',email);
    await db.from('guest_purchases').delete().eq('transaction_id',id);
    await db.from('payment_transactions').delete().eq('id',id);
    await db.from('products').delete().in('id',products.map(p=>p.id));
    const buyer = await db.rpc('find_user_id_by_email',{p_email:email});
    if (buyer.data) await db.auth.admin.deleteUser(buyer.data);
    await db.auth.admin.deleteUser(seller.id);
  }
});

it.each([['one', 1], ['all', 2]] as const)('after a win mails only the keys still valid (%s expired)', async (_label, expired) => {
  const seed = randomUUID(), email = seed+'@example.com', order = 'pi_'+seed.replaceAll('-',''), sessionId = 'cs_test_'+seed.replaceAll('-','');
  const products = [0, 1].map(() => ({ id: randomUUID(), slug: 'kit-'+randomUUID(), name: 'Kit', issue_license_on_purchase: true, price: 10, currency: 'PLN' }));
  const seller = (await db.auth.admin.createUser({email:'owner-'+email,email_confirm:true})).data.user!;
  const event = {id:'dp_'+seed,charge:'ch_'+seed,status:'needs_response',created:Math.floor(Date.now()/1000),amount:2000,currency:'pln',reason:'fraudulent'} as Stripe.Dispute;
  const stripe = {checkout:{sessions:{listLineItems:async()=>({data:[]}),retrieve:async()=>({currency:'pln',amount_total:2000,total_details:{amount_tax:0}})}},
    disputes:{list:async()=>({data:[event]})},charges:{retrieve:async()=>({payment_intent:order,amount_refunded:0,created:event.created})}} as unknown as Stripe;
  const dispatch = vi.spyOn(WebhookDispatcher,'dispatch').mockResolvedValue({ok:true,httpStatus:200,responseBody:null,errorMessage:null,durationMs:1});
  try {
    await storeSellerKey(db,{sellerId:seller.id,...generateSellerKeypair(),custody:'managed'});
    await db.from('products').insert(products.map(p=>({...p,is_active:true,seller_id:seller.id}))).throwOnError();
    await db.from('order_bumps').insert({main_product_id:products[0].id,bump_product_id:products[1].id,bump_title:'Extra'}).throwOnError();
    await db.rpc('process_stripe_payment_completion_with_bump',{session_id_param:sessionId,product_id_param:products[0].id,
      customer_email_param:email,amount_total:2000,currency_param:'PLN',stripe_payment_intent_id:order,bump_product_ids_param:[products[1].id]}).throwOnError();
    // The dispute arrives during fulfillment, so no license mail goes out yet.
    await fulfillPaidOrder({supabase:db,stripe,sessionId,paymentIntentId:order,productId:products[0].id,customerEmail:email,amount:2000,currency:'PLN',metadata:{locale:'en'}});
    const keys = (await db.from('issued_licenses').select('id,product_id,license_key').eq('order_id',order).throwOnError()).data;
    expect(keys).toHaveLength(2);
    const ordered = products.map(p => keys.find(k => k.product_id === p.id)!);
    await db.from('issued_licenses').update({expires_at:new Date(Date.now()-86_400_000).toISOString()})
      .in('id',ordered.slice(2 - expired).map(k=>k.id)).throwOnError();
    await db.from('auth_mail_retries').delete().eq('email',email).throwOnError();
    await db.from('license_mail_receipts').delete().eq('mail_key',licenseMail.licenseMailKey(email,order)).throwOnError();
    expect(await handleChargeDispute({...event,status:'won'},db,stripe,true)).toMatchObject({processed:true});
    const mails = await searchMessages(email);
    expect(mails).toHaveLength(expired === 2 ? 0 : 1);
    if (expired === 1) {
      const { HTML } = await waitForEmail(email);
      expect(HTML).toContain(ordered[0].license_key);
      expect(HTML).not.toContain(ordered[1].license_key);
    }
  } finally {
    dispatch.mockRestore();
    await db.from('auth_mail_retries').delete().eq('email',email);
    await db.from('payment_transactions').delete().eq('session_id',sessionId);
    await db.from('guest_purchases').delete().eq('session_id',sessionId);
    await db.from('products').delete().in('id',products.map(p=>p.id));
    await db.auth.admin.deleteUser(seller.id);
  }
});
