/**
 * The panel and an imported order (W426). A seller finds it by the number it had in the previous shop:
 * search_payment_transactions matches `source_ref` exactly (case-insensitive, with or without a leading `#`), also in
 * the orders list where identifiers are not searched. Its invoice came from the previous shop: Sellf neither issues
 * nor corrects it (record_invoice_correction refuses). Each case runs in a rolled-back transaction against the local stack.
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W426: import P6)
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../helpers/database-container';

const ids = {
  admin: 'e4260000-0000-4000-a000-000000000001',
  course: 'e4260000-0000-4000-a000-000000000002',
  batch: 'e4260000-0000-4000-a000-000000000003',
};
const source = 'w426search';
const annaEmail = 'w426-anna@example.com';

const order = (ref: string) => ({
  kind: 'order', ref, email: annaEmail, placed_at: '2026-03-12T10:15:00Z', currency: 'PLN', total: 19900, status: 'paid',
  gateway: 'przelewy24', lines: [{ product: 'w426-search-course', unit_price: 19900 }],
});

/** Two imported orders (Woo 4512, and WC-77 refunded with the invoice the previous shop issued), then `body`. */
function run(body: string): string {
  const refunded = { ...order('WC-77'), status: 'refunded', refunded_total: 19900,
    invoice: { provider: 'fakturownia', provider_domain: 'w426.fakturownia.pl', number: 'FV 7/2026', view_url: 'https://w426.fakturownia.pl/invoice/7' } };
  const sql = `BEGIN;
    SET LOCAL request.jwt.claims='{"role":"service_role"}';
    INSERT INTO auth.users(id,email,email_confirmed_at,raw_app_meta_data) VALUES ('${ids.admin}','w426-admin@example.com',now(),'{}');
    INSERT INTO public.admin_users(user_id) VALUES('${ids.admin}') ON CONFLICT DO NOTHING;
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES (gen_random_uuid(),'${annaEmail}',now());
    INSERT INTO public.products(id,name,slug,price,currency) VALUES ('${ids.course}','W426 search course','w426-search-course',199,'PLN');
    INSERT INTO public.import_batches(id,source_system,status,created_by) VALUES ('${ids.batch}','${source}','open','${ids.admin}');
    SELECT public.import_history_items('${ids.batch}', $items$${JSON.stringify([order('4512'), refunded])}$items$::jsonb, false);
    ${body}
    ROLLBACK;`;
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'],
    { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
}
const tagged = (out: string, tag: string) => out.split('\n').filter(line => line.startsWith(`${tag}:`)).map(line => line.slice(tag.length + 1));

function search(phrase: string, includeIdentifiers = true): string[] {
  return tagged(run(`SELECT 'S:'||coalesce(t.source_ref, '-') FROM public.search_payment_transactions($phrase$${phrase}$phrase$, ${includeIdentifiers}) t
      WHERE t.source_system = '${source}' ORDER BY 1;`), 'S');
}

describe('search_payment_transactions: number from the previous shop', () => {
  it('finds an imported order by its source number, typed with or without #', () => {
    expect(search('4512')).toEqual(['4512']);
    expect(search('#4512')).toEqual(['4512']);
    expect(search(' #4512 ', false)).toEqual(['4512']);
  });

  it('matches a non-numeric source number exactly, ignoring case', () => {
    expect(search('wc-77', false)).toEqual(['WC-77']);
    expect(search('#WC-77')).toEqual(['WC-77']);
  });

  it('does not match part of a source number', () => {
    expect(search('451')).toEqual([]);
    expect(search('WC-7')).toEqual([]);
  });
});

describe('record_invoice_correction: invoice of an imported order', () => {
  it('refuses to mark the invoice the previous shop issued as corrected, and leaves it as it was', () => {
    const out = run(`SELECT 'C:'||public.record_invoice_correction(t.id, '${ids.admin}') FROM public.payment_transactions t
        WHERE t.source_system = '${source}' AND t.source_ref = 'WC-77';
      SELECT 'V:'||v.status||' '||v.number FROM public.invoices v JOIN public.payment_transactions t ON t.id = v.transaction_id
        WHERE t.source_system = '${source}';`);
    expect(tagged(out, 'C')).toEqual(['false']);
    expect(tagged(out, 'V')).toEqual(['issued FV 7/2026']);
  });
});
