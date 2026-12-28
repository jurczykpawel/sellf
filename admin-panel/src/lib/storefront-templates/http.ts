/** Scoped HTTP adapters for the shared template lifecycle. @see lifecycle.ts */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ApiAuthError } from '@/lib/api/errors';
import { API_SCOPES } from '@/lib/api/scope-constants';
import { checkRateLimit } from '@/lib/rate-limiting';
import { templateCapabilities } from '@/lib/storefront-templates/capabilities';
import { ENVELOPE_BYTES, parseBoundedJson, result } from '@/lib/storefront-templates/json';
import { offerLifecycle } from '@/lib/storefront-templates/offer-lifecycle';
import { storefrontLifecycle } from '@/lib/storefront-templates/lifecycle';
import { getTemplatePrincipal, verifyTemplateApiKey, verifyTemplateSession } from '@/lib/storefront-templates/mutations';
import { preparePreview, PREVIEW_HEADERS, previewSchema } from '@/lib/storefront-templates/preview';
import { readTemplateLicenseStatuses, saveTemplateCredential, templateCredentialInputSchema } from '@/lib/storefront-templates/template-credentials';
import type { NextRequest } from 'next/server';
import type { PreviewResult } from '@/lib/storefront-templates/preview';
import type { ValidationResult } from '@/lib/storefront-templates/json';

const bodies = {
  license_save: templateCredentialInputSchema,
  draft: z.strictObject({ expectedRevision: z.unknown(), config: z.unknown() }),
  reset: z.strictObject({ expectedRevision: z.unknown(), templateId: z.unknown(), field: z.unknown() }),
  publish: z.strictObject({ expectedRevision: z.unknown() }),
  rollback: z.strictObject({ expectedRevision: z.unknown(), targetRevision: z.unknown() }),
  validate: z.strictObject({ config: z.unknown(), mode: z.unknown() }),
  diff: z.strictObject({ fromRevision: z.unknown(), toRevision: z.unknown() }),
  preview: previewSchema,
};
const offerBodies = { ...bodies, reset: z.strictObject({ expectedRevision: z.unknown(), field: z.unknown() }), history: z.strictObject({ beforeRevision: z.unknown().optional(), limit: z.unknown().optional() }) };
export interface TemplateHttpPreviewResult extends PreviewResult { previewPath: string }
type Operation = keyof typeof offerBodies | 'read' | 'capabilities' | 'license_status';
export type TemplateHttpOperation = Operation;

/** API-key scope a template/offer HTTP operation requires. The OpenAPI registry is checked against this. */
export function templateOperationScope(operation: Operation): typeof API_SCOPES[keyof typeof API_SCOPES] {
  if (operation === 'draft' || operation === 'reset' || operation === 'license_save') return API_SCOPES.TEMPLATES_WRITE;
  if (operation === 'publish' || operation === 'rollback') return API_SCOPES.TEMPLATES_ACTIVATE;
  return API_SCOPES.TEMPLATES_READ;
}
const json = (data: unknown, status = 200): NextResponse => NextResponse.json(data, { status, headers: { ...PREVIEW_HEADERS, ...(status === 429 ? { 'Retry-After': '60' } : {}) } });
function responseFailure(code: string, status: number, validation: ValidationResult | null, operation: Operation): NextResponse {
  return json({ code, message: `Storefront ${operation} could not be completed`, validation, currentRevision: null }, status);
}

/** Header credentials take precedence over any ambient session. */
export async function templateRequestPrincipal(request: NextRequest) {
  return request.headers.has('authorization') || request.headers.has('x-api-key')
    ? verifyTemplateApiKey(request, true) : verifyTemplateSession(request, true);
}

export async function templateHttp(request: NextRequest, operation: Operation, productId?: string): Promise<NextResponse> {
  const failure = (code: string, status: number, validation: ValidationResult | null = null) => responseFailure(code, status, validation, operation);
  try {
    const auth = await templateRequestPrincipal(request);
    if (!auth) return failure('UNAUTHORIZED', 401);
    const actor = getTemplatePrincipal(auth, templateOperationScope(operation));
    if (!actor) return failure('FORBIDDEN', 403);
    if (!(await checkRateLimit('storefront_http', 120, 1, actor.userId))) return failure('RATE_LIMITED', 429);
    if (productId !== undefined && !z.uuid().safeParse(productId).success) return failure('INVALID', 422, result([{ code: 'SCHEMA', path: '/productId', message: 'Invalid product identifier' }]));
    if (operation === 'history' && productId === undefined) return failure('INVALID', 422);
    if (operation === 'capabilities') return json(templateCapabilities());
    let input: Record<string, unknown> = {};
    const byteLimit = operation === 'license_save' ? 16384 : ENVELOPE_BYTES;
    if (operation !== 'read' && operation !== 'license_status') {
      const reader = request.body?.getReader();
      const chunks: Uint8Array[] = []; let length = 0;
      if (reader) {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > byteLimit) {
              await reader.cancel().catch(() => {});
              return failure('LIMIT', 422, result([{ code: 'LIMIT', path: '', message: 'Request exceeds byte limit', limit: byteLimit }]));
            }
            chunks.push(value);
          }
        } finally { reader.releaseLock(); }
      }
      const parsed = parseBoundedJson(Buffer.concat(chunks), byteLimit, true);
      if (!parsed.valid) return failure(parsed.errors.some(e => e.code === 'LIMIT') ? 'LIMIT' : 'INVALID', 422, parsed);
      const strict = (productId !== undefined ? offerBodies[operation] : bodies[operation as keyof typeof bodies]).safeParse(parsed.data);
      if (!strict.success) {
        const limit = strict.error.issues.some(issue => issue.path.includes('revision'));
        return failure(limit ? 'LIMIT' : 'INVALID', 422, result([{ code: limit ? 'LIMIT' : 'SCHEMA', path: limit ? '/revision' : '', message: 'Invalid request fields', ...(limit ? { limit: Number.MAX_SAFE_INTEGER } : {}) }]));
      }
      input = strict.data;
    }
    if (operation === 'license_save' || operation === 'license_status') {
      const response = operation === 'license_save' ? await saveTemplateCredential(auth, input) : await readTemplateLicenseStatuses(auth);
      if (!response.success && response.missingScope) {
        return json({ code: response.code, message: `Replacing a working template key needs the ${response.missingScope} scope`, validation: null, currentRevision: null }, 403);
      }
      if (!response.success) return failure(response.code, { FORBIDDEN: 403, INVALID: 422, UNAVAILABLE: 503, RATE_LIMITED: 429 }[response.code]);
      return json(operation === 'license_status' ? { statuses: response.data } : response.data);
    }
    if (operation === 'preview') {
      const issuedAt = Date.now();
      const preview = await preparePreview(auth, input, issuedAt, productId);
      if (!preview.success) {
        const { code, message, validation, currentRevision } = preview;
        return json({ code, message, validation, currentRevision }, preview.status);
      }
      const { revision, locale, fixture, expiresAt, validation, effectiveTokens, unusedSlots } = preview.data;
      const evidence = { revision, locale, fixture, expiresAt, validation, effectiveTokens, unusedSlots };
      const query = new URLSearchParams({ locale: evidence.locale, fixture: evidence.fixture, issuedAt: String(issuedAt) });
      if (productId !== undefined) query.set('productId', productId.toLowerCase());
      const data: TemplateHttpPreviewResult = { ...evidence, previewPath: `/template-preview/${evidence.revision}?${query}` };
      return json(data);
    }
    const response = productId !== undefined
      ? await offerLifecycle(auth, { ...input, operation, productId })
      : await storefrontLifecycle(auth, { ...input, operation });
    if (!response.success) {
      const { code, message, validation, currentRevision } = response;
      return json({ code, message, validation, currentRevision }, response.status);
    }
    if ('data' in response) return json(operation === 'history' ? { history: response.data } : response.data);
    const { revision, validation } = response;
    return json({ revision, validation });
  } catch (error) {
    if (error instanceof ApiAuthError) {
      const code = error.code === 'INVALID_TOKEN' ? 'UNAUTHORIZED' : error.code;
      return failure(code, { UNAUTHORIZED: 401, FORBIDDEN: 403, RATE_LIMITED: 429 }[code]);
    }
    return failure('UNAVAILABLE', 503);
  }
}
