/**
 * API v1 operation registry: the single description of every `/api/v1` route.
 *
 * One entry per route handler (method + path). Request bodies, query objects and
 * responses reference the zod validators the routes themselves use, so the OpenAPI
 * document (`GET /api/v1/openapi.json`) cannot drift into a second copy. Where a route
 * still validates by hand, the entry carries a short `bodyHint` instead of a schema.
 *
 * Adding a route without an entry here fails `tests/unit/lib/api/openapi-contract.test.ts`
 * in CI, as does a wrong scope or an undeclared query parameter.
 *
 * @see ./spec.ts (document builder)
 * @see src/app/api/v1/openapi.json/route.ts
 */
import { dashboardResponse, revenueResponse, topProductsResponse } from '@/lib/payments/analytics-responses';
import { attributionResponse } from '@/lib/attribution/report';
import { savedIntegrationsResponse } from '@/lib/integrations/api-response';
import { systemStatusResponse, updateCheckResponse, upgradeStatusResponse } from '@/lib/system/api-responses';
import { keyListResponse, createdKeyResponse, keyDetailResponse, updatedKeyResponse, revokedKeyResponse, rotatedKeyResponse } from '@/lib/api/api-key-responses';
import { UpgradeStartResponse } from '@/lib/system/upgrade-response';
import { webhookResponses } from '@/lib/webhooks/api-responses';
import { z } from 'zod';
import { courseResponse, courseSavedResponse, courseWriteSchema } from '@/lib/course/api';
import { API_SCOPES, type ApiScope } from '@/lib/api/scope-constants';
import { ProductArchivedDTO, ProductCreateDTO, ProductDeletionImpactDTO, ProductRelationsDTO, ProductResponseDTO, ProductUpdateDTO } from '@/lib/api/dto/product';
import { tagResponse } from '@/lib/api/dto/tag';
import { bumpResponse, createdGroupResponse, groupResponse, offerResponse, savedOfferResponse } from '@/lib/api/dto/catalog-responses';
import { couponResponse, couponStatsResponse } from '@/lib/coupons/api-responses';
import { TAG_SORT_COLUMNS, TagCreateDTO, TagUpdateDTO } from '@/lib/api/dto/tag';
import { cocreatorPutSchema, cocreatorResponseSchema } from '@/lib/affiliates/cocreator/model';
import { attributionQuerySchema } from '@/lib/attribution/report';
import { externalConsentFields, externalConsentSchema } from '@/lib/consent/external/settings';
import { checkoutSettingsSchema } from '@/lib/checkout/invoice-recipient-setting';
import { accessLicenseSchema } from '@/lib/license-keys/access';
import { maintenanceChangeSchema, maintenanceStatusSchema } from '@/lib/maintenance/setting';
import { accessDetailResponse, accessResponse, listedUserResponse, revokedAccessResponse, updatedAccessResponse, userResponse } from '@/lib/api/user-responses';
import { issuedLicenseResponse, licenseResponse, listedLicenseResponse, revokedLicenseResponse } from '@/lib/license-keys/api-responses';
import { licenseRequestSchema } from '@/lib/license-keys/request';
import { cancelTransferResponse, transferOperationSchema, transferResponse } from '@/lib/orders/bank-transfer-admin';
import { exportFiltersSchema, paymentDateSchema } from '@/lib/payments/search';
import {
  importBatchCreateSchema, importBatchReportSchema, importBatchSchema, importCompleteResponseSchema, importItemRowSchema, importItemsListQuerySchema,
  importItemsQuerySchema, importItemsRequestSchema, importItemsResponseSchema, importRevertResponseSchema,
} from '@/lib/imports/api';
import { invoiceResponse } from '@/lib/invoicing/api-response';
import { lateTransferResponse } from '@/lib/orders/late-transfer-preview';
import { metadataResponse } from '@/lib/payments/api-responses';
import { paymentStatsQuery, paymentStatsResponse } from '@/lib/payments/statistics';
import { refundPaymentResponse, refundRequestListItemSchema, refundRequestResponse, reviewRefundResponse } from '@/lib/refunds/api-transform';
import { PRODUCT_SORT_COLUMNS } from '@/lib/validations/product';
import { validationResultSchema } from '@/lib/storefront-templates/json';
import { storefrontReadSchema } from '@/lib/storefront-templates/lifecycle';
import { mutationSchema } from '@/lib/storefront-templates/mutations';
import { offerOperationSchema } from '@/lib/storefront-templates/offer-lifecycle';
import { offerConfigSchema } from '@/lib/storefront-templates/phase2-contracts';
import { previewSchema } from '@/lib/storefront-templates/preview';
import { CONVERSION_TRACKING_MODES } from '@/lib/tracking/consent-mode';
import { configSchema, revisionSchema } from '@/lib/storefront-templates/schemas';
import { templateCredentialInputSchema, templateLicenseStatusSchema } from '@/lib/storefront-templates/template-credentials';

// ===== TYPES =====

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type AnyObject = z.ZodObject<z.ZodRawShape>;

/** Operation groups, with the description an agent reads before choosing an operation. */
export const API_TAGS = {
  Products: 'Catalogue items: price, delivery, checkout modules, licensing, subscriptions. DELETE archives a product that has history; restore brings it back.',
  Offers: 'The sales page of one product ("offer"): read, edit the draft, validate, preview, publish, roll back. Every write carries expectedRevision (optimistic locking).',
  Templates: 'The storefront (shop home page) template: same lifecycle as offers, plus capabilities and private template license keys.',
  Catalog: 'Tags and variant groups that organise products.',
  Upsells: 'Order bumps (extra product in the checkout) and one-time offers (OTO, shown after purchase).',
  Coupons: 'Discount codes and their usage.',
  Payments: 'Orders and transactions: list, details, metadata, refunds, bank-transfer handling, CSV export.',
  Refunds: 'Refund requests submitted by buyers: review, approve or reject.',
  Users: 'Buyers and their product access (grant, extend, revoke; optional license on grant/revoke).',
  Licenses: 'Signed license keys for licensed products: issue, read, revoke (Pro).',
  Imports: 'History import from another shop: open a batch, send customers, orders and access (100 per request, dry_run first), read the report, complete it (one import.completed webhook) or revert it. '
    + 'Imported orders and access send no mail, webhook, invoice or commission. One exception: a new account for an e-mail that bought in Sellf as a guest before claims that purchase, as at any sign-up, and that sends access.granted for it.',
  Webhooks: 'Outgoing signed webhooks: endpoints, delivery logs, retries, abandoned business events.',
  Analytics: 'Read-only sales metrics and purchase attribution.',
  Settings: 'Shop-level settings: checkout options and tracking/consent integrations.',
  System: 'Instance status, maintenance mode and self-upgrade.',
  'API keys': 'Key management. Panel session only: an API key cannot manage keys.',
  Meta: 'This API description.',
} as const;
export type ApiTag = keyof typeof API_TAGS;

/** Groups whose operations must carry full zod schemas (owner decision 11.1, stage 1). */
export const FULL_SCHEMA_TAGS: readonly ApiTag[] = ['Products', 'Offers', 'Templates'];

export interface ApiOperation {
  operationId: string;
  method: HttpMethod;
  /** OpenAPI path relative to `/api/v1`, e.g. `/products/{id}`. */
  path: string;
  tag: ApiTag;
  summary: string;
  description?: string;
  /** API-key scope the route checks. Absent only together with `auth`. */
  scope?: ApiScope;
  /** A second scope the route also checks: the key needs both. */
  extraScope?: ApiScope;
  /** `session`: admin panel only (no API key); `public`: no authentication. */
  auth?: 'session' | 'public';
  query?: AnyObject;
  /** Request headers the route reads (besides authentication), e.g. Idempotency-Key. */
  headers?: AnyObject;
  /** `query` is the zod object the route itself parses (static query check skipped). */
  queryFromRoute?: boolean;
  /** JSON request body, from the route's own validator. */
  body?: z.ZodType;
  /** Fields of a body the route still validates by hand (documented, not a schema). */
  bodyHint?: string;
  /** Write operation without a body. */
  noBody?: boolean;
  /** Success payload (inside `data` unless `envelope` says otherwise). */
  response?: z.ZodType;
  /** `data` (default) `{ data }`, `list` `{ data: [], pagination }`, `raw` bare JSON, `empty` 204, `csv` text/csv. */
  envelope?: 'data' | 'list' | 'raw' | 'empty' | 'csv';
  /** Success status codes (default 200). */
  status?: number[];
  /** Documented error answers besides the common ones, status → description. */
  errors?: Record<number, string>;
  /** Hide from the generated MCP layer (W221b). */
  mcpExclude?: boolean;
}

// ===== SHARED FRAGMENTS =====

const cursor = z.string().optional().describe('Opaque cursor from pagination.next_cursor');
const limit = z.number().int().min(1).max(100).optional().describe('Page size (default 20, max 100)');
const page = { cursor, limit };
const uuid = z.uuid();
const sortOrder = z.enum(['asc', 'desc']).optional();

/** One operation of a lifecycle union (`operation` / `action` discriminator), without the routed fields. */
function unionOption(options: readonly AnyObject[], discriminator: string, value: string, drop: string[] = []): AnyObject {
  const option = options.find((candidate) => (candidate.shape[discriminator] as z.ZodLiteral | undefined)?.value === value);
  if (!option) throw new Error(`[openapi] no ${discriminator}=${value} in lifecycle schema`);
  // Rebuilt from the shape (`.omit` refuses refined objects); refinements stay enforced by the route.
  const hidden = new Set([discriminator, ...drop]);
  const shape = Object.fromEntries(Object.entries(option.shape).filter(([field]) => !hidden.has(field)));
  return (option.def.catchall?._zod.def.type === 'never' ? z.strictObject(shape) : z.object(shape)) as AnyObject;
}
const templateBody = (operation: string) => unionOption([...mutationSchema.options, ...storefrontReadSchema.options] as AnyObject[], 'operation', operation);
const offerBody = (operation: string) => unionOption(offerOperationSchema.options as unknown as AnyObject[], 'operation', operation, ['productId']);
const transferBody = (action: string) => unionOption(transferOperationSchema.options as unknown as AnyObject[], 'action', action);

// ===== TEMPLATE / OFFER RESPONSES =====

const mutationResult = z.object({ revision: revisionSchema, validation: validationResultSchema });
const changeSchema = z.object({ path: z.string(), kind: z.enum(['added', 'removed', 'changed']), before: z.unknown(), after: z.unknown() });
const diffResult = z.object({ fromRevision: revisionSchema, toRevision: revisionSchema, changes: z.array(changeSchema), unusedSlots: z.array(z.string()).optional(), validation: validationResultSchema });
const previewResult = z.object({
  revision: revisionSchema, locale: z.enum(['en', 'pl']), fixture: z.string(), expiresAt: z.string(), validation: validationResultSchema,
  effectiveTokens: z.array(z.object({}).loose()), unusedSlots: z.array(z.string()),
  previewPath: z.string().describe('Relative URL of the rendered preview; open it with the same session or key'),
});
const templateRead = z.object({
  revision: revisionSchema, draft: configSchema.nullable(), published: configSchema, effectiveTemplateId: z.string(),
  rights: z.object({}).loose().describe('What the current license tier may change and publish'),
  validation: validationResultSchema, unusedSlots: z.array(z.string()), effectiveTokens: z.array(z.object({}).loose()),
});
const offerRead = z.object({
  productId: uuid, productName: z.string().optional().describe('Only with products:read or a session'), productSlug: z.string().optional().describe('Only with products:read or a session'), revision: revisionSchema,
  draft: offerConfigSchema.nullable(), published: offerConfigSchema.nullable(), validation: validationResultSchema,
});
const historyResult = z.object({ history: z.array(z.object({ revision: revisionSchema }).loose()) });
const templateConfigDoc = configSchema.describe('Storefront config; any JSON is accepted and checked against this schema');
const offerConfigDoc = offerConfigSchema.describe('Offer config; any JSON is accepted and checked against this schema');

/** Schemas used by several operations, published under readable component names. */
export const API_SCHEMAS: Record<string, z.ZodType> = {
  Product: ProductResponseDTO,
  StorefrontConfig: configSchema,
  OfferConfig: offerConfigSchema,
  ValidationResult: validationResultSchema,
  Revision: revisionSchema,
  MutationResult: mutationResult,
  RevisionDiff: diffResult,
  PreviewResult: previewResult,
};

// ===== OPERATIONS =====

const S = API_SCOPES;

const PRODUCTS: ApiOperation[] = [
  {
    operationId: 'list_products', method: 'GET', path: '/products', tag: 'Products', scope: S.PRODUCTS_READ, envelope: 'list',
    summary: 'List products', description: 'Cursor-paginated. Archived products are hidden unless status=archived.',
    query: z.object({
      ...page,
      search: z.string().max(200).optional().describe('Search in name and description'),
      status: z.enum(['all', 'active', 'inactive', 'archived']).optional(),
      sort_by: z.enum(Object.keys(PRODUCT_SORT_COLUMNS) as [string, ...string[]]).optional(), sort_order: sortOrder,
      embed: z.string().optional().describe('CSV: categories,tags'),
      category: z.string().optional().describe('CSV of category UUIDs or slugs (AND)'),
      tag: z.string().optional().describe('CSV of tag UUIDs or slugs (AND)'),
    }),
    response: ProductResponseDTO,
  },
  {
    operationId: 'create_product', method: 'POST', path: '/products', tag: 'Products', scope: S.PRODUCTS_WRITE, status: [201],
    summary: 'Create a product', description: 'Amounts are in major currency units (29 = 29.00).',
    body: z.intersection(ProductCreateDTO, ProductRelationsDTO), response: ProductResponseDTO,
  },
  {
    operationId: 'get_product', method: 'GET', path: '/products/{id}', tag: 'Products', scope: S.PRODUCTS_READ,
    summary: 'Get a product', query: z.object({ embed: z.string().optional().describe('CSV: categories,tags') }), response: ProductResponseDTO,
  },
  {
    operationId: 'update_product', method: 'PATCH', path: '/products/{id}', tag: 'Products', scope: S.PRODUCTS_WRITE, status: [200, 207],
    summary: 'Update a product', description: 'Partial update. categories/tags/bundleItemIds replace the whole set when present. 207: the product was saved but a category/tag write failed; see _warnings. '
      + 'A status field is refused with 400 INVALID_INPUT: archive with DELETE /products/{id}, return with POST /products/{id}/restore. '
      + 'expected_updated_at: 409 (details.reason stale_product) when the product changed since that read; required to change course content or renewal settings. '
      + 'A content_config of a course product must carry sections; with the current expected_updated_at, sections: [] removes the course layout.',
    body: z.intersection(ProductUpdateDTO, ProductRelationsDTO), response: ProductResponseDTO,
  },
  {
    operationId: 'get_product_course', method: 'GET', path: '/products/{id}/course', tag: 'Products', scope: S.PRODUCTS_READ,
    summary: 'Get the course of a product', description: 'updated_at, sections with lessons, and every material (also inactive) without its content. A product without a course has sections [].',
    response: courseResponse,
  },
  {
    operationId: 'update_product_course', method: 'PATCH', path: '/products/{id}/course', tag: 'Products', scope: S.PRODUCTS_WRITE, extraScope: S.PRODUCTS_READ,
    summary: 'Change the course of a product',
    description: 'Lay out sections and lessons, add, rename, move or remove one lesson or material without sending the rest. Send expected_updated_at from get_product_course or from the last answer. '
      + 'A product with a plain list starts with organize. After 409 stale_product or a lost answer, read the course again, stop if the change is there, and repeat only an operation that does not overwrite the newer work.',
    body: courseWriteSchema, response: courseSavedResponse,
    errors: { 409: 'details.reason: stale_product (details.updated_at is the current version) or not_content_delivery', 413: 'Body over 1 MiB' },
  },
  {
    operationId: 'delete_product', method: 'DELETE', path: '/products/{id}', tag: 'Products', scope: S.PRODUCTS_WRITE, status: [200, 204],
    summary: 'Delete or archive a product',
    description: 'A product with orders, licenses, accesses or subscriptions is archived (200 with impact). Without history it is deleted (204). permanent=true deletes an archived product without orders.',
    query: z.object({ permanent: z.enum(['true', 'false']).optional() }), response: ProductArchivedDTO,
  },
  {
    operationId: 'get_product_deletion_impact', method: 'GET', path: '/products/{id}/deletion-impact', tag: 'Products', scope: S.PRODUCTS_READ,
    summary: 'What deleting a product would affect', description: 'The counts need products:write. A key with products:read alone gets hasHistory only.',
    response: z.union([ProductDeletionImpactDTO, ProductDeletionImpactDTO.pick({ hasHistory: true })]),
  },
  {
    operationId: 'restore_product', method: 'POST', path: '/products/{id}/restore', tag: 'Products', scope: S.PRODUCTS_WRITE, noBody: true,
    summary: 'Restore an archived product', description: 'The product returns to the list but stays inactive until activated. A bundle whose components are archived is refused (409, details.code bundle_components_archived, details.components) until those components are restored.', response: ProductResponseDTO,
  },
  {
    operationId: 'get_product_cocreator', method: 'GET', path: '/products/{id}/cocreator', tag: 'Products', scope: S.PRODUCTS_READ,
    summary: 'Read the co-creator of a product and their share', response: cocreatorResponseSchema,
    description: 'A co-creator earns a fixed share (percent of the net line amount or a fixed amount) of every one-time purchase, with or without a coupon, added to any partner commission. Payouts of co-creator shares wait until that person accepts the creator terms. The e-mail is null for a key without users:read or payments:read.',
  },
  {
    operationId: 'set_product_cocreator', method: 'PUT', path: '/products/{id}/cocreator', tag: 'Products', scope: S.PRODUCTS_WRITE, extraScope: S.PAYMENTS_WRITE,
    summary: 'Assign a co-creator to a product or change their share', body: cocreatorPutSchema, response: cocreatorResponseSchema,
    description: 'One person per product, one-time products only. The person needs an account (e-mail). Only purchases after the change earn the new share; earlier purchases keep what they had. 404 when no account has this e-mail; 400 without partner program settings.',
  },
  {
    operationId: 'delete_product_cocreator', method: 'DELETE', path: '/products/{id}/cocreator', tag: 'Products', scope: S.PRODUCTS_WRITE, extraScope: S.PAYMENTS_WRITE, envelope: 'empty', status: [204],
    summary: 'Remove the co-creator from future purchases', description: 'Shares already earned stay and follow refunds as before.',
  },
];

const offer = (operationId: string, method: HttpMethod, action: string, summary: string, extra: Partial<ApiOperation>): ApiOperation => ({
  operationId, method, path: `/products/{id}/offer/${action}`, tag: 'Offers', envelope: 'raw', summary, ...extra,
});
const OFFERS: ApiOperation[] = [
  offer('get_offer', 'GET', 'config', 'Read the offer page of a product', { scope: S.TEMPLATES_READ, response: offerRead, description: 'Draft, published config, revision and validation.' }),
  offer('update_offer_draft', 'PUT', 'draft', 'Save the offer draft', { scope: S.TEMPLATES_WRITE, body: offerBody('draft'), response: mutationResult }),
  offer('validate_offer', 'POST', 'validate', 'Validate an offer config without saving', { scope: S.TEMPLATES_READ, body: offerBody('validate').extend({ config: offerConfigDoc }), response: validationResultSchema }),
  offer('preview_offer', 'POST', 'preview', 'Render a preview of an offer revision', { scope: S.TEMPLATES_READ, body: previewSchema, response: previewResult }),
  offer('publish_offer', 'POST', 'publish', 'Publish the offer draft', { scope: S.TEMPLATES_ACTIVATE, body: offerBody('publish'), response: mutationResult }),
  offer('rollback_offer', 'POST', 'rollback', 'Roll the offer back to an earlier revision', { scope: S.TEMPLATES_ACTIVATE, body: offerBody('rollback'), response: mutationResult }),
  offer('reset_offer_field', 'POST', 'reset', 'Reset appearance or density of the offer draft', { scope: S.TEMPLATES_WRITE, body: offerBody('reset'), response: mutationResult }),
  offer('diff_offer', 'POST', 'diff', 'Compare two offer revisions', { scope: S.TEMPLATES_READ, body: offerBody('diff'), response: diffResult }),
  offer('list_offer_history', 'POST', 'history', 'List offer revisions', { scope: S.TEMPLATES_READ, body: offerBody('history'), response: historyResult }),
];

const template = (operationId: string, method: HttpMethod, action: string, summary: string, extra: Partial<ApiOperation>): ApiOperation => ({
  operationId, method, path: `/templates/${action}`, tag: 'Templates', envelope: 'raw', summary, ...extra,
});
const TEMPLATES: ApiOperation[] = [
  template('get_template_capabilities', 'GET', 'capabilities', 'Template capabilities and JSON schemas', {
    scope: S.TEMPLATES_READ, description: 'Installed templates, slots, reset paths, limits and the JSON schemas of every config part. Read this before editing a config.',
    response: z.object({ validatorVersion: z.literal(1), templates: z.array(z.object({}).loose()), schemas: z.record(z.string(), z.unknown()) }).loose(),
  }),
  template('get_template_config', 'GET', 'config', 'Read the storefront config', { scope: S.TEMPLATES_READ, response: templateRead }),
  template('update_template_draft', 'PUT', 'draft', 'Save the storefront draft', { scope: S.TEMPLATES_WRITE, body: templateBody('draft'), response: mutationResult }),
  template('validate_template', 'POST', 'validate', 'Validate a storefront config without saving', { scope: S.TEMPLATES_READ, body: templateBody('validate').extend({ config: templateConfigDoc }), response: validationResultSchema }),
  template('preview_template', 'POST', 'preview', 'Render a preview of a storefront revision', { scope: S.TEMPLATES_READ, body: previewSchema, response: previewResult }),
  template('publish_template', 'POST', 'publish', 'Publish the storefront draft', { scope: S.TEMPLATES_ACTIVATE, body: templateBody('publish'), response: mutationResult }),
  template('rollback_template', 'POST', 'rollback', 'Roll the storefront back to an earlier revision', { scope: S.TEMPLATES_ACTIVATE, body: templateBody('rollback'), response: mutationResult }),
  template('reset_template_field', 'POST', 'reset', 'Reset one field of the storefront draft to the template default', { scope: S.TEMPLATES_WRITE, body: templateBody('reset'), response: mutationResult }),
  template('diff_template', 'POST', 'diff', 'Compare two storefront revisions', { scope: S.TEMPLATES_READ, body: templateBody('diff'), response: diffResult }),
  template('get_template_licenses', 'GET', 'licenses', 'Status of private template license keys', { scope: S.TEMPLATES_READ, response: z.object({ statuses: z.array(templateLicenseStatusSchema) }) }),
  template('save_template_license', 'POST', 'licenses', 'Save a private template license key', {
    scope: S.TEMPLATES_WRITE, body: templateCredentialInputSchema, response: templateLicenseStatusSchema,
    description: 'Saving a key does not grant activation rights by itself; the key is verified separately. Replacing a key whose state is valid also needs templates:activate (403 otherwise).', mcpExclude: true,
  }),
];

const CATALOG: ApiOperation[] = [
  { operationId: 'list_tags', response: tagResponse, method: 'GET', path: '/tags', tag: 'Catalog', scope: S.PRODUCTS_READ, envelope: 'list', summary: 'List tags',
    query: z.object({ ...page, search: z.string().optional(), sort_by: z.enum(Object.keys(TAG_SORT_COLUMNS) as [string, ...string[]]).optional(), sort_order: sortOrder }) },
  { operationId: 'create_tag', response: tagResponse, method: 'POST', path: '/tags', tag: 'Catalog', scope: S.PRODUCTS_WRITE, status: [201], summary: 'Create a tag', body: TagCreateDTO },
  { operationId: 'get_tag', response: tagResponse, method: 'GET', path: '/tags/{id}', tag: 'Catalog', scope: S.PRODUCTS_READ, summary: 'Get a tag' },
  { operationId: 'update_tag', response: tagResponse, method: 'PATCH', path: '/tags/{id}', tag: 'Catalog', scope: S.PRODUCTS_WRITE, summary: 'Update a tag', body: TagUpdateDTO },
  { operationId: 'delete_tag', method: 'DELETE', path: '/tags/{id}', tag: 'Catalog', scope: S.PRODUCTS_WRITE, envelope: 'empty', status: [204], summary: 'Delete a tag (product links are removed)' },
  { operationId: 'list_variant_groups', response: groupResponse, method: 'GET', path: '/variant-groups', tag: 'Catalog', scope: S.PRODUCTS_READ, envelope: 'list', summary: 'List variant groups', query: z.object(page) },
  { operationId: 'create_variant_group', response: createdGroupResponse, method: 'POST', path: '/variant-groups', tag: 'Catalog', scope: S.PRODUCTS_WRITE, status: [201], summary: 'Create a variant group',
    bodyHint: 'name?, slug?, products: [{ product_id, variant_name?, is_featured? }] (at least two)' },
  { operationId: 'get_variant_group', response: groupResponse, method: 'GET', path: '/variant-groups/{id}', tag: 'Catalog', scope: S.PRODUCTS_READ, summary: 'Get a variant group' },
  { operationId: 'update_variant_group', response: groupResponse, method: 'PATCH', path: '/variant-groups/{id}', tag: 'Catalog', scope: S.PRODUCTS_WRITE, summary: 'Update a variant group',
    bodyHint: 'name?, slug?, products?: [{ product_id, variant_name?, display_order, is_featured? }]' },
  { operationId: 'delete_variant_group', method: 'DELETE', path: '/variant-groups/{id}', tag: 'Catalog', scope: S.PRODUCTS_WRITE, envelope: 'empty', status: [204], summary: 'Delete a variant group' },
];

const UPSELLS: ApiOperation[] = [
  { operationId: 'list_order_bumps', response: bumpResponse, method: 'GET', path: '/order-bumps', tag: 'Upsells', scope: S.PRODUCTS_READ, envelope: 'list', summary: 'List order bumps',
    query: z.object({ product_id: uuid.optional().describe('Filter by main product'), ...page }) },
  { operationId: 'create_order_bump', response: bumpResponse, method: 'POST', path: '/order-bumps', tag: 'Upsells', scope: S.PRODUCTS_WRITE, status: [201], summary: 'Create an order bump',
    description: 'Both products must use the same sales_mode.',
    bodyHint: 'main_product_id, bump_product_id, bump_title (required); bump_price (major currency units or null), bump_description, is_active (default true), display_order, access_duration_days, urgency_duration_minutes' },
  { operationId: 'get_order_bump', response: bumpResponse, method: 'GET', path: '/order-bumps/{id}', tag: 'Upsells', scope: S.PRODUCTS_READ, summary: 'Get an order bump' },
  { operationId: 'update_order_bump', response: bumpResponse, method: 'PATCH', path: '/order-bumps/{id}', tag: 'Upsells', scope: S.PRODUCTS_WRITE, summary: 'Update an order bump',
    description: 'Both products must use the same sales_mode.',
    bodyHint: 'Any of: bump_product_id, bump_price, bump_title, bump_description, is_active, display_order, access_duration_days, urgency_duration_minutes' },
  { operationId: 'delete_order_bump', method: 'DELETE', path: '/order-bumps/{id}', tag: 'Upsells', scope: S.PRODUCTS_WRITE, envelope: 'empty', status: [204], summary: 'Delete an order bump' },
  { operationId: 'get_product_oto', response: offerResponse, method: 'GET', path: '/products/{id}/oto', tag: 'Upsells', scope: S.PRODUCTS_READ, summary: 'Get the one-time offer shown after buying a product' },
  { operationId: 'set_product_oto', response: savedOfferResponse, method: 'PUT', path: '/products/{id}/oto', tag: 'Upsells', scope: S.PRODUCTS_WRITE, summary: 'Create or replace the one-time offer of a product',
    bodyHint: 'oto_product_id (required); discount_type percentage|fixed (default percentage); discount_value (default 20); duration_minutes (default 15, max 10080), downsell_product_id, downsell_discount_type, downsell_discount_value, downsell_duration_minutes' },
  { operationId: 'delete_product_oto', method: 'DELETE', path: '/products/{id}/oto', tag: 'Upsells', scope: S.PRODUCTS_WRITE, envelope: 'empty', status: [204], summary: 'Remove the one-time offer of a product' },
];

const COUPONS: ApiOperation[] = [
  { operationId: 'list_coupons', response: couponResponse, method: 'GET', path: '/coupons', tag: 'Coupons', scope: S.COUPONS_READ, envelope: 'list', summary: 'List coupons',
    query: z.object({ ...page, status: z.enum(['all', 'active', 'inactive', 'expired']).optional(), type: z.enum(['all', 'oto', 'regular']).optional(),
      search: z.string().max(200).optional().describe('Code or name'), sort: z.string().optional().describe("Default '-created_at'") }) },
  { operationId: 'create_coupon', response: couponResponse, method: 'POST', path: '/coupons', tag: 'Coupons', scope: S.COUPONS_WRITE, status: [201], summary: 'Create a coupon',
    bodyHint: 'code, discount_type (percentage|fixed|set_price), discount_value (required; amounts in major units); name, currency (required for fixed/set_price), is_active, is_public, starts_at, expires_at, usage_limit_global, usage_limit_per_user (default 1), allowed_emails[], allowed_product_ids[], exclude_order_bumps' },
  { operationId: 'get_coupon', response: couponResponse, method: 'GET', path: '/coupons/{id}', tag: 'Coupons', scope: S.COUPONS_READ, summary: 'Get a coupon' },
  { operationId: 'update_coupon', response: couponResponse, method: 'PATCH', path: '/coupons/{id}', tag: 'Coupons', scope: S.COUPONS_WRITE, summary: 'Update a coupon', bodyHint: 'Any field accepted on create; null clears expires_at and usage limits' },
  { operationId: 'delete_coupon', method: 'DELETE', path: '/coupons/{id}', tag: 'Coupons', scope: S.COUPONS_WRITE, envelope: 'empty', status: [204], summary: 'Delete a coupon',
    description: '409 CONFLICT when error.details.reason contains order_linked (including unpaid orders) or affiliate_bound (partner binding). Deactivate the coupon instead.' },
  { operationId: 'get_coupon_stats', response: couponStatsResponse, method: 'GET', path: '/coupons/{id}/stats', tag: 'Coupons', scope: S.COUPONS_READ, summary: 'Usage statistics of a coupon',
    description: 'Discounts are added up per order currency (a coupon without a currency is used in several): '
      + 'summary.total_discount_by_currency, daily_usage[].amount_by_currency and usage_by_product[].amount_by_currency list { currency, amount } in major units; '
      + 'each recent redemption carries its currency. total_discount_amount and amount hold the same sum only when all orders share one currency, otherwise null.' },
];

const paymentResponse = z.looseObject({
  is_test_payment: z.boolean(),
  id: z.string().uuid(), amount: z.number(), currency: z.string(),
  sales_mode: z.enum(['direct','managed']),
  document_issuer: z.enum(['shop','link']).describe('Issue a shop invoice only for shop.'),
  tax_liability: z.enum(['stripe','shop','review']).nullable(),
  presentment_amount: z.number().int().nullable().describe('Buyer amount in minor units, when available.'),
  presentment_currency: z.string().nullable(),
  base_amount: z.number().int().nullable().describe('Converted orders only: value in the product currency (minor units) at the rate frozen on the order, before refunds. Sum this, not amount.'),
  base_currency: z.string().nullable(),
  exchange_rate: z.string().nullable().describe('1 unit of base_currency = exchange_rate units of currency, margin included.'),
  exchange_rate_mid: z.string().nullable(),
  exchange_margin_bps: z.number().int().nullable(),
  exchange_rate_source: z.string().nullable(),
  exchange_rate_at: z.string().nullable(),
});

const PAYMENTS: ApiOperation[] = [
  { operationId: 'list_payments', method: 'GET', path: '/payments', tag: 'Payments', scope: S.PAYMENTS_READ, envelope: 'list', summary: 'List payments', response: paymentResponse,
    query: z.object({ ...page, status: z.string().optional(), product_id: uuid.optional(), email: z.string().optional(), search: z.string().max(200).optional(),
      date_from: paymentDateSchema.optional(), date_to: paymentDateSchema.optional(), sort: z.string().optional(), embed: z.string().optional() }) },
  { operationId: 'get_payment', method: 'GET', path: '/payments/{id}', tag: 'Payments', scope: S.PAYMENTS_READ, summary: 'Get a payment', response: paymentResponse },
  { operationId: 'update_payment_metadata', response: metadataResponse, method: 'PATCH', path: '/payments/{id}', tag: 'Payments', scope: S.PAYMENTS_WRITE, summary: 'Merge metadata into a payment', bodyHint: '{ metadata: object } (merged, not replaced)' },
  { operationId: 'refund_payment', response: refundPaymentResponse, method: 'POST', path: '/payments/{id}/refund', tag: 'Payments', scope: S.PAYMENTS_REFUND, summary: 'Refund a payment (full or partial)',
    description: 'A repeat with the same Idempotency-Key returns the first refund (idempotent_replay: true) instead of a second one; '
      + 'without the header, the same request (amount, key owner) repeated within 10 minutes does. A bank transfer payment is refunded '
      + 'by the seller from the bank: send bank_transfer_sent: true after the transfer and Sellf records it (refund.method bank_transfer); '
      + 'without it the answer is 400 with details.reason bank_transfer_not_confirmed. A payment made outside Sellf (imported history, refund.method external) '
      + 'is refunded by the seller the way the buyer paid: send bank_transfer_sent: true after that refund and Sellf records it; without it the answer is 400 with '
      + 'details.reason external_refund_not_confirmed. A payment that is already refunded returns 400 with details.reason already_refunded. '
      + 'The same Idempotency-Key with a different amount returns 409 with details.reason idempotency_key_reused; while the first request with that key is still running in Stripe, '
      + 'a repeat returns 409 with details.reason request_in_progress (repeat it with the same key to read the result). Over the hourly limit the answer is 429 with Retry-After.',
    headers: z.object({ 'Idempotency-Key': z.string().min(1).max(255).optional()
      .describe('Any unique value per intended refund (1-255 printable ASCII); reuse it when retrying the same request') }),
    bodyHint: 'amount? (minor units; omit for a full refund), reason? duplicate|fraudulent|requested_by_customer, bank_transfer_sent? (true: a bank transfer payment was sent back from the bank, or a payment made outside Sellf was refunded there)' },
  { operationId: 'mark_payment_paid', response: transferResponse, method: 'POST', path: '/payments/{id}/mark-paid', tag: 'Payments', scope: S.PAYMENTS_WRITE, summary: 'Record a received bank transfer',
    description: 'Over the seat limit the answer is 409 oversold_confirmation_required: check late-transfer-preview, then resend with acceptOversold: true. '
      + 'Other refusals are 400 with details.code: amount_mismatch (amount is not the full order amount in minor units), '
      + 'order_not_awaiting_payment (the order is already paid, refunded or otherwise closed), order_cancelled (accept the late transfer explicitly), paid_at_before_order, paid_at_future or invoice_corrected.', body: transferBody('mark-paid') },
  { operationId: 'cancel_payment', response: cancelTransferResponse, method: 'POST', path: '/payments/{id}/cancel', tag: 'Payments', scope: S.PAYMENTS_WRITE, summary: 'Cancel an unpaid bank-transfer order', body: transferBody('cancel') },
  { operationId: 'issue_payment_invoice', response: invoiceResponse, method: 'POST', path: '/payments/{id}/invoice', tag: 'Payments', scope: S.PAYMENTS_WRITE, summary: 'Issue through the configured provider or return the existing invoice (number, view_url). Use mark_payment_invoice_issued for invoices issued outside Sellf.' },
  { operationId: 'mark_payment_invoice_issued', response: transferResponse, method: 'POST', path: '/payments/{id}/invoice-issued', tag: 'Payments', scope: S.PAYMENTS_WRITE, summary: 'Hold a transfer order without expiry (invoice issued outside Sellf)', body: transferBody('invoice-issued') },
  { operationId: 'get_late_transfer_preview', response: lateTransferResponse, method: 'GET', path: '/payments/{id}/late-transfer-preview', tag: 'Payments', scope: S.PAYMENTS_READ, summary: 'Facts before accepting a late bank transfer', description: 'Price then vs now, seats left, coupon state, whether acceptance oversells. No personal data.' },
  { operationId: 'export_payments', method: 'POST', path: '/payments/export', tag: 'Payments', scope: S.PAYMENTS_READ, envelope: 'csv', summary: 'Export payments as CSV', description: 'Export refusals include error.details.reason with license_required (403) or rate_limited (429) as its only item.', body: exportFiltersSchema, mcpExclude: true },
  { operationId: 'get_payment_stats', query: paymentStatsQuery, response: paymentStatsResponse, method: 'GET', path: '/payments/stats', tag: 'Payments', scope: S.ANALYTICS_READ, summary: 'Payment statistics' },
];

const REFUNDS: ApiOperation[] = [
  { operationId: 'list_refund_requests', method: 'GET', path: '/refund-requests', tag: 'Refunds', scope: S.REFUND_REQUESTS_READ, envelope: 'list', summary: 'List refund requests',
    query: z.object({ ...page, status: z.string().optional(), user_id: uuid.optional(), product_id: uuid.optional() }),
    response: refundRequestListItemSchema },
  { operationId: 'get_refund_request', response: refundRequestResponse, method: 'GET', path: '/refund-requests/{id}', tag: 'Refunds', scope: S.REFUND_REQUESTS_READ, summary: 'Get a refund request', description: 'E-mails and order ids are null when the key has neither users:read nor payments:read.' },
  { operationId: 'review_refund_request', response: reviewRefundResponse, method: 'PATCH', path: '/refund-requests/{id}', tag: 'Refunds', scope: S.REFUND_REQUESTS_WRITE, summary: 'Approve or reject a refund request',
    description: 'Approving a request whose payment is not refundable (unpaid, cancelled, refunded or disputed) returns 409 with details.reason payment_not_refundable and leaves it pending. '
      + 'Approval refunds amount when given (it may exceed the request); without it, the requested_amount, at most what is still refundable '
      + '(a request for the whole order refunds the rest). The same rule applies to Stripe and bank transfer payments. '
      + 'A bank transfer payment is refunded by the seller from the bank: approve with bank_transfer_sent: true after the transfer; without it the answer is 400 with '
      + 'details.reason bank_transfer_not_confirmed. A payment made outside Sellf (imported history) is refunded by the seller the way the buyer paid: '
      + 'approve with bank_transfer_sent: true after that refund; without it the answer is 400 with details.reason external_refund_not_confirmed. '
      + 'An amount above what is still refundable returns 400 with details.reason amount_exceeds_refundable (see list_refund_requests for the current refundable_amount). '
      + 'When another refund or decision lands meanwhile the answer is 409 with amount_exceeds_refundable (less is left) or request_not_open (already decided); '
      + 'a request that is no longer open names request_not_open. While the Stripe refund of the same approval is still in progress the answer is '
      + '409 with request_in_progress and the request stays approved. When Stripe does not confirm the refund (e.g. a broken connection) the answer is '
      + '500 with details.reason refund_outcome_unknown and the request stays approved: check the payment before refunding again. An approval that would make an 11th refund within an hour '
      + '(per admin, as POST /payments/{id}/refund; 50 per hour in the panel) returns 429 RATE_LIMITED with Retry-After and details.reason rate_limited, '
      + 'and the request stays pending. '
      + 'Send expected_status (the status you last read) to be refused with 409 request_not_open when another admin decided the request meanwhile.',
    bodyHint: 'action approve|reject (required), admin_response? (message to the buyer), amount? (minor units; default the requested amount, at most the refundable rest), bank_transfer_sent? (true: a bank transfer payment was sent back, or a payment made outside Sellf was refunded there), expected_status? pending|approved|rejected|cancelled (refuse when the request changed)' },
];

const grantedAccess = z.object({
  id: uuid, user_id: uuid, product_id: uuid, product_name: z.string(),
  granted_at: z.string().nullable(), expires_at: z.string().nullable(), duration_days: z.number().int().nullable(),
  license: z.object({ id: uuid, status: z.literal('issued'), email_sent: z.boolean() }).loose().nullable(),
  license_warning: z.string().nullable().optional(),
  failed_components: z.array(z.object({ product_id: uuid, name: z.string() }))
    .describe('Components of a granted bundle the buyer did not get (each is logged for the administrator); empty when all were given or the product is not a bundle'),
});

const USERS: ApiOperation[] = [
  { operationId: 'list_users', response: listedUserResponse, method: 'GET', path: '/users', tag: 'Users', scope: S.USERS_READ, envelope: 'list', summary: 'List users',
    query: z.object({ ...page, search: z.string().optional(), sort_by: z.string().optional(), sort_order: sortOrder }) },
  { operationId: 'get_user', response: userResponse, method: 'GET', path: '/users/{id}', tag: 'Users', scope: S.USERS_READ, summary: 'Get a user with product access' },
  { operationId: 'list_user_access', response: accessResponse, method: 'GET', path: '/users/{id}/access', tag: 'Users', scope: S.USERS_READ, envelope: 'list', summary: 'List the product access of a user', query: z.object(page) },
  { operationId: 'grant_user_access', method: 'POST', path: '/users/{id}/access', tag: 'Users', scope: S.USERS_WRITE, status: [201], summary: 'Grant a user access to a product',
    description: 'product_id (required), access_duration_days?, access_expires_at? plus the license options below. Issuing a license also needs licenses:write.',
    body: accessLicenseSchema.extend({ product_id: uuid, access_duration_days: z.number().int().positive().optional(), access_expires_at: z.string().optional().describe('ISO date') }),
    response: grantedAccess,
    errors: { 409: 'ALREADY_EXISTS; LICENSE_ISSUANCE_FAILED (the access is saved, the license is not); or, for a repeated grant after its license was revoked, nothing changed: LICENSE_SIGNING_KEY_MISSING or CONFLICT as in PATCH' } },
  { operationId: 'revoke_user_access_by_product', response: revokedAccessResponse, method: 'DELETE', path: '/users/{id}/access', tag: 'Users', scope: S.USERS_WRITE, status: [200, 204], summary: 'Revoke the access of a user to a product',
    description: 'Returns 204. A linked license is revoked unless revoke_license=false. If revocation was requested but the key lacks licenses:write, the license stays and the response is 200 with a warning.',
    query: z.object({ product_id: uuid, revoke_license: z.enum(['true', 'false']).optional() }) },
  { operationId: 'get_user_access', response: accessDetailResponse, method: 'GET', path: '/users/{id}/access/{accessId}', tag: 'Users', scope: S.USERS_READ, summary: 'Get one access entry' },
  { operationId: 'update_user_access', response: updatedAccessResponse, method: 'PATCH', path: '/users/{id}/access/{accessId}', tag: 'Users', scope: S.USERS_WRITE, summary: 'Extend or change an access entry',
    description: 'A license issued with the grant follows the new end: a later end re-signs it (license.updated), an earlier one replaces it with a new key (license.revoked + license.issued). A key without licenses:write changes the access only; license_warning then says the license was not changed.',
    bodyHint: 'One of: extend_days, access_expires_at (ISO date), access_duration_days',
    errors: { 409: 'Nothing changed: LICENSE_SIGNING_KEY_MISSING (the grant license must be signed and no signing key is active) or CONFLICT (the same access changed at the same time; read it again and repeat)' } },
  { operationId: 'revoke_user_access', response: revokedAccessResponse, method: 'DELETE', path: '/users/{id}/access/{accessId}', tag: 'Users', scope: S.USERS_WRITE, status: [200, 204], summary: 'Revoke one access entry',
    description: 'Returns 204, or 200 with a warning when a linked license cannot be revoked without licenses:write. Set revoke_license=false to retain it without a warning.', query: z.object({ product_id: uuid.optional().describe('Ignored when accessId is given'), revoke_license: z.enum(['true', 'false']).optional() }) },
];

const LICENSES: ApiOperation[] = [
  { operationId: 'list_licenses', response: listedLicenseResponse, method: 'GET', path: '/licenses', tag: 'Licenses', scope: S.LICENSES_READ, envelope: 'list', summary: 'List issued licenses', description: 'E-mail and order are null for a key without users:read or payments:read.',
    query: z.object({ ...page, product_id: uuid.optional(), email: z.string().optional(), status: z.enum(['active', 'expired', 'revoked']).optional(), source: z.enum(['purchase', 'manual', 'api']).optional() }) },
  { operationId: 'issue_license', response: issuedLicenseResponse, method: 'POST', path: '/licenses', tag: 'Licenses', scope: S.LICENSES_WRITE, status: [201], summary: 'Issue a license key', description: 'Emits license.issued; the buyer gets the key by mail unless sendEmail is false.', body: licenseRequestSchema },
  { operationId: 'get_license', response: licenseResponse, method: 'GET', path: '/licenses/{id}', tag: 'Licenses', scope: S.LICENSES_READ, summary: 'Get a license with its signed token', description: 'E-mail, order and token are null for a key without users:read or payments:read.' },
  { operationId: 'revoke_license', response: revokedLicenseResponse, method: 'DELETE', path: '/licenses/{id}', tag: 'Licenses', scope: S.LICENSES_WRITE, summary: 'Revoke a license permanently', description: 'A license key carries the order, not the single license, so this revokes every license of the same order (bump or bundle components too) and returns the ids it changed in `revokedLicenses`. Emits license.revoked and writes an audit entry for each.' },
];

const IMPORTS: ApiOperation[] = [
  { operationId: 'create_import', method: 'POST', path: '/imports', tag: 'Imports', scope: S.IMPORTS_WRITE, status: [201], summary: 'Open a history import batch',
    description: 'source_system names the previous shop (e.g. woocommerce); items are idempotent per source_system, kind and ref across batches. Unknown fields are refused. Needs imports:write, which existing keys do not have: create a key with it.',
    body: importBatchCreateSchema, response: importBatchSchema },
  { operationId: 'add_import_items', method: 'POST', path: '/imports/{id}/items', tag: 'Imports', scope: S.IMPORTS_WRITE, summary: 'Import up to 100 customers, orders or access entries',
    description: 'Each item answers on its own: created, unchanged (same content already imported, also from another batch), conflict (content_differs, order_exists, access_exists; never overwritten) or invalid (error_code, errors). '
      + 'All amounts are minor units. A missing account for an item e-mail is created confirmed and without any mail; a customer item gives it a name and language (an existing account without a language gets it too; a language the account has stays). Customers of a request are recorded first, so its orders keep the buyer language (orders store it like a checkout, for webhooks). If that e-mail bought in Sellf as a guest before, the new account claims that purchase as at any sign-up, which sends access.granted for it. '
      + 'Order modules and custom_field_values are checked with the main product checkout profile; the product must collect them. Line session is optional (omit past dates that do not exist in the product). '
      + 'dry_run=true checks everything and keeps nothing: no account is created, a new customer answers created with target_id null and account would_create, and orders or access of that e-mail answer customer_missing until a real run creates the account (send customers for real first, then dry-run the rest). A dry run still uses order numbers. '
      + 'One request is one transaction: a technical error (500) stores nothing from it and is safe to repeat.',
    query: importItemsQuerySchema, body: importItemsRequestSchema, response: importItemsResponseSchema,
    errors: { 404: 'Batch not found', 409: 'details.reason batch_not_open: the batch is completed or reverted', 413: 'Body larger than 1 MB' } },
  { operationId: 'list_imports', method: 'GET', path: '/imports', tag: 'Imports', scope: S.IMPORTS_READ, envelope: 'list', summary: 'List history import batches (newest first)',
    query: z.object(page), response: importBatchSchema },
  { operationId: 'get_import', method: 'GET', path: '/imports/{id}', tag: 'Imports', scope: S.IMPORTS_READ, summary: 'Read a history import batch with its report',
    description: 'Item outcomes per kind (each item once), imported orders per currency (minor units), the source date range of the orders, and revert_blockers: what revert_import would refuse because of.', response: importBatchReportSchema },
  { operationId: 'complete_import', method: 'POST', path: '/imports/{id}/complete', tag: 'Imports', scope: S.IMPORTS_WRITE, summary: 'Complete a history import batch',
    description: 'Closes the batch (no more items) with its summary and sends one import.completed webhook to endpoints subscribed to it. Repeating it answers 200 with the batch and sends nothing again.',
    response: importCompleteResponseSchema, errors: { 404: 'Batch not found', 409: 'details.reason batch_reverted' } },
  { operationId: 'revert_import', method: 'POST', path: '/imports/{id}/revert', tag: 'Imports', scope: S.IMPORTS_WRITE, summary: 'Revert a history import batch',
    description: 'Removes everything the batch created (orders with their lines, invoices and attribution, access, item results) in one transaction, then deletes the accounts it created that hold nothing else; '
      + 'an account that signed in or holds something from outside the batch (e.g. an earlier guest purchase it claimed) is kept and listed. Sends no webhook; an import.completed sent earlier is not withdrawn. '
      + 'While something was built on the batch (a refund, refund request, invoice issued in Sellf, dispute, license, a changed order or access, an account of the batch that signed in) the answer is 409 with details.blockers (as revert_blockers of get_import) and nothing changes. '
      + 'Repeating it on a reverted batch only retries deleting its accounts. Correcting an import = revert, then import again.',
    response: importRevertResponseSchema, errors: { 404: 'Batch not found', 409: 'details.reason batch_has_blockers, details.blockers [{ kind, id, order_number?, source_ref?, email? }]' } },
  { operationId: 'list_import_items', method: 'GET', path: '/imports/{id}/items', tag: 'Imports', scope: S.IMPORTS_READ, envelope: 'list', summary: 'List the recorded results of the items of a batch',
    description: 'In the order they were recorded (customers of a request first); filter e.g. outcome=conflict to see what needs attention.', query: importItemsListQuerySchema, response: importItemRowSchema },
];

const WEBHOOKS: ApiOperation[] = [
  { operationId: 'list_webhooks', response: webhookResponses.endpoint, method: 'GET', path: '/webhooks', tag: 'Webhooks', scope: S.WEBHOOKS_READ, envelope: 'list', summary: 'List webhook endpoints',
    description: 'The signing secret is masked (`whsec_…a1b2`, prefix and last 4 characters); the full value is returned only when the endpoint is created and when its secret is rotated.',
    query: z.object({ ...page, status: z.enum(['all', 'active', 'inactive']).optional() }) },
  { operationId: 'create_webhook', response: webhookResponses.created, method: 'POST', path: '/webhooks', tag: 'Webhooks', scope: S.WEBHOOKS_WRITE, status: [201], summary: 'Create a webhook endpoint',
    description: 'The response carries the full signing secret (`secret`) once; store it now. Later reads return it masked (`whsec_…a1b2`). If you lose it, rotate the secret. At most 50 webhooks: the next one is refused with 409. Spaces around url are removed; a url with a user name or password is refused with 400 details.url_reason credentials_in_url (send credentials in custom_headers). custom_payload_fields is a JSON object of at most 16 KB, 50 fields, 5 levels and 100 {{placeholders}}.', bodyHint: 'url (https, required), events[] (required), description?, is_active?, product_filter_mode?, product_ids?, custom_payload_fields?' },
  { operationId: 'get_webhook', response: webhookResponses.endpoint, method: 'GET', path: '/webhooks/{id}', tag: 'Webhooks', scope: S.WEBHOOKS_READ, summary: 'Get a webhook endpoint', description: 'The signing secret is masked (`whsec_…a1b2`, prefix and last 4 characters); the full value is returned only when the endpoint is created and when its secret is rotated.' },
  { operationId: 'update_webhook', response: webhookResponses.updated, method: 'PATCH', path: '/webhooks/{id}', tag: 'Webhooks', scope: S.WEBHOOKS_WRITE, summary: 'Update a webhook endpoint', description: 'Endpoint fields and product scope are updated together. An invalid update preserves the previous settings. A webhook with stored custom headers takes a new url only together with custom_headers (values, or null to remove them; removing needs no license), else 400 details.custom_headers required_on_url_change. The response returns the signing secret masked (`whsec_…a1b2`). Spaces around url are removed; a url with a user name or password is refused with 400 details.url_reason credentials_in_url. custom_payload_fields is a JSON object of at most 16 KB, 50 fields, 5 levels and 100 {{placeholders}}.', bodyHint: 'Any of: url, events[], description, is_active, product_filter_mode + product_ids, custom_payload_fields' },
  { operationId: 'delete_webhook', method: 'DELETE', path: '/webhooks/{id}', tag: 'Webhooks', scope: S.WEBHOOKS_WRITE, envelope: 'empty', status: [204], summary: 'Delete a webhook endpoint' },
  { operationId: 'rotate_webhook_secret', response: webhookResponses.rotated, method: 'POST', path: '/webhooks/{id}/rotate-secret', tag: 'Webhooks', scope: S.WEBHOOKS_WRITE, noBody: true, summary: 'Replace the signing secret of an endpoint', description: 'The old secret stops working immediately. The response carries the new full secret (`secret`) once; later reads return it masked (`whsec_…a1b2`). Each successful call replaces the secret again.' },
  { operationId: 'test_webhook', response: webhookResponses.delivery, method: 'POST', path: '/webhooks/{id}/test', tag: 'Webhooks', scope: S.WEBHOOKS_WRITE, summary: 'Send a test delivery', bodyHint: 'event_type? (default: test.event)' },
  { operationId: 'list_webhook_logs', response: webhookResponses.log, method: 'GET', path: '/webhooks/logs', tag: 'Webhooks', scope: S.WEBHOOKS_READ, envelope: 'list', summary: 'List webhook delivery logs', description: 'payload and response_body are null for a key without users:read or payments:read. Private buyer links and tokens show as [REDACTED].',
    query: z.object({ ...page, endpoint_id: uuid.optional(), status: z.string().optional(), event_type: z.string().optional() }) },
  { operationId: 'retry_webhook_log', response: webhookResponses.delivery, method: 'POST', path: '/webhooks/logs/{logId}/retry', tag: 'Webhooks', auth: 'session', mcpExclude: true, noBody: true, description: 'Admin panel session required; API keys are not accepted. Returns 409 when the endpoint URL changed after the delivery or event was created.', summary: 'Retry a failed delivery now' },
  { operationId: 'force_retry_webhook_log', response: webhookResponses.rescheduled, method: 'POST', path: '/webhooks/logs/{logId}/force-retry', tag: 'Webhooks', auth: 'session', mcpExclude: true, noBody: true, description: 'Admin panel session required; API keys are not accepted. Returns 409 when the endpoint URL changed after the delivery or event was created.', summary: 'Run a pending retry on the next worker tick' },
  { operationId: 'cancel_webhook_log', response: webhookResponses.canceled, method: 'POST', path: '/webhooks/logs/{logId}/cancel', tag: 'Webhooks', scope: S.WEBHOOKS_WRITE, noBody: true, summary: 'Cancel a pending retry (marks it permanently failed)' },
  { operationId: 'replay_webhook_log', response: webhookResponses.enqueued, method: 'POST', path: '/webhooks/logs/{logId}/replay', tag: 'Webhooks', auth: 'session', mcpExclude: true, noBody: true, description: 'Admin panel session required; API keys are not accepted. Returns 409 when the endpoint URL changed after the delivery or event was created.', summary: 'Replay a permanently failed delivery' },
  { operationId: 'archive_webhook_log', response: webhookResponses.archived, method: 'POST', path: '/webhooks/logs/{logId}/archive', tag: 'Webhooks', scope: S.WEBHOOKS_WRITE, noBody: true, description: 'Only failed and permanently_failed deliveries; any other status returns 409.', summary: 'Archive a delivery log entry' },
  { operationId: 'list_abandoned_webhook_events', response: webhookResponses.events, method: 'GET', path: '/webhooks/events', tag: 'Webhooks', scope: S.WEBHOOKS_READ, summary: 'List business events whose hand-off to delivery failed',
    query: z.object({ status: z.literal('abandoned').optional(), limit }) },
  { operationId: 'retry_webhook_event', response: webhookResponses.rescheduled, method: 'POST', path: '/webhooks/events/{eventId}/retry', tag: 'Webhooks', auth: 'session', mcpExclude: true, noBody: true, description: 'Admin panel session required; API keys are not accepted. Returns 409 unless the event is abandoned. Each resulting delivery retains the event creation time and is closed if its endpoint URL changed later.', summary: 'Retry an abandoned business event' },
];

const ANALYTICS: ApiOperation[] = [
  { operationId: 'get_dashboard', response: dashboardResponse, method: 'GET', path: '/analytics/dashboard', tag: 'Analytics', scope: S.ANALYTICS_READ, summary: 'Dashboard overview', query: z.object({ product_id: uuid.optional() }) },
  { operationId: 'get_revenue', response: revenueResponse, method: 'GET', path: '/analytics/revenue', tag: 'Analytics', scope: S.ANALYTICS_READ, summary: 'Revenue statistics',
    query: z.object({ period: z.string().optional(), start_date: z.string().optional(), end_date: z.string().optional(), product_id: uuid.optional(), group_by: z.string().optional() }) },
  { operationId: 'get_top_products', response: topProductsResponse, method: 'GET', path: '/analytics/top-products', tag: 'Analytics', scope: S.ANALYTICS_READ, summary: 'Best-selling products',
    query: z.object({ period: z.string().optional(), limit, sort_by: z.string().optional() }) },
  { operationId: 'get_purchase_attribution', response: attributionResponse, method: 'GET', path: '/analytics/attribution', tag: 'Analytics', scope: S.ANALYTICS_READ, summary: 'Where purchases came from (aggregated, no personal data)',
    query: attributionQuerySchema, queryFromRoute: true },
];

const externalConsentBody = externalConsentFields.extend({
  snippet: z.union([z.string(), externalConsentFields.shape.snippet]).describe('Banner code as pasted (stored as a script list) or the script list as read'),
});
const integrationFields = {
  gtm_container_id: z.string().nullable(), gtm_server_container_url: z.string().nullable(), gtm_ss_enabled: z.boolean(), ga4_measurement_id: z.string().nullable().describe('GA4 Measurement ID (G-XXXXXXXXXX); required for GTM Server-Side purchases'),
  google_ads_conversion_id: z.string().nullable(), google_ads_conversion_label: z.string().nullable(),
  facebook_pixel_id: z.string().nullable(), facebook_test_event_code: z.string().nullable(), fb_capi_enabled: z.boolean(),
  conversion_tracking_mode: z.enum(CONVERSION_TRACKING_MODES), umami_website_id: z.string().nullable(), umami_script_url: z.string().nullable(),
  cookie_consent_enabled: z.boolean(), consent_logging_enabled: z.boolean(), consent_provider: z.enum(['sellf', 'external']),
};
const integrationsBody = z.object({
  ...integrationFields,
  facebook_capi_token: z.string().nullable().describe('Write only; null removes the stored token'),
  external_consent: externalConsentBody.nullable().describe('Settings of the banner from your site (consent_provider=external; changing them needs Pro)'),
}).partial().strict();
const integrationsResponse = z.object({
  ...integrationFields,
  gtm_ss_enabled: z.boolean().nullable(), fb_capi_enabled: z.boolean().nullable(), conversion_tracking_mode: z.string().nullable(),
  cookie_consent_enabled: z.boolean().nullable(), consent_logging_enabled: z.boolean().nullable(), consent_provider: z.string().nullable(),
  external_consent: externalConsentSchema.nullable(), facebook_capi_token_set: z.boolean(), updated_at: z.string().nullable(),
});

const SETTINGS: ApiOperation[] = [
  { operationId: 'get_checkout_settings', method: 'GET', path: '/settings/checkout', tag: 'Settings', scope: S.SYSTEM_READ, summary: 'Read checkout settings', response: checkoutSettingsSchema },
  { operationId: 'update_checkout_settings', method: 'PATCH', path: '/settings/checkout', tag: 'Settings', scope: S.SYSTEM_WRITE, summary: 'Change checkout settings', body: checkoutSettingsSchema, response: checkoutSettingsSchema },
  { operationId: 'get_integrations', method: 'GET', path: '/integrations', tag: 'Settings', scope: S.INTEGRATIONS_READ, summary: 'Read tracking and consent integrations (no secrets)', response: integrationsResponse },
  { operationId: 'update_integrations', response: savedIntegrationsResponse, method: 'PATCH', path: '/integrations', tag: 'Settings', scope: S.INTEGRATIONS_WRITE, summary: 'Update tracking and consent integrations', body: integrationsBody,
    description: 'Only the sent fields change. Switching to consent_provider=external or changing external_consent needs Pro (403); going back to sellf never does. Setting umami_script_url, umami_website_id, gtm_container_id, gtm_server_container_url, facebook_pixel_id, ga4_measurement_id, google_ads_conversion_id or external_consent needs a key with full access (403 otherwise); null is always accepted.' },
];

const SYSTEM: ApiOperation[] = [
  { operationId: 'get_system_status', response: systemStatusResponse, method: 'GET', path: '/system/status', tag: 'System', scope: S.SYSTEM_READ, summary: 'Detailed system status' },
  { operationId: 'check_for_update', response: updateCheckResponse, method: 'GET', path: '/system/update-check', tag: 'System', scope: S.SYSTEM_READ, summary: 'Check for a newer Sellf release',
    query: z.object({ force: z.enum(['true', 'false']).optional().describe('Bypass the one-hour cache') }) },
  { operationId: 'start_upgrade', method: 'POST', path: '/system/upgrade', tag: 'System', scope: S.SYSTEM_WRITE, status: [202], noBody: true, summary: 'Start the self-upgrade',
    description: 'Returns a token for get_upgrade_status and the server log path for this upgrade. One upgrade at a time.', response: UpgradeStartResponse },
  { operationId: 'get_upgrade_status', response: upgradeStatusResponse, method: 'GET', path: '/system/upgrade-status', tag: 'System', scope: S.SYSTEM_READ, summary: 'Progress of a running upgrade', query: z.object({ token: uuid }) },
  { operationId: 'get_maintenance_mode', method: 'GET', path: '/system/maintenance', tag: 'System', scope: S.SYSTEM_READ, summary: 'Read maintenance mode and its source',
    description: 'Active when the server file, SELLF_MAINTENANCE or the database switch is on; the file wins. Says where the file is looked for.', response: maintenanceStatusSchema },
  { operationId: 'update_maintenance_mode', method: 'PATCH', path: '/system/maintenance', tag: 'System', scope: S.SYSTEM_WRITE, summary: 'Switch maintenance mode (database source) on or off',
    description: 'While on, the shop, checkout, embed, login wall and new payments answer 503; the admin panel, API v1 and Stripe webhooks keep working. Turning it off clears message and expected end. Audited.',
    body: maintenanceChangeSchema, response: maintenanceStatusSchema },
];

const sessionOnly = { tag: 'API keys' as const, auth: 'session' as const, mcpExclude: true };
const API_KEYS: ApiOperation[] = [
  { ...sessionOnly, operationId: 'list_api_keys', response: keyListResponse, method: 'GET', path: '/api-keys', summary: 'List API keys (without secrets)' },
  { ...sessionOnly, operationId: 'create_api_key', response: createdKeyResponse, method: 'POST', path: '/api-keys', status: [201], summary: 'Create an API key (full key shown once)', bodyHint: 'name, scopes[], rate_limit_per_minute?, expires_at?' },
  { ...sessionOnly, operationId: 'get_api_key', response: keyDetailResponse, method: 'GET', path: '/api-keys/{id}', summary: 'Get an API key' },
  { ...sessionOnly, operationId: 'update_api_key', response: updatedKeyResponse, method: 'PATCH', path: '/api-keys/{id}', summary: 'Rename or deactivate an API key', bodyHint: 'name?, is_active?' },
  { ...sessionOnly, operationId: 'revoke_api_key', response: revokedKeyResponse, method: 'DELETE', path: '/api-keys/{id}', summary: 'Revoke an API key', query: z.object({ reason: z.string().optional() }) },
  { ...sessionOnly, operationId: 'rotate_api_key', response: rotatedKeyResponse, method: 'POST', path: '/api-keys/{id}/rotate', status: [201, 207], summary: 'Rotate an API key (full new key shown once)', bodyHint: 'grace_period_hours? (0–168, default 24)', description: 'Zero disables the old key immediately. HTTP 207 means the old key remains active.' },
];

const META: ApiOperation[] = [
  { operationId: 'get_openapi_spec', method: 'GET', path: '/openapi.json', tag: 'Meta', auth: 'public', envelope: 'raw', mcpExclude: true,
    summary: 'This OpenAPI 3.1 description', description: 'Public, cacheable, no secrets. Generated from the operation registry and the route validators.' },
];

export const API_OPERATIONS: readonly ApiOperation[] = [
  ...PRODUCTS, ...OFFERS, ...TEMPLATES, ...CATALOG, ...UPSELLS, ...COUPONS, ...PAYMENTS, ...REFUNDS,
  ...USERS, ...LICENSES, ...IMPORTS, ...WEBHOOKS, ...ANALYTICS, ...SETTINGS, ...SYSTEM, ...API_KEYS, ...META,
];
