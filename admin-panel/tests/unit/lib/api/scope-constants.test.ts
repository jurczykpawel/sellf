// Guards against ALL_SCOPES (TS) drifting from the api_keys.scopes SQL DEFAULT. The schema snapshot is the
// state every migration builds (schema:check), so the newest DEFAULT is read there, whichever release set it.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { ALL_SCOPES } from '@/lib/api/scope-constants';

function extractDefaultScopes(snapshot: string): string[] {
  const match = snapshot.match(/CREATE TABLE public\.api_keys \([\s\S]*?scopes jsonb DEFAULT jsonb_build_array\(([^)]+)\)/);
  if (!match) throw new Error('api_keys.scopes DEFAULT not found in schema snapshot');
  return Array.from(match[1].matchAll(/'([^']+)'/g), (m) => m[1]);
}

describe('scope-constants parity with the database default', () => {
  const snapshot = readFileSync(new URL('../../../../../supabase/schema.snapshot.sql', import.meta.url), 'utf8');
  const defaultScopes = extractDefaultScopes(snapshot);

  it('api_keys.scopes DEFAULT lists every concrete scope from ALL_SCOPES', () => {
    expect(new Set(defaultScopes)).toEqual(new Set(ALL_SCOPES));
  });

  it('api_keys.scopes DEFAULT has no duplicates', () => {
    expect(defaultScopes.length).toBe(new Set(defaultScopes).size);
  });

  it('the history import scopes exist and are in the default', () => {
    expect(ALL_SCOPES).toEqual(expect.arrayContaining(['imports:read', 'imports:write']));
  });
});
