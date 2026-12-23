// Custom checkout fields — product-level concept usable by ANY checkout
// template (default + tip-jar + future Pro/Embed/etc.). Admin defines the
// shape per product; buyer fills values at /checkout/<slug>; server validates
// values against the product's definitions before creating the payment
// intent / subscription.
//
// Hard caps below exist for DoS protection (huge JSONB blobs would slow
// indexing + writes). They are the single source of truth — DB has no
// per-row size check, the API is the gate.

import { normalizeLicenseDomain } from '@/lib/license-keys/domain';

const FIELD_ID_PATTERN = /^[a-z0-9_-]+$/;
const FIELD_ID_MAX = 64;
const FIELD_LABEL_MAX = 200;
const PLACEHOLDER_MAX = 200;
const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

export const CUSTOM_FIELD_MAX_PER_PRODUCT = 10;
export const CUSTOM_FIELD_MAX_VALUE_LENGTH = 500;
export const CUSTOM_FIELDS_VALUES_MAX_BYTES = 5_000;

export type CustomFieldType = 'text' | 'textarea' | 'email' | 'domain';

// Forward-compat: label as string today, dict {en,pl} later when we add
// multi-language support. Walidator handles both shapes from day one so the
// migration to multi-lang is purely additive on the admin UI side.
export type CustomFieldLabel = string | { en: string; pl: string };

export interface CustomFieldDefinition {
  id: string;
  type: CustomFieldType;
  label: CustomFieldLabel;
  required: boolean;
  max_length: number;
  placeholder?: string;
}

export const PREDEFINED_CUSTOM_FIELDS = {
  license_domain: {
    id: '_sellf_license_domain',
    type: 'domain',
    label: { en: 'License domain', pl: 'Domena licencji' },
    required: false,
    max_length: 253,
    claim: 'domain',
  },
} as const satisfies Record<string, CustomFieldDefinition & { claim: string }>;

export type PredefinedCustomField = keyof typeof PREDEFINED_CUSTOM_FIELDS;

const PREDEFINED_BY_ID = new Map<string, CustomFieldDefinition & { claim: string }>(
  Object.values(PREDEFINED_CUSTOM_FIELDS).map((field) => [field.id, field]),
);
const RESERVED_FIELD_PREFIX = '_sellf_';

export function createPredefinedCustomField(kind: PredefinedCustomField): CustomFieldDefinition {
  const field = PREDEFINED_CUSTOM_FIELDS[kind];
  return structuredClone({
    id: field.id,
    type: field.type,
    label: field.label,
    required: field.required,
    max_length: field.max_length,
  });
}

export function customFieldClaimName(fieldId: string): string | null {
  if (!FIELD_ID_PATTERN.test(fieldId) || fieldId.startsWith(RESERVED_FIELD_PREFIX)) return null;
  return `custom_${fieldId.replace(/-/g, '_')}`;
}

export type CustomFieldValues = Record<string, string>;

/**
 * Buyer-facing error of one answer: a stable code the checkout localizes next to
 * the field. `too_long:<max>` carries the limit. `_` keys are form-wide, not per field.
 */
export type CustomFieldErrorCode =
  | 'required' | 'invalid_email' | 'invalid_domain' | 'shared_domain' | 'invalid_value' | 'unknown_field' | `too_long:${number}`;

export type DefinitionsResult =
  | { ok: true; value: CustomFieldDefinition[] }
  | { ok: false; errors: Record<string, string> };

export type ValuesResult =
  | { ok: true; values: CustomFieldValues }
  | { ok: false; errors: Record<string, string> };

const ALLOWED_TYPES: ReadonlySet<CustomFieldType> = new Set(['text', 'textarea', 'email', 'domain']);

// RFC-5322 lite: enough to reject obvious garbage without locking out odd-but-valid
// TLDs. Server is not the final gate (no SMTP probe here) — Stripe / outbound mail
// will catch the rest.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Tab and line breaks stay legal for textareas; every other control character is garbage.
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

export function isValidEmailFormat(value: string): boolean {
  return EMAIL_PATTERN.test(value.trim());
}

function isValidLabel(label: unknown): label is CustomFieldLabel {
  if (typeof label === 'string') return label.trim().length > 0 && label.length <= FIELD_LABEL_MAX;
  if (label && typeof label === 'object') {
    const obj = label as Record<string, unknown>;
    return (
      typeof obj.en === 'string'
      && typeof obj.pl === 'string'
      && obj.en.trim().length > 0
      && obj.pl.trim().length > 0
      && obj.en.length <= FIELD_LABEL_MAX
      && obj.pl.length <= FIELD_LABEL_MAX
    );
  }
  return false;
}

export function validateCustomFieldDefinitions(defs: unknown): DefinitionsResult {
  if (!Array.isArray(defs)) {
    return { ok: false, errors: { _: 'Definitions must be an array' } };
  }
  if (defs.length > CUSTOM_FIELD_MAX_PER_PRODUCT) {
    return {
      ok: false,
      errors: { _: `Too many fields (max ${CUSTOM_FIELD_MAX_PER_PRODUCT})` },
    };
  }

  const errors: Record<string, string> = {};
  const seenIds = new Set<string>();
  const seenClaims = new Set<string>();
  const out: CustomFieldDefinition[] = [];

  defs.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object') {
      errors[String(index)] = 'Field definition must be an object';
      return;
    }
    const f = raw as Record<string, unknown>;

    if (
      typeof f.id !== 'string'
      || f.id.length > FIELD_ID_MAX
      || !FIELD_ID_PATTERN.test(f.id)
      || UNSAFE_OBJECT_KEYS.has(f.id)
    ) {
      errors[String(index)] = 'Invalid id (use [a-z0-9_-])';
      return;
    }
    if (seenIds.has(f.id)) {
      errors[String(index)] = `Duplicate id "${f.id}"`;
      return;
    }
    seenIds.add(f.id);

    const predefined = PREDEFINED_BY_ID.get(f.id);
    if (f.id.startsWith(RESERVED_FIELD_PREFIX) && !predefined) {
      errors[String(index)] = 'Field id uses a reserved namespace';
      return;
    }

    if (typeof f.type !== 'string' || !ALLOWED_TYPES.has(f.type as CustomFieldType)) {
      errors[String(index)] = `Invalid type (allowed: ${[...ALLOWED_TYPES].join(', ')})`;
      return;
    }
    if (predefined && f.type !== predefined.type) {
      errors[String(index)] = `Predefined field must use type ${predefined.type}`;
      return;
    }

    const claimName = predefined?.claim ?? customFieldClaimName(f.id);
    if (claimName && seenClaims.has(claimName)) {
      errors[String(index)] = `Claim name collision for "${claimName}"`;
      return;
    }
    if (claimName) seenClaims.add(claimName);
    if (!isValidLabel(f.label)) {
      errors[String(index)] = 'Invalid label (non-empty string or {en,pl})';
      return;
    }
    if (typeof f.required !== 'boolean') {
      errors[String(index)] = 'required must be boolean';
      return;
    }
    if (
      typeof f.max_length !== 'number'
      || !Number.isInteger(f.max_length)
      || f.max_length < 1
      || f.max_length > CUSTOM_FIELD_MAX_VALUE_LENGTH
    ) {
      errors[String(index)] = `max_length must be 1..${CUSTOM_FIELD_MAX_VALUE_LENGTH}`;
      return;
    }
    if (f.placeholder !== undefined) {
      if (typeof f.placeholder !== 'string' || f.placeholder.length > PLACEHOLDER_MAX) {
        errors[String(index)] = `placeholder must be string up to ${PLACEHOLDER_MAX} chars`;
        return;
      }
    }

    out.push({
      id: f.id,
      type: f.type as CustomFieldType,
      label: f.label as CustomFieldLabel,
      required: f.required,
      max_length: f.max_length,
      ...(typeof f.placeholder === 'string' ? { placeholder: f.placeholder } : {}),
    });
  });

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: out };
}

export interface ValidateValuesOptions {
  /**
   * When true (default — submit-time), missing required values produce errors.
   * When false (mount-time before user has typed), missing values are simply
   * dropped from the result instead of erroring, so the initial pending
   * payment_transactions row can be created with whatever is filled so far.
   */
  requireAll?: boolean;
}

export function validateCustomFieldValues(
  fields: CustomFieldDefinition[],
  values: unknown,
  options: ValidateValuesOptions = {},
): ValuesResult {
  const requireAll = options.requireAll !== false;
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    return { ok: false, errors: { _: 'invalid_value' } };
  }
  const input = values as Record<string, unknown>;
  const errors: Record<string, string> = {};
  const known = new Map(fields.map((f) => [f.id, f]));

  for (const key of Object.keys(input)) {
    if (!known.has(key)) {
      errors[key] = 'unknown_field' satisfies CustomFieldErrorCode;
    }
  }

  const out: CustomFieldValues = {};

  for (const field of fields) {
    const raw = input[field.id];
    if (raw === undefined || raw === null || raw === '') {
      if (field.required && requireAll) errors[field.id] = 'required';
      continue;
    }
    if (typeof raw !== 'string') {
      errors[field.id] = 'invalid_value';
      continue;
    }
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      if (field.required && requireAll) errors[field.id] = 'required';
      continue;
    }
    if (trimmed.length > field.max_length) {
      errors[field.id] = `too_long:${field.max_length}`;
      continue;
    }
    if (CONTROL_CHARACTERS.test(trimmed)) {
      errors[field.id] = 'invalid_value';
      continue;
    }
    if (field.type === 'email' && !EMAIL_PATTERN.test(trimmed)) {
      errors[field.id] = 'invalid_email';
      continue;
    }
    if (field.type === 'domain') {
      const domain = normalizeLicenseDomain(trimmed);
      if (!domain) {
        errors[field.id] = 'invalid_domain';
        continue;
      }
      out[field.id] = domain;
      continue;
    }
    out[field.id] = trimmed;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const serialized = JSON.stringify(out);
  if (new TextEncoder().encode(serialized).byteLength > CUSTOM_FIELDS_VALUES_MAX_BYTES) {
    return { ok: false, errors: { _: 'invalid_value' } };
  }

  return { ok: true, values: out };
}
