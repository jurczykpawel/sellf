/**
 * Product content delivery types: the published OpenAPI document, the API validator and the
 * database constraint accept the same values, so a generated client never sends a refused one.
 * @see src/lib/validations/product.ts (CONTENT_DELIVERY_TYPES)
 * @see src/lib/api/dto/product.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildOpenApiSpec } from '@/lib/api/openapi/spec';
import { validateCreateProduct, validateUpdateProduct } from '@/lib/validations/product';

const spec = buildOpenApiSpec();
const schemas = spec.components.schemas as Record<string, unknown>;
const SNAPSHOT = path.resolve(__dirname, '../../../../../supabase/schema.snapshot.sql');

type Json = Record<string, unknown>;
const paths = spec.paths as Record<string, Record<string, Json>>;

/** content_delivery_type enum anywhere in a schema, following $refs. */
function deliveryEnum(schema: unknown, seen = new Set<string>()): string[] | undefined {
  if (!schema || typeof schema !== 'object') return undefined;
  const s = schema as Json;
  if (typeof s.$ref === 'string') {
    if (seen.has(s.$ref)) return undefined;
    seen.add(s.$ref);
    return deliveryEnum(schemas[s.$ref.split('/').pop()!], seen);
  }
  const own = (s.properties as Record<string, { enum?: string[] }> | undefined)?.content_delivery_type?.enum;
  if (own) return own;
  for (const value of Object.values(s)) {
    const found = deliveryEnum(value, seen);
    if (found) return found;
  }
  return undefined;
}

function publishedTypes(path: string, method: string, kind: 'body' | 'response'): string[] {
  const op = paths[path][method];
  const node = kind === 'body' ? op.requestBody : op.responses;
  return [...(deliveryEnum(node) ?? [])].sort();
}

function databaseTypes(): string[] {
  const sql = fs.readFileSync(SNAPSHOT, 'utf8');
  const check = sql.match(/products_content_delivery_type_check CHECK \(\(content_delivery_type = ANY \(ARRAY\[([^\]]+)\]/);
  return [...(check?.[1].matchAll(/'([a-z_]+)'::text/g) ?? [])].map((m) => m[1]).sort();
}

const base = { name: 'Delivery contract', slug: 'delivery-contract', price: 10, currency: 'PLN' };

describe('product content delivery types', () => {
  it('publishes exactly the types the database stores', () => {
    const stored = databaseTypes();
    expect(stored.length).toBeGreaterThan(0);
    expect(publishedTypes('/products', 'post', 'body')).toEqual(stored);
    expect(publishedTypes('/products/{id}', 'patch', 'body')).toEqual(stored);
    expect(publishedTypes('/products/{id}', 'get', 'response')).toEqual(stored);
  });

  it('accepts every published type on create and update and refuses others', () => {
    for (const type of databaseTypes()) {
      expect(validateCreateProduct({ ...base, content_delivery_type: type }).isValid, type).toBe(true);
      expect(validateUpdateProduct({ content_delivery_type: type }).isValid, type).toBe(true);
    }
    expect(validateCreateProduct({ ...base, content_delivery_type: 'download' }).errors).toContain('Invalid content delivery type');
  });
});
