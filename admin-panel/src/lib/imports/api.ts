/**
 * History import over API v1: request and response schemas, the per-item checks done before the database,
 * account creation without mail, the call of `import_history_items` (retried on deadlock), and deleting the
 * accounts of a reverted batch.
 *
 * Amounts are minor units on the API (like webhooks, `amountUnit: 'minor'`) and are passed to the database
 * unchanged; the only conversion (order lines to major units) is in `import_history_order` with
 * `currency_minor_factor`, so zero-decimal currencies (JPY) keep their amount.
 * @see src/app/api/v1/imports/
 * @see ./order-details.ts
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W415: import RPC, W417: import API, W421: complete/revert)
 */
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPPORTED_CURRENCY_CODES } from '@/lib/constants';
import { importOrderDetails } from '@/lib/imports/order-details';
import type { FieldError } from '@/lib/checkout-modules/registry';
import type { ImportOrderProduct } from '@/lib/imports/order-details';

// ===== SCHEMAS =====

const ref = z.string().min(1).max(64).describe('Number of the item in the previous shop; with the batch source_system it identifies the item for repeats');
const email = z.email().max(254).describe('Buyer e-mail; an account is created (confirmed, no mail sent) when none exists');
const time = z.string().max(40).describe('ISO 8601 time with offset, e.g. 2026-03-12T10:15:00Z');
const minor = z.number().int().min(0).max(99999999).describe('Minor units (e.g. 19900 = 199.00 PLN; 1000 = 1000 JPY)');
const product = z.string().min(1).max(200).describe('Product UUID or slug (archived products too); create products first with create_product');

export const IMPORT_SOURCE_SYSTEM_PATTERN = /^[a-z][a-z0-9_-]{1,31}$/;

export const importBatchCreateSchema = z.strictObject({
  source_system: z.string().regex(IMPORT_SOURCE_SYSTEM_PATTERN).describe('Name of the previous shop, e.g. woocommerce; items are idempotent per source_system, kind and ref'),
  label: z.string().max(200).optional().describe('Free text shown with the batch'),
});

const customerItem = z.strictObject({
  kind: z.literal('customer'), ref, email,
  name: z.string().max(200).optional().describe('Full name, stored on a newly created account'),
  locale: z.enum(['en', 'pl']).optional().describe('Language for mails and webhooks; set on an account that has none'),
});

const orderLine = z.strictObject({
  product,
  quantity: z.number().int().min(1).max(100).optional().describe('Default 1'),
  unit_price: minor,
  name: z.string().max(500).optional().describe('Line name from the previous shop; default the product name'),
  session: z.string().max(40).nullable().optional().describe('Optional event date of the product: its UUID or start time. Omit it for past dates that are not set up in Sellf; a given date must exist in the product'),
});

const orderAccess = z.strictObject({
  product,
  granted_at: time.optional().describe('Default paid_at'),
  expires_at: time.nullable().optional().describe('Omit or null for lifetime access'),
});

const orderInvoice = z.strictObject({
  provider: z.literal('fakturownia'),
  provider_domain: z.string().min(1).max(253),
  number: z.string().min(1).max(100),
  view_url: z.string().max(2000).describe('https link to the invoice'),
  provider_invoice_id: z.string().max(100).optional(),
  status: z.enum(['issued', 'corrected']).optional(),
});

const orderItem = z.strictObject({
  kind: z.literal('order'), ref, email,
  placed_at: time,
  paid_at: time.optional().describe('Default placed_at'),
  currency: z.string().regex(/^[A-Za-z]{3}$/).refine(code => (SUPPORTED_CURRENCY_CODES as readonly string[]).includes(code.toUpperCase()))
    .describe(`ISO 4217 code Sellf supports: ${SUPPORTED_CURRENCY_CODES.join(', ')}`),
  total: minor.describe('Order total in minor units; equals the sum of quantity × unit_price of the lines'),
  status: z.enum(['paid', 'refunded', 'partially_refunded']),
  refunded_total: minor.optional().describe('Required for partially_refunded; default the total for refunded'),
  refunded_at: time.nullable().optional(),
  gateway: z.string().max(64).optional().describe('Payment gateway label of the previous shop, e.g. Tpay'),
  provider_payment_ref: z.string().max(128).optional().describe('Payment number at the operator, shown with the order'),
  lines: z.array(orderLine).min(1).max(100).describe('First line = main product, the others are add-ons; one line per product'),
  modules: z.unknown().optional().describe('Checkout module values in the checkout submit shape, validated with the main product checkout profile, e.g. { "buyer": { "type": "organization", … }, "phone": "+48…", "participants": [ … ] }'),
  custom_field_values: z.unknown().optional().describe('Answers to the main product custom checkout fields: { fieldId: text }'),
  invoice: orderInvoice.optional().describe('Invoice already issued in Fakturownia; kept as issued, never issued again'),
  attribution: z.object({}).loose().optional().describe('Purchase source snapshot (UTM, referrer, consent) as Sellf stores it'),
  access: z.array(orderAccess).max(100).optional().describe('Access granted with the order, for products of its lines or their bundle components; not for refunded orders'),
});

const accessItem = z.strictObject({
  kind: z.literal('access'), ref, email, product,
  granted_at: time,
  expires_at: time.nullable().optional(),
});

export const importItemSchema = z.discriminatedUnion('kind', [customerItem, orderItem, accessItem]);
export type ImportItem = z.infer<typeof importItemSchema>;

/** Documented request body; the route checks the envelope first and every item on its own, so one bad item never fails the others. */
export const importItemsRequestSchema = z.strictObject({ items: z.array(importItemSchema).min(1).max(100) });
export const importItemsEnvelopeSchema = z.strictObject({ items: z.array(z.unknown()).min(1).max(100) });
export const importItemsQuerySchema = z.object({ dry_run: z.enum(['true', 'false']).optional().describe('true: check everything, keep nothing and create no account') });

const outcome = z.enum(['created', 'unchanged', 'conflict', 'invalid']);
const kind = z.enum(['customer', 'order', 'access']);
export const importItemResultSchema = z.object({
  kind: z.string().nullable(), ref: z.string().nullable(), outcome,
  target_id: z.uuid().nullable().optional().describe('Account, order or access; null in a dry run'),
  order_number: z.number().int().nullable().optional(),
  error_code: z.string().optional().describe('e.g. invalid_item, invalid_order_details, invalid_custom_fields, customer_missing, lines_total_mismatch, product_not_found, content_differs, access_exists, order_exists'),
  errors: z.array(z.object({ field: z.string(), code: z.string(), maximum: z.number().optional() })).optional().describe('Field errors of invalid_item, invalid_order_details or invalid_custom_fields'),
  account: z.enum(['created', 'would_create']).optional().describe('created: this request created the account; would_create (dry run): the real run creates it, and only then checks the items of that e-mail (they answer customer_missing in the dry run)'),
  access: z.array(z.object({ product: z.string(), outcome, error_code: z.string().optional() })).optional(),
});
const counts = z.object({ created: z.number().int(), unchanged: z.number().int(), conflict: z.number().int(), invalid: z.number().int() });
export const importItemsResponseSchema = z.object({ batch_id: z.uuid(), dry_run: z.boolean(), results: z.array(importItemResultSchema), counts });

export const importBatchSchema = z.object({
  id: z.uuid(), source_system: z.string(), label: z.string().nullable(), status: z.enum(['open', 'completed', 'reverted']),
  created_at: z.string(), completed_at: z.string().nullable(), reverted_at: z.string().nullable(),
});
const reportFields = {
  counts: z.record(kind, counts).describe('Item outcomes per kind, each item once (an item sent again in the batch counts with its best result: created, else the latest)'),
  unidentified: z.number().int().describe('Invalid items without a usable kind'),
  totals: z.array(z.object({ currency: z.string(), orders: z.number().int(), amount: z.number(), refunded: z.number() })).describe('Imported orders per currency, minor units'),
  placed_from: z.string().nullable(), placed_to: z.string().nullable(),
};
export const importRevertBlockerSchema = z.object({
  kind: z.enum(['order_changed', 'order_refunded', 'order_refund_requested', 'order_invoiced', 'order_disputed', 'license_issued', 'access_changed', 'account_signed_in'])
    .describe('What was built on the batch: an order changed, refunded, refund requested, invoiced in Sellf or disputed; a license issued; an access changed; an account the batch created signed in'),
  id: z.uuid().describe('The order, license, access or account'),
  order_number: z.number().int().optional(), source_ref: z.string().optional(), email: z.string().optional(),
});
const importRemovedSchema = z.object({ orders: z.number().int(), access: z.number().int(), invoices: z.number().int(), items: z.number().int() });
export const importBatchReportSchema = importBatchSchema.extend({
  ...reportFields,
  revert_blockers: z.array(importRevertBlockerSchema).describe('What revert_import would refuse because of; empty when the batch can be reverted (and for a reverted batch)'),
  removed: importRemovedSchema.optional().describe('Reverted batch only: what the revert deleted. Its report is the one the batch had when it was reverted'),
});
export const importCompleteResponseSchema = importBatchSchema.extend({
  summary: z.object(reportFields).describe('The report when the batch was completed; import.completed carries the same'),
});
const importAccount = z.object({ id: z.uuid(), email: z.string().nullable() });
export const importRevertResponseSchema = importBatchSchema.extend({
  already_reverted: z.boolean().describe('true: the batch was reverted earlier and this call only retried deleting its accounts'),
  removed: importRemovedSchema.nullable()
    .describe('What this call removed; null for a repeat'),
  accounts: z.object({
    deleted: z.array(importAccount),
    retained: z.array(importAccount.extend({ reason: z.enum(['signed_in', 'has_data_outside_import']) }))
      .describe('Kept: signed in, or holds something from outside the batch (e.g. an earlier guest purchase in Sellf the new account claimed)'),
    failed: z.array(importAccount.extend({ error: z.string() })).describe('Not deleted now; repeat revert_import to retry'),
  }).describe('The accounts the batch created'),
});
export const importItemRowSchema = z.object({
  id: z.number().int(), kind: kind.nullable(), ref: z.string().nullable().describe('null (like kind) for an invalid item without a usable value'),
  outcome, target_id: z.uuid().nullable(), error_code: z.string().nullable(), created_at: z.string(),
});
export const importItemsListQuerySchema = z.object({
  outcome: outcome.optional(), kind: kind.optional(),
  cursor: z.string().optional().describe('Opaque cursor from pagination.next_cursor'),
  limit: z.number().int().min(1).max(100).optional().describe('Page size (default 20, max 100)'),
});

// ===== ITEM PREPARATION =====

export interface PreparedItems {
  /** Items as the database receives them: `modules` replaced by the validated `order_details`. */
  items: unknown[];
  /** Error code per item refused here (recorded invalid by the database), null otherwise. */
  rejections: (string | null)[];
  errors: (FieldError[] | null)[];
}

/** First-line product reference of every order item, for loading the products whose checkout validates it. */
export function mainProductRefs(raw: readonly unknown[]): string[] {
  const refs = raw.map(item => {
    const parsed = orderItem.safeParse(item);
    return parsed.success ? parsed.data.lines[0].product : null;
  });
  return [...new Set(refs.filter((r): r is string => r !== null))];
}

/**
 * Checks every item with its schema and every order's module values and custom answers with the checkout's own
 * schemas (always, not only when present). `products` maps a product UUID or slug to its checkout configuration.
 */
export function prepareImportItems(raw: readonly unknown[], products: ReadonlyMap<string, ImportOrderProduct>): PreparedItems {
  const prepared: PreparedItems = { items: [], rejections: [], errors: [] };
  const refuse = (item: unknown, code: string, errors: FieldError[]) => {
    prepared.items.push(item); prepared.rejections.push(code); prepared.errors.push(errors);
  };
  for (const item of raw) {
    const parsed = importItemSchema.safeParse(item);
    if (!parsed.success) {
      refuse(item, 'invalid_item', parsed.error.issues.map(issue => ({ field: issue.path.join('.') || 'item', code: issue.code })));
      continue;
    }
    if (parsed.data.kind !== 'order') {
      prepared.items.push(parsed.data); prepared.rejections.push(null); prepared.errors.push(null);
      continue;
    }
    const { modules, custom_field_values: answers, ...order } = parsed.data;
    const main = products.get(order.lines[0].product) ?? products.get(order.lines[0].product.toLowerCase());
    if (!main) { refuse(item, 'product_not_found', [{ field: 'lines.0.product', code: 'not_found' }]); continue; }
    const details = importOrderDetails(main, { modules, custom_field_values: answers, quantity: order.lines[0].quantity ?? 1, currency: order.currency.toUpperCase() });
    if (!details.ok) { refuse(item, details.error_code, details.errors); continue; }
    prepared.items.push({ ...order, ...(details.order_details ? { order_details: details.order_details } : {}), custom_field_values: details.custom_field_values });
    prepared.rejections.push(null); prepared.errors.push(null);
  }
  return prepared;
}

// ===== ACCOUNTS =====

export interface ImportAccount { email: string; ref: string; name?: string; locale?: 'en' | 'pl' }

/** One account per e-mail of the items not refused; a customer item names it (ref, name, locale) before other kinds. */
export function accountsToEnsure(items: readonly unknown[], rejections: readonly (string | null)[]): ImportAccount[] {
  const accounts = new Map<string, ImportAccount>();
  items.forEach((item, index) => {
    if (rejections[index]) return;
    const entry = item as ImportItem;
    const key = entry.email.trim().toLowerCase();
    const known = accounts.get(key);
    if (known && (known.name !== undefined || entry.kind !== 'customer')) return;
    accounts.set(key, entry.kind === 'customer'
      ? { email: key, ref: entry.ref, name: entry.name, locale: entry.locale }
      : known ?? { email: key, ref: entry.ref });
  });
  return [...accounts.values()];
}

const ACCOUNT_CONCURRENCY = 5;

/**
 * Creates the missing accounts confirmed and without any mail (no invitation, no link); an existing account is
 * left as it is. `app_metadata.sellf_import` marks who created it for the report and for reverting the batch.
 * Returns the e-mails this call created. Any other auth error is thrown: the request is technical-failed and safe
 * to repeat, because accounts are found by e-mail.
 */
export async function ensureImportAccounts(admin: SupabaseClient, accounts: readonly ImportAccount[],
  batch: { id: string; source_system: string }): Promise<Set<string>> {
  const created = new Set<string>();
  const queue = [...accounts];
  const worker = async () => {
    for (let account = queue.shift(); account; account = queue.shift()) {
      const { error } = await admin.auth.admin.createUser({
        email: account.email, email_confirm: true,
        user_metadata: { ...(account.name ? { full_name: account.name } : {}), ...(account.locale ? { locale: account.locale } : {}) },
        app_metadata: { sellf_import: { batch: batch.id, source: batch.source_system, ref: account.ref } },
      });
      if (!error) { created.add(account.email); continue; }
      if ((error as { code?: string }).code === 'email_exists') continue;
      throw new Error(`[ensureImportAccounts] account creation failed: ${error.message}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(ACCOUNT_CONCURRENCY, queue.length) }, worker));
  return created;
}

/** Dry run: the e-mails of `accounts` that have no account yet (the real run would create them). */
export async function findMissingAccounts(admin: SupabaseClient, accounts: readonly ImportAccount[]): Promise<Set<string>> {
  const missing = new Set<string>();
  const queue = [...accounts];
  const worker = async () => {
    for (let account = queue.shift(); account; account = queue.shift()) {
      const { data, error } = await admin.rpc('find_user_id_by_email', { p_email: account.email });
      if (error) throw new Error(`[findMissingAccounts] lookup failed: ${error.message}`);
      if (!data) missing.add(account.email);
    }
  };
  await Promise.all(Array.from({ length: Math.min(ACCOUNT_CONCURRENCY, queue.length) }, worker));
  return missing;
}

/** An account a batch created, as revert_import_batch lists it. */
export interface ImportBatchAccount { id: string; email: string | null; action: 'delete' | 'retain'; reason?: 'signed_in' | 'has_data_outside_import' }
export interface ImportAccountsOutcome {
  deleted: Array<{ id: string; email: string | null }>;
  retained: Array<{ id: string; email: string | null; reason: 'signed_in' | 'has_data_outside_import' }>;
  failed: Array<{ id: string; email: string | null; error: string }>;
}

/**
 * Deletes the accounts a reverted batch created (`auth.admin.deleteUser`, users.md). The database listed them a moment
 * ago; each is checked again right before (`import_account_retention`), so one that signed in or got anything (e.g. a
 * purchase) since is kept. A failure is reported, not thrown: repeating the revert retries it.
 */
export async function deleteImportAccounts(admin: SupabaseClient, accounts: readonly ImportBatchAccount[]): Promise<ImportAccountsOutcome> {
  const outcome: ImportAccountsOutcome = { deleted: [], retained: [], failed: [] };
  const queue = accounts.filter(account => {
    if (account.action === 'delete') return true;
    outcome.retained.push({ id: account.id, email: account.email, reason: account.reason ?? 'has_data_outside_import' });
    return false;
  });
  const worker = async () => {
    for (let account = queue.shift(); account; account = queue.shift()) {
      const retention = await admin.rpc('import_account_retention', { p_user: account.id });
      if (retention.error) { outcome.failed.push({ id: account.id, email: account.email, error: retention.error.message }); continue; }
      if (retention.data) { outcome.retained.push({ id: account.id, email: account.email, reason: retention.data as NonNullable<ImportBatchAccount['reason']> }); continue; }
      const { error } = await admin.auth.admin.deleteUser(account.id);
      if (error) outcome.failed.push({ id: account.id, email: account.email, error: error.message });
      else outcome.deleted.push({ id: account.id, email: account.email });
    }
  };
  await Promise.all(Array.from({ length: Math.min(ACCOUNT_CONCURRENCY, queue.length) }, worker));
  for (const list of [outcome.deleted, outcome.retained, outcome.failed]) list.sort((a, b) => a.id.localeCompare(b.id));
  return outcome;
}

// ===== ITEM CURSOR =====

/** Items are listed in the order they were recorded (bigint id); the cursor is the last id seen. */
export function encodeItemsCursor(id: number): string {
  return Buffer.from(JSON.stringify({ after: id })).toString('base64url');
}

export function decodeItemsCursor(cursor: string): number | null {
  try {
    const after = (JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { after?: unknown }).after;
    return typeof after === 'number' && Number.isSafeInteger(after) && after >= 0 ? after : null;
  } catch {
    return null;
  }
}

// ===== DATABASE CALL =====

export interface ImportRpcResult {
  batch_id: string;
  dry_run: boolean;
  results: Array<z.infer<typeof importItemResultSchema>>;
  counts: z.infer<typeof counts>;
}

export const IMPORT_RPC_ATTEMPTS = 3;
const DEADLOCK = '40P01';

/**
 * `import_history_items`, repeated on a deadlock (two requests locking the same buyers in a different order): the
 * transaction was rolled back, so a repeat is safe. Other errors are returned for the route to map.
 */
export async function callImportHistoryItems(admin: SupabaseClient, args: { batch: string; items: unknown[]; rejections: (string | null)[]; dryRun: boolean; actor?: string; apiKeyId?: string },
  attempts: number = IMPORT_RPC_ATTEMPTS): Promise<{ data: ImportRpcResult | null; error: { code?: string; message: string } | null }> {
  let last: { data: ImportRpcResult | null; error: { code?: string; message: string } | null } = { data: null, error: null };
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const { data, error } = await admin.rpc('import_history_items', {
      p_batch: args.batch, p_items: args.items, p_dry_run: args.dryRun,
      p_rejections: args.rejections.some(Boolean) ? args.rejections : null,
      ...(args.actor ? { p_actor: args.actor } : {}), ...(args.apiKeyId ? { p_api_key_id: args.apiKeyId } : {}),
    });
    last = { data: data as ImportRpcResult | null, error };
    if (error?.code !== DEADLOCK) return last;
    await new Promise(resolve => setTimeout(resolve, 50 * attempt));
  }
  return last;
}

/** Adds the API-side details to the database answer: field errors of refused items and the accounts. */
export function mergeImportResults(rpc: ImportRpcResult, prepared: PreparedItems, accounts: { created: Set<string>; missing: Set<string> }): ImportRpcResult {
  const results = rpc.results.map((result, index) => {
    const errors = prepared.errors[index];
    const item = prepared.items[index] as { email?: unknown };
    const key = typeof item?.email === 'string' ? item.email.trim().toLowerCase() : null;
    let merged = errors ? { ...result, errors } : result;
    if (key && accounts.created.has(key)) merged = { ...merged, account: 'created' as const };
    if (key && accounts.missing.has(key)) {
      merged = { ...merged, account: 'would_create' as const };
      // What the real run does for a customer: creates the account and records it as created by this import.
      if (result.kind === 'customer' && result.error_code === 'customer_missing') {
        merged = { ...merged, outcome: 'created', target_id: null };
        delete merged.error_code;
      }
    }
    return merged;
  });
  const tally = { created: 0, unchanged: 0, conflict: 0, invalid: 0 };
  for (const result of results) tally[result.outcome] += 1;
  return { ...rpc, results, counts: tally };
}
