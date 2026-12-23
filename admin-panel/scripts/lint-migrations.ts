#!/usr/bin/env bun
/**
 * Migration lint: every function a migration creates for the first time, or drops and creates anew, needs a
 * matching REVOKE EXECUTE … FROM PUBLIC (and anon, authenticated unless granted) in the same file.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ORDER_FILE,
  changedReleasedFiles,
  checkMigrationOrder,
  checkReleaseSize,
  parseOrderFile,
  readReleasedMigrations,
  resolveReleaseBase,
} from './migration-order';

// CREATE, DROP and RENAME of functions, in the order a file runs them.
const FUNCTION_STATEMENT_RE =
  /\b(CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION|DROP\s+FUNCTION(?:\s+IF\s+EXISTS)?)\s+([\w".]+)|\bALTER\s+FUNCTION\s+([\w".]+)\s*\([^)]*\)\s*RENAME\s+TO\s+([\w"]+)/gi;
// REVOKE EXECUTE|ALL ON FUNCTION <list> FROM <roles>; and the same GRANT … TO.
const PRIVILEGE_RE =
  /\b(REVOKE|GRANT)\s+(?:EXECUTE|ALL(?:\s+PRIVILEGES)?)\s+ON\s+FUNCTION\s+([^;]+?)\s+(?:FROM|TO)\s+([^;']+)/gi;

// 20260302000000_restrict_rpc_function_access.sql revoked every function that
// existed then; migrations up to it need no inline REVOKE.
const ENFORCE_FROM_TIMESTAMP = '20260302000001';

const ALLOW_LIST = new Set<string>([
  // Functions intentionally exposed to PUBLIC at the table-level. Empty for
  // now — extend only with code review.
]);

// Released migrations that create a function without the REVOKE. They are never
// edited; new migrations MUST include it — do not extend this set.
const KNOWN_MISSING_REVOKE_MIGRATIONS = new Set<string>([
  '20260306170242_add_rate_limit_to_grant_free_access.sql',
  '20260306180000_variant_group_pwyw_icon_fields.sql',
  '20260306190000_variant_groups_is_active.sql',
  '20260310175058_multi_order_bumps.sql',
  '20260625000000_product_bundles.sql',
  '20261110235900_release_2026_11_0_storefront_core.sql',
  '20261110235903_release_2026_11_0_orders_events.sql',
  '20261110235906_release_2026_11_0_fulfillment_orders.sql',
]);

export interface LintMissing {
  qualified: string;
  schema: string;
}

function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[^\n]*/g, '');
}

function stripDollarQuotedBlocks(sql: string): string {
  const tagRe = /\$([A-Za-z_][A-Za-z0-9_]*)?\$/g;
  let out = '';
  let i = 0;
  while (i < sql.length) {
    tagRe.lastIndex = i;
    const open = tagRe.exec(sql);
    if (!open) {
      out += sql.slice(i);
      break;
    }
    out += sql.slice(i, open.index);
    const tag = open[0];
    const closeIdx = sql.indexOf(tag, open.index + tag.length);
    if (closeIdx === -1) {
      // Unclosed quote — keep the rest verbatim so the file at least parses
      // through the lint pipeline.
      out += sql.slice(open.index);
      break;
    }
    i = closeIdx + tag.length;
  }
  return out;
}

const TOP_LEVEL_TXN_RE = /^\s*(BEGIN|COMMIT|ROLLBACK|END)\s*;\s*$/gim;

export function lintSqlForTopLevelTransaction(sql: string): string[] {
  const stripped = stripDollarQuotedBlocks(stripSqlComments(sql));
  const offenders: string[] = [];
  for (const m of stripped.matchAll(TOP_LEVEL_TXN_RE)) {
    offenders.push(m[1].toUpperCase());
  }
  return offenders;
}

const UNQUALIFIED_CREATE_RE =
  /\bCREATE\s+(?:OR\s+REPLACE\s+)?(FUNCTION|TABLE|VIEW|MATERIALIZED\s+VIEW|INDEX|TYPE|SEQUENCE|TRIGGER|POLICY|STATISTICS)\s+(?!IF\s+NOT\s+EXISTS\s+)(?!IF\s+EXISTS\s+)([^\s(]+)/gi;

export function lintSqlForUnqualifiedCreate(sql: string): string[] {
  const stripped = stripDollarQuotedBlocks(stripSqlComments(sql));
  const offenders: string[] = [];
  for (const m of stripped.matchAll(UNQUALIFIED_CREATE_RE)) {
    const kind = m[1].toUpperCase();
    const target = m[2];
    // POLICY targets follow `ON <schema>.<table>`, not <schema>.<policy>.
    // Skip — the policy itself is namespaced by the parent table.
    if (kind === 'POLICY') continue;
    // INDEX / TRIGGER / TYPE often use unqualified names and rely on the
    // parent table's schema or default search_path. Lint only the CREATE
    // forms that take a schema-qualified target.
    if (kind === 'INDEX' || kind === 'TRIGGER') continue;
    if (target.includes('.')) continue;
    offenders.push(`${kind} ${target}`);
  }
  return offenders;
}

/** D-057: inspect function bodies too; production SQL cannot depend on the extension. */
export function lintSqlForPgJsonschema(sql: string): string[] {
  return [...stripSqlComments(sql).matchAll(/\bCREATE\s+EXTENSION\s+(?:IF\s+NOT\s+EXISTS\s+)?"?pg_jsonschema"?\b|\bjsonb_matches_schema\b/gi)].map(match => match[0]);
}

/** `"public"."Name"(…)` → `public.name`; an unqualified name is in public. */
function functionName(reference: string): string {
  const name = reference.replace(/"/g, '').trim().toLowerCase();
  return name.includes('.') ? name : `public.${name}`;
}

/**
 * Functions of `public` that this file creates for the first time (not in `existing`, the functions of the
 * earlier migrations) or drops and creates anew, without closing them: the REVOKE must name PUBLIC, and anon
 * and authenticated unless the file grants them. `existing` is updated to the state after this file.
 */
export function lintSqlForMissingRevoke(_file: string, sql: string, existing = new Set<string>()): LintMissing[] {
  const code = stripSqlComments(sql);
  const dropped = new Set<string>();
  const fresh = new Set<string>();
  for (const [, verb, reference, renamed, newName] of code.matchAll(FUNCTION_STATEMENT_RE)) {
    if (renamed) {
      existing.add(functionName(`${functionName(renamed).split('.')[0]}.${newName}`));
    } else if (/^DROP/i.test(verb)) {
      dropped.add(functionName(reference));
    } else {
      const name = functionName(reference);
      if (name.startsWith('public.') && (dropped.has(name) || !existing.has(name))) fresh.add(name);
      existing.add(name);
    }
  }

  const closed = new Map<string, Set<string>>();
  for (const [, , list, roles] of code.matchAll(PRIVILEGE_RE)) {
    const named = roles.toLowerCase().replace(/"/g, '').match(/\w+/g) ?? [];
    // Argument lists first, so their commas do not split the function list.
    for (const reference of list.replace(/\([^()]*(?:\([^()]*\))?[^()]*\)/g, '').split(',')) {
      const name = functionName(reference);
      closed.set(name, new Set([...(closed.get(name) ?? []), ...named]));
    }
  }
  const revokesPublic = new Set([...code.matchAll(PRIVILEGE_RE)]
    .filter(([, verb, , roles]) => verb.toUpperCase() === 'REVOKE' && /\bpublic\b/i.test(roles))
    .flatMap(([, , list]) => list.replace(/\([^()]*(?:\([^()]*\))?[^()]*\)/g, '').split(',').map(functionName)));

  return [...fresh]
    .filter((name) => !ALLOW_LIST.has(name))
    .filter((name) => !revokesPublic.has(name) || !['anon', 'authenticated'].every((role) => closed.get(name)!.has(role)))
    .map((qualified) => ({ qualified, schema: qualified.split('.')[0] }));
}

function migrationTimestamp(filename: string): string | null {
  const match = filename.match(/^(\d{14})_/);
  return match ? match[1] : null;
}

// Legacy migrations applied via Management API before apply_migration RPC was the upgrade path.
const KNOWN_RPC_INCOMPAT_MIGRATIONS = new Set<string>([
  '20260318100000_fix_digest_schema_qualification.sql',
  '20260319000000_is_admin_service_role_bypass.sql',
]);

/** docs/agents/migrations.md, Release migration policy point 2 (hard limit per release). */
const RELEASE_MIGRATION_LIMIT = 8;

function main() {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const migrationsDir = resolve(scriptDir, '../../supabase/migrations');
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  const functions = new Set<string>();
  let failures = 0;
  let skipped = 0;
  let knownDebt = 0;
  for (const file of files) {
    const sql = readFileSync(resolve(migrationsDir, file), 'utf8');
    const extensionOffenders = lintSqlForPgJsonschema(sql);
    if (extensionOffenders.length) {
      failures++;
      console.error(`✖ ${file}: D-057 forbids pg_jsonschema dependencies (${extensionOffenders.join(', ')})`);
    }
    const ts = migrationTimestamp(file);
    if (!ts || ts < ENFORCE_FROM_TIMESTAMP) {
      lintSqlForMissingRevoke(file, sql, functions);
      skipped++;
      continue;
    }
    const missing = lintSqlForMissingRevoke(file, sql, functions);
    if (missing.length > 0) {
      const list = missing.map((m) => m.qualified).join(', ');
      if (KNOWN_MISSING_REVOKE_MIGRATIONS.has(file)) {
        knownDebt++;
        console.warn(`⚠ ${file}: missing REVOKE EXECUTE for ${list} (known debt)`);
      } else {
        failures++;
        console.error(`✖ ${file}: missing REVOKE EXECUTE for ${list}`);
      }
    }

    const txnOffenders = lintSqlForTopLevelTransaction(sql);
    if (txnOffenders.length > 0) {
      const list = [...new Set(txnOffenders)].join(', ');
      if (KNOWN_RPC_INCOMPAT_MIGRATIONS.has(file)) {
        knownDebt++;
        console.warn(`⚠ ${file}: top-level transaction commands (${list}) — incompatible with apply_migration RPC (known debt)`);
      } else {
        failures++;
        console.error(`✖ ${file}: top-level transaction commands (${list}) — apply_migration RPC executes via EXECUTE and rejects BEGIN/COMMIT/ROLLBACK with SQLSTATE 0A000`);
      }
    }

    const unqualOffenders = lintSqlForUnqualifiedCreate(sql);
    if (unqualOffenders.length > 0) {
      const list = unqualOffenders.join(', ');
      if (KNOWN_RPC_INCOMPAT_MIGRATIONS.has(file)) {
        knownDebt++;
        console.warn(`⚠ ${file}: unqualified CREATE (${list}) — incompatible with apply_migration RPC (known debt)`);
      } else {
        failures++;
        console.error(`✖ ${file}: unqualified CREATE (${list}) — apply_migration RPC runs with SET search_path = '' and rejects unqualified names with SQLSTATE 3F000`);
      }
    }
  }
  const repoRoot = resolve(scriptDir, '../..');
  const orderPath = resolve(repoRoot, ORDER_FILE);
  let releaseBase = '';
  try {
    if (!existsSync(orderPath)) throw new Error(`${ORDER_FILE} is missing`);
    releaseBase = resolveReleaseBase(repoRoot);
    const released = readReleasedMigrations(repoRoot, releaseBase);
    const order = parseOrderFile(readFileSync(orderPath, 'utf8'));
    const orderErrors = checkMigrationOrder({
      order,
      files,
      released,
      releasedChanged: changedReleasedFiles(repoRoot, released),
    });
    // --release (release build): the cycle's migrations must already be consolidated.
    if (process.argv.includes('--release')) orderErrors.push(...checkReleaseSize(order, released, RELEASE_MIGRATION_LIMIT));
    for (const error of orderErrors) {
      failures++;
      console.error(`✖ ${error}`);
    }
  } catch (error) {
    failures++;
    console.error(`✖ migration order: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }

  if (failures > 0) {
    console.error(`\nLint failed for ${failures} migration finding(s). New migrations must satisfy all lint rules.`);
    process.exit(1);
  }
  const summary = `Checked ${files.length - skipped} migrations (${skipped} grandfathered, ${knownDebt} legacy debt); ${ORDER_FILE} append-only since ${releaseBase}.`;
  console.log(`✓ ${summary}`);
}

if (import.meta.main) main();
