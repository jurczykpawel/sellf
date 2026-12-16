/** W429b: one list of license revocation reasons; the database CHECK and every document name the same ones. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LICENSE_REVOCATION_REASONS } from '@/lib/license-keys/revoke';

const REPO = path.resolve(__dirname, '../../../..');
const read = (file: string) => readFileSync(path.join(REPO, file), 'utf8');

describe('license revocation reasons', () => {
  it('equal the CHECK constraint of issued_licenses in the schema snapshot', () => {
    const check = /issued_licenses_revocation_reason_check CHECK \(\(revocation_reason = ANY \(ARRAY\[([^\]]+)\]/.exec(read('supabase/schema.snapshot.sql'));
    const reasons = [...check![1].matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]);
    expect([...reasons].sort()).toEqual([...LICENSE_REVOCATION_REASONS].sort());
  });

  it.each([
    'docs-site/src/content/docs/license-integration.md',
    'docs-site/src/content/docs/pl/license-integration.md',
    'docs-site/src/content/docs/webhooks.md',
    'docs-site/src/content/docs/pl/webhooks.md',
    'docs/domain-glossary.md',
    'docs/agents/features/license-keys.md',
  ])('%s names every reason', (file) => {
    const text = read(file);
    for (const reason of LICENSE_REVOCATION_REASONS) expect(text, `${file}: ${reason}`).toContain(reason);
  });
});
