/**
 * Resetting the count of units sold at the sale price: the count and its audit entry change
 * together, and only the server (service role) may do it.
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (W393b reset_sale_quantity_sold)
 */
import { afterAll, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';

const URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const ANON = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const db = URL && KEY ? createClient(URL, KEY) : null;
const products: string[] = [];
const users: string[] = [];

async function product(sold: number) {
  const slug = `sale-reset-${crypto.randomUUID().slice(0, 8)}`;
  const { data, error } = await db!.from('products')
    .insert({ name: slug, slug, price: 100, currency: 'PLN', sale_price: 50, sale_quantity_limit: 10, sale_quantity_sold: sold })
    .select('id').single();
  if (error) throw error;
  products.push(data.id);
  return data.id as string;
}

async function adminUser() {
  const { data, error } = await db!.auth.admin.createUser({ email: `sale-reset-${crypto.randomUUID().slice(0, 8)}@example.test`, email_confirm: true });
  if (error) throw error;
  users.push(data.user.id);
  return data.user.id;
}

afterAll(async () => {
  if (!db) return;
  await db.from('audit_log').delete().in('performed_by', users);
  await db.from('products').delete().in('id', products);
  for (const id of users) await db.auth.admin.deleteUser(id);
});

describe.skipIf(!db)('reset_sale_quantity_sold', () => {
  it('sets the count to zero and records who reset it and the previous count', async () => {
    const id = await product(7);
    const admin = await adminUser();
    const { data, error } = await db!.rpc('reset_sale_quantity_sold', { p_product_id: id, p_performed_by: admin });
    expect(error).toBeNull();
    expect(data).toBe(7);
    const { data: row } = await db!.from('products').select('sale_quantity_sold').eq('id', id).single();
    expect(row!.sale_quantity_sold).toBe(0);
    const { data: audit } = await db!.from('audit_log').select('old_values,new_values').eq('performed_by', admin);
    expect(audit).toEqual([{
      old_values: { action: 'product.sale_counter.reset', product_id: id, sale_quantity_sold: 7 },
      new_values: { action: 'product.sale_counter.reset', product_id: id, sale_quantity_sold: 0 },
    }]);
  });

  it('refuses an unknown product and leaves no audit entry', async () => {
    const admin = await adminUser();
    const { error } = await db!.rpc('reset_sale_quantity_sold', { p_product_id: crypto.randomUUID(), p_performed_by: admin });
    expect(error?.code).toBe('P0002');
    const { data: audit } = await db!.from('audit_log').select('id').eq('performed_by', admin);
    expect(audit).toEqual([]);
  });

  it('cannot be called by a browser client', async () => {
    const id = await product(3);
    const { error } = await createClient(URL, ANON).rpc('reset_sale_quantity_sold', { p_product_id: id, p_performed_by: crypto.randomUUID() });
    expect(error).not.toBeNull();
    const { data: row } = await db!.from('products').select('sale_quantity_sold').eq('id', id).single();
    expect(row!.sale_quantity_sold).toBe(3);
  });
});
