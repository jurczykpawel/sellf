vi.mock('@/lib/auth/magic-link/address-limit', () => ({ allowMailToAddress: async () => true }));
import { expect, it, vi } from 'vitest';
const send = vi.hoisted(() => vi.fn().mockResolvedValue({ ok: true }));
vi.mock('@/lib/auth/magic-link/deliver', () => ({ deliverMagicLink: send }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));
import { runAuthMailRetries } from '@/lib/auth/magic-link/retry';
it('discards a queued key when its entitlement is no longer current', async () => {
 const db = { rpc: vi.fn(async(name: string) => ({error:null,data: name==='claim_auth_mail_retries' ? [{id:'mail',email:'buyer@example.com',kind:'license',attempts:1,redirect_to:'https://shop.example/auth/callback',data:{license_key:'key.signature'}}] : false})) };
 expect(await runAuthMailRetries(db as never)).toEqual({processed:1,errors:0});
 expect(send).not.toHaveBeenCalled();
 expect(db.rpc).toHaveBeenCalledWith('finish_license_mail',{p_retry_id:'mail',p_completed:true,p_error:'stale'});
});

it.each(['check', 'discard', 'delete'])('stops retrying after a persistent %s failure', async failure => {
  const id = crypto.randomUUID();
  const row = { id, email: id + '@example.com', kind: 'license', attempts: 6, redirect_to: 'https://shop.example/auth/callback', data: { license_key: 'key.signature' } };
  const update = vi.fn(() => ({ eq: async () => ({ error: null }) }));
  const db = {
    rpc: async (name: string) => {
      if (name === 'claim_auth_mail_retries') return { data: [row] };
      if (name === 'license_mail_is_current' && failure !== 'check') return { data: failure === 'delete' };
      return { error: { message: 'unavailable' } };
    },
    from: () => ({ update, delete: () => ({ eq: async () => ({ error: { message: 'unavailable' } }) }) }),
  };
  send.mockClear();
  await runAuthMailRetries(db as never);
  expect(send).toHaveBeenCalledTimes(failure === 'delete' ? 1 : 0);
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ given_up_at: expect.any(String), last_error: failure === 'delete' ? 'sent' : 'send_failed' }));
});
