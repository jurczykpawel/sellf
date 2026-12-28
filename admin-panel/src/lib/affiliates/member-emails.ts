/** Contact addresses of affiliate members, for administrator screens only. */
import type { SupabaseClient } from '@supabase/supabase-js';

export async function memberEmails<T extends object>(client: SupabaseClient, rows: (T & { user_id?: string | null })[]): Promise<(T & { email: string | null })[]> {
  const ids = rows.flatMap(row => row.user_id ? [row.user_id] : []);
  if (!ids.length) return rows.map(row => ({ ...row, email: null }));
  const { data, error } = await client.from('user_access_stats').select('user_id,email').in('user_id', ids);
  if (error) throw new Error('Member contact unavailable');
  const emails = new Map((data ?? []).map(row => [row.user_id, row.email]));
  return rows.map(row => ({ ...row, email: row.user_id ? emails.get(row.user_id) ?? null : null }));
}
