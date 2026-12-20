import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Whose account an email link's one-time token belongs to, read without spending the token (W467v-3).
 * `owner`: the token is unused and signs in `userId`; `none`: no such unused token (used or expired);
 * `unknown`: the lookup failed, so the caller must not assume either.
 */
export type EmailLinkAccount = { status: 'owner'; userId: string } | { status: 'none' } | { status: 'unknown' };

export async function emailLinkAccount(tokenHash: string): Promise<EmailLinkAccount> {
  try {
    const { data, error } = await createAdminClient().rpc('email_link_account', { p_token_hash: tokenHash });
    if (error) {
      console.error('[auth/callback] email link account lookup failed', error.code);
      return { status: 'unknown' };
    }
    return typeof data === 'string' ? { status: 'owner', userId: data } : { status: 'none' };
  } catch (error) {
    console.error('[auth/callback] email link account lookup failed', error instanceof Error ? error.name : 'error');
    return { status: 'unknown' };
  }
}
