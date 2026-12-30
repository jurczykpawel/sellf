/**
 * Supabase Auth mail templates of this release and the admin's confirmation that they are in place.
 * The updater cannot change them (Supabase project configuration) and Sellf cannot read them without a
 * Management API token, so the dashboard asks the admin to paste them after an update that changed them
 * (AuthEmailTemplatesNotice) until the admin confirms. Raise AUTH_EMAIL_TEMPLATES_VERSION to the release
 * version whenever a template file or subject changes; the unit test keeps the subjects equal to
 * supabase/config.toml and supabase/templates/README.md.
 *
 * @see supabase/templates/README.md
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (confirm_auth_email_templates)
 */
import type { createAdminClient } from '@/lib/supabase/admin';
import type { Json } from '@/types/database';

/** Release whose templates and subjects the shop must have (last changed in 2026.12.8). */
export const AUTH_EMAIL_TEMPLATES_VERSION = '2026.12.8';
export const AUTH_EMAIL_TEMPLATES_SETTING = 'auth_email_templates_version';

export interface AuthEmailTemplateInfo {
  /** Supabase template key (config.toml `[auth.email.template.<key>]`, Dashboard → Email Templates). */
  key: 'confirmation' | 'magic_link' | 'email_change' | 'recovery' | 'invite';
  /** File served at /auth-email-templates/<file> and shipped in supabase/templates. */
  file: string;
  /** Management API field of the subject. */
  subjectField: string;
  subject: string;
}

export const AUTH_EMAIL_TEMPLATES: readonly AuthEmailTemplateInfo[] = [
  {
    key: 'confirmation',
    file: 'confirmation.html',
    subjectField: 'mailer_subjects_confirmation',
    subject: '{{ if eq .Data.mail_kind "payment_reminder" }}{{ if eq .Data.locale "en" }}Payment reminder for your order{{ else }}Przypomnienie o płatności za zamówienie{{ end }}{{ else if eq .Data.mail_kind "order_cancelled" }}{{ if eq .Data.locale "en" }}Your order was cancelled{{ else }}Zamówienie anulowane{{ end }}{{ else if eq .Data.mail_kind "participants_needed" }}{{ if eq .Data.locale "en" }}Add the participants of your order{{ else }}Uzupełnij uczestników zamówienia{{ end }}{{ else if eq .Data.mail_kind "transfer_placed" }}{{ if eq .Data.locale "en" }}Bank transfer details for your order{{ else }}Dane do przelewu za zamówienie{{ end }}{{ if .Data.purchase_product }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ end }}{{ else if .Data.payment_received }}{{ if eq .Data.locale "en" }}Payment received{{ else }}Płatność otrzymana{{ end }}{{ if .Data.purchase_product }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ end }}{{ else if .Data.license_key }}{{ if eq .Data.locale "en" }}Your license key{{ else }}Twój klucz licencyjny{{ end }}{{ if .Data.purchase_product }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ end }}{{ else if .Data.purchase_amount }}{{ if eq .Data.locale "en" }}Thank you for your purchase{{ else }}Dziękujemy za zakup{{ end }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ else if .Data.purchase_product }}{{ if eq .Data.locale "en" }}Your order{{ else }}Twoje zamówienie{{ end }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ else }}{{ if eq .Data.locale "en" }}Confirm your email{{ else }}Potwierdź swój email{{ end }}{{ end }}',
  },
  {
    key: 'magic_link',
    file: 'magic-link.html',
    subjectField: 'mailer_subjects_magic_link',
    subject: '{{ if eq .Data.mail_kind "payment_reminder" }}{{ if eq .Data.locale "en" }}Payment reminder for your order{{ else }}Przypomnienie o płatności za zamówienie{{ end }}{{ else if eq .Data.mail_kind "order_cancelled" }}{{ if eq .Data.locale "en" }}Your order was cancelled{{ else }}Zamówienie anulowane{{ end }}{{ else if eq .Data.mail_kind "participants_needed" }}{{ if eq .Data.locale "en" }}Add the participants of your order{{ else }}Uzupełnij uczestników zamówienia{{ end }}{{ else if eq .Data.mail_kind "transfer_placed" }}{{ if eq .Data.locale "en" }}Bank transfer details for your order{{ else }}Dane do przelewu za zamówienie{{ end }}{{ if .Data.purchase_product }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ end }}{{ else if .Data.payment_received }}{{ if eq .Data.locale "en" }}Payment received{{ else }}Płatność otrzymana{{ end }}{{ if .Data.purchase_product }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ end }}{{ else if .Data.license_key }}{{ if eq .Data.locale "en" }}Your license key{{ else }}Twój klucz licencyjny{{ end }}{{ if .Data.purchase_product }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ end }}{{ else if .Data.purchase_amount }}{{ if eq .Data.locale "en" }}Thank you for your purchase{{ else }}Dziękujemy za zakup{{ end }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ else }}{{ if eq .Data.locale "en" }}Your sign-in link{{ else }}Twój link do logowania{{ end }}{{ if .Data.purchase_product }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ end }}{{ end }}',
  },
  {
    key: 'email_change',
    file: 'email-change.html',
    subjectField: 'mailer_subjects_email_change',
    subject: '{{ if ne .Data.locale "en" }}Potwierdź zmianę email{{ if ne .Data.locale "pl" }} / {{ end }}{{ end }}{{ if ne .Data.locale "pl" }}Confirm your email change{{ end }}',
  },
  {
    key: 'recovery',
    file: 'recovery.html',
    subjectField: 'mailer_subjects_recovery',
    subject: '{{ if ne .Data.locale "en" }}Zresetuj hasło{{ if ne .Data.locale "pl" }} / {{ end }}{{ end }}{{ if ne .Data.locale "pl" }}Reset your password{{ end }}',
  },
  {
    key: 'invite',
    file: 'invite.html',
    subjectField: 'mailer_subjects_invite',
    subject: '{{ if ne .Data.locale "en" }}Zaproszenie do sklepu{{ if ne .Data.locale "pl" }} / {{ end }}{{ end }}{{ if ne .Data.locale "pl" }}Invitation to the shop{{ end }}',
  },
];

export function needsAuthEmailTemplatesNotice(confirmedVersion: string | undefined): boolean {
  return confirmedVersion !== AUTH_EMAIL_TEMPLATES_VERSION;
}

export type TemplatesClient = Pick<ReturnType<typeof createAdminClient>, 'from' | 'rpc'>;

/** Release whose templates the admin confirmed; undefined when never confirmed or unreadable. */
export async function readConfirmedAuthEmailTemplatesVersion(client: TemplatesClient): Promise<string | undefined> {
  try {
    const { data, error } = await client.from('shop_config').select('custom_settings').maybeSingle();
    if (error) {
      console.error('[readConfirmedAuthEmailTemplatesVersion] Error:', error.message);
      return undefined;
    }
    const settings = data?.custom_settings;
    const value = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings[AUTH_EMAIL_TEMPLATES_SETTING] : undefined;
    return typeof value === 'string' ? value : undefined;
  } catch (error) {
    console.error('[readConfirmedAuthEmailTemplatesVersion] Error:', error instanceof Error ? error.message : 'Unknown error');
    return undefined;
  }
}

/** Store the confirmation with its audit entry in one transaction; a refused entry saves nothing. */
export async function confirmAuthEmailTemplates(
  client: TemplatesClient,
  audit: { performedBy: string; details?: Record<string, Json> },
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { error } = await client.rpc('confirm_auth_email_templates', {
      p_version: AUTH_EMAIL_TEMPLATES_VERSION,
      p_performed_by: audit.performedBy,
      p_details: audit.details ?? {},
    });
    return error ? { ok: false, error: error.message } : { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}
