/**
 * History import: an order's checkout module values and custom answers, validated with the same schemas the
 * checkout uses, turned into the stored `order_details` / `custom_field_values` that `import_history_items`
 * writes. Only the modules the source shop collected are checked; a module the product now requires but the
 * order lacks is marked missing by the database, as at checkout completion.
 * @see lib/checkout-modules/registry.ts
 * @see lib/validations/custom-checkout-fields.ts
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W415: import RPC)
 */
import { storedCheckoutProfileSchema } from '@/lib/checkout-modules/profile';
import { validateModuleValues } from '@/lib/checkout-modules/registry';
import { validateCustomFieldDefinitions, validateCustomFieldValues } from '@/lib/validations/custom-checkout-fields';
import type { FieldError } from '@/lib/checkout-modules/registry';
import type { CustomFieldValues } from '@/lib/validations/custom-checkout-fields';
import type { Json } from '@/types/database';

export interface ImportOrderProduct { checkout_profile: unknown; custom_checkout_fields: unknown }

export interface ImportOrderDetailsInput {
  /** Module values in the checkout's submit shape, e.g. `{ buyer: { type: 'organization', … }, phone: '+48…', participants: [ … ] }`. */
  modules?: unknown;
  /** Answers to the main product's custom checkout fields: `{ fieldId: text }`. */
  custom_field_values?: unknown;
  /** Quantity of the main line (the checkout's quantity). */
  quantity: number;
  currency: string;
}

export type ImportOrderDetailsResult =
  | { ok: true; order_details: Record<string, Json> | null; custom_field_values: CustomFieldValues }
  | { ok: false; error_code: 'invalid_order_details' | 'invalid_custom_fields'; errors: FieldError[] };

export function importOrderDetails(product: ImportOrderProduct, input: ImportOrderDetailsInput): ImportOrderDetailsResult {
  let orderDetails: Record<string, Json> | null = null;
  if (input.modules != null) {
    const values = input.modules;
    if (typeof values !== 'object' || Array.isArray(values)) return { ok: false, error_code: 'invalid_order_details', errors: [{ field: 'modules', code: 'invalid_type' }] };
    const profile = product.checkout_profile == null ? null : storedCheckoutProfileSchema.safeParse(product.checkout_profile);
    if (profile && !profile.success) return { ok: false, error_code: 'invalid_order_details', errors: [{ field: 'profile', code: 'invalid_configuration' }] };
    const modules = profile?.data.modules ?? [];
    const submitted: Record<string, unknown> = { ...values };
    // The quantity module records the main line's quantity, which participants are counted against.
    if (modules.some(m => m.id === 'quantity')) {
      if (submitted.quantity !== undefined && submitted.quantity !== input.quantity) {
        return { ok: false, error_code: 'invalid_order_details', errors: [{ field: 'quantity', code: 'quantity_mismatch' }] };
      }
      submitted.quantity = input.quantity;
    }
    const collected = { v: 1 as const, modules: modules.filter(m => m.id in submitted) };
    const result = validateModuleValues(collected, submitted, { locale: 'en', currency: input.currency, quantity: input.quantity });
    if (!result.success) return { ok: false, error_code: 'invalid_order_details', errors: result.errors };
    orderDetails = result.details;
  }
  let answers: CustomFieldValues = {};
  if (input.custom_field_values != null) {
    const definitions = validateCustomFieldDefinitions(product.custom_checkout_fields ?? []);
    if (!definitions.ok) return { ok: false, error_code: 'invalid_custom_fields', errors: [{ field: 'custom_checkout_fields', code: 'invalid_configuration' }] };
    // Historical answers: a field the product made required later is not demanded of old orders.
    const result = validateCustomFieldValues(definitions.value, input.custom_field_values, { requireAll: false });
    if (!result.ok) return { ok: false, error_code: 'invalid_custom_fields', errors: Object.entries(result.errors).map(([field, code]) => ({ field, code })) };
    answers = result.values;
  }
  return { ok: true, order_details: orderDetails, custom_field_values: answers };
}
