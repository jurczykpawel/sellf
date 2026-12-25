/**
 * Consent to immediate delivery: which fields a cart needs and whether the buyer ticked them.
 * Safe for the browser; the server reads the products from the order (delivery-consent-server.ts).
 */
import { z } from 'zod';

export const DELIVERY_CONSENT_CODE = 'DELIVERY_CONSENT_REQUIRED';
export const DELIVERY_CONSENT_MAX_LENGTH = 1000;

export interface DeliveryConsentProduct {
  id: string;
  name: string;
  sales_mode?: string | null;
  delivery_consent_required?: boolean | null;
  delivery_consent_text_pl?: string | null;
  delivery_consent_text_en?: string | null;
}

/** One checkbox: products that show the same text share it. */
export interface ConsentGroup { text: string; productIds: string[]; productNames: string[] }

export const acceptedConsentSchema = z.array(z.object({
  text: z.string().max(DELIVERY_CONSENT_MAX_LENGTH), productIds: z.array(z.string()).max(30),
})).max(30);
export type AcceptedConsent = z.infer<typeof acceptedConsentSchema>;

export function consentGroups(products: DeliveryConsentProduct[], locale: string | null | undefined): ConsentGroup[] {
  const groups = new Map<string, ConsentGroup>();
  for (const product of products) {
    // Managed Payments: Link is the seller, so the shop collects nothing.
    if (!product.delivery_consent_required || product.sales_mode === 'managed') continue;
    const text = (locale === 'pl' ? product.delivery_consent_text_pl : product.delivery_consent_text_en)?.trim();
    if (!text) continue;
    const group = groups.get(text) ?? { text, productIds: [], productNames: [] };
    group.productIds.push(product.id);
    group.productNames.push(product.name);
    groups.set(text, group);
  }
  return [...groups.values()];
}

/** Identifies what a ticked box stands for: a changed text or product set is a new, unticked box. */
export function consentKey(group: { text: string; productIds: string[] }): string {
  return JSON.stringify([group.text, [...group.productIds].sort()]);
}

export function hasConsent(groups: ConsentGroup[], accepted: unknown): boolean {
  if (!groups.length) return true;
  const parsed = acceptedConsentSchema.safeParse(accepted);
  if (!parsed.success) return false;
  const ticked = new Set(parsed.data.map(consentKey));
  return groups.every(group => ticked.has(consentKey(group)));
}

const consentText = z.string().trim().max(DELIVERY_CONSENT_MAX_LENGTH).nullable().optional();
/** The product setting, shared by the form, API v1 and MCP. */
export const deliveryConsentFieldsSchema = z.object({
  delivery_consent_required: z.boolean().optional(),
  delivery_consent_text_pl: consentText,
  delivery_consent_text_en: consentText,
});

export function validateDeliveryConsentFields(input: unknown): string[] {
  const parsed = deliveryConsentFieldsSchema.safeParse(input);
  if (!parsed.success) return parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`);
  const { delivery_consent_required: required, delivery_consent_text_pl: pl, delivery_consent_text_en: en } = parsed.data;
  // A change that sends no text keeps the saved ones; the database requires both once switched on.
  if (!required || (pl === undefined && en === undefined)) return [];
  return Object.entries({ delivery_consent_text_pl: pl, delivery_consent_text_en: en })
    .filter(([, text]) => !text).map(([field]) => `${field}: required when the consent is switched on`);
}
