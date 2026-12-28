/**
 * license.updated reports changes to an issued license, including expiry deadlines.
 * Any new code that changes issued_licenses besides issuance, revocation/restoration and the
 * expiry marker must emit license.updated (license.reissued for a new token), or this guard fails.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const repo = path.resolve(import.meta.dirname, '../../../..');
// Functions whose changes already have their own event: license.revoked / license.restored / license.expired.
// apply_payment_dispute_before_guest_claim is the dispute body that apply_payment_dispute wraps.
// restore_order_after_failed_refund only clears revoked_at: capture_license_status_event emits license.restored.
const ALLOWED_SQL = new Set(['revoke_issued_licenses', 'apply_payment_dispute', 'apply_payment_dispute_before_guest_claim', 'capture_expired_licenses', 'revoke_terminal_order_licenses', 'restore_order_after_failed_refund']);

// bundle_mail_batch only groups keys into one mail; the license itself stays the same.
const LICENSE_CHANGE = /from\(['"]issued_licenses['"]\)\s*\.(update|upsert)\((?!\{ bundle_mail_batch: [^,{}]+ \}\))/;

function latestSqlFunctions(): Map<string, string> {
  const dir = path.join(repo, 'supabase/migrations');
  const latest = new Map<string, string>();
  for (const file of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(path.join(dir, file), 'utf8');
    for (const m of sql.matchAll(/CREATE(?:\s+OR\s+REPLACE)?\s+FUNCTION\s+(?:public\.)?(\w+)\s*\(([\s\S]*?)\$(\w*)\$([\s\S]*?)\$\3\$/gi)) {
      latest.set(m[1], m[4]);
    }
  }
  return latest;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true })
    .filter((f): f is string => typeof f === 'string' && /\.tsx?$/.test(f))
    .map(f => path.join(dir, f));
}

it('every SQL function that changes an issued license emits a license event', () => {
  const offenders = [...latestSqlFunctions()]
    .filter(([name, body]) => /UPDATE\s+public\.issued_licenses/i.test(body) && !ALLOWED_SQL.has(name) && !body.includes('license.updated') && !body.includes('license.reissued'))
    .map(([name]) => name);
  expect(offenders).toEqual([]);
});

it('application code changes issued_licenses only through issuance or emits license.updated', () => {
  const offenders = sourceFiles(path.join(repo, 'admin-panel/src')).filter(file => {
    const text = readFileSync(file, 'utf8');
    return LICENSE_CHANGE.test(text.replace(/\s+/g, ' ').replace(/\)\s+\./g, ').'))
      && !text.includes("'license.updated'");
  });
  expect(offenders.map(f => path.relative(repo, f))).toEqual([]);
});

it('detects an unannounced change', () => {
  const body = 'BEGIN UPDATE public.issued_licenses SET expires_at=now(); END';
  expect(/UPDATE\s+public\.issued_licenses/i.test(body) && !body.includes('license.updated')).toBe(true);
  expect(LICENSE_CHANGE.test("db.from('issued_licenses').update({ tier })")).toBe(true);
});
