/** Auth email bodies and deployment copies. @see supabase/templates/README.md */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

it.each(['confirmation', 'magic-link'])('%s includes conditional purchase details in both languages', name => {
  const html = readFileSync(path.resolve(__dirname, `../../../../supabase/templates/${name}.html`), 'utf8');
  expect(html).toContain('{{ if eq .Data.locale "en" }}');
  for (const field of ['event_date', 'event_online_url', 'transfer', 'license_key', 'payment_received', 'purchase_product', 'purchase_amount', 'release_text', 'pay_url', 'participants_url']) {
    expect(html).toMatch(new RegExp(`\\{\\{ (?:else )?if (?:and )?\\.Data\\.${field}[ )}]`));
  }
  for (const kind of ['transfer_placed', 'payment_reminder', 'order_cancelled', 'participants_needed']) expect(html).toContain(`eq .Data.mail_kind "${kind}"`);
  expect(html).toBe(readFileSync(path.resolve(__dirname, `../../../public/auth-email-templates/${name}.html`), 'utf8'));
});

// A cancelled order cannot be paid, so its mail links to the order without promising payment details.
it.each(['confirmation', 'magic-link'])('%s order link of a cancellation mail does not offer payment', name => {
  const html = readFileSync(path.resolve(__dirname, `../../../../supabase/templates/${name}.html`), 'utf8');
  const link = html.split('\n').find(line => line.includes('href="{{ .Data.pay_url }}"'))!;
  expect(link).toMatch(/\{\{ if eq \.Data\.mail_kind "order_cancelled" \}\}\{\{ if eq \.Data\.locale "en" \}\}View the cancelled order\{\{ else \}\}Zobacz anulowane zamówienie\{\{ end \}\}\{\{ else \}\}/);
});

// A purchase mail thanks for the purchase, also to an existing account; the sign-up welcome is
// only for a mail without a purchase (QA4 AF-S5, AF-S6).
it.each(['confirmation', 'magic-link'])('%s greets a purchase as a purchase, not as a sign-up', name => {
  const html = readFileSync(path.resolve(__dirname, `../../../../supabase/templates/${name}.html`), 'utf8');
  expect(html).toContain('{{ else if .Data.purchase_amount }}{{ if eq .Data.locale "en" }}Thank you for your purchase!{{ else }}Dziękujemy za zakup!{{ end }}');
  expect(html).toMatch(/\{\{ else if \.Data\.purchase_amount \}\}<p[^>]*>\{\{ if eq \.Data\.locale "en" \}\}Thank you for your purchase\./);
});

it('purchase mail subjects thank for the purchase in config and the deployment guide', () => {
  const purchase = '{{ else if .Data.purchase_amount }}{{ if eq .Data.locale "en" }}Thank you for your purchase{{ else }}Dziękujemy za zakup{{ end }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}';
  const config = readFileSync(path.resolve(__dirname, '../../../../supabase/config.toml'), 'utf8');
  const readme = readFileSync(path.resolve(__dirname, '../../../../supabase/templates/README.md'), 'utf8');
  for (const template of ['magic_link', 'confirmation']) {
    expect(config.split(`[auth.email.template.${template}]`)[1].split('\n')[1]).toContain(purchase);
    expect(readme.split(`mailer_subjects_${template}\``)[1].split('\n')[0]).toContain(purchase);
  }
});

// Mail clients remove inline SVG, so the logo is a PNG served by the shop.
it.each(['confirmation', 'email-change', 'invite', 'magic-link', 'recovery'])('%s shows the logo as an image file of the shop', name => {
  const html = readFileSync(path.resolve(__dirname, `../../../../supabase/templates/${name}.html`), 'utf8');
  expect(html).not.toContain('<svg');
  const file = html.match(/<img src="\{\{ \.SiteURL \}\}\/([\w-]+\.png)" width="64" height="64" alt=""/)?.[1];
  expect(file).toBeDefined();
  const png = readFileSync(path.resolve(__dirname, '../../../public', file!));
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([128, 128]);
  expect(html).toBe(readFileSync(path.resolve(__dirname, `../../../public/auth-email-templates/${name}.html`), 'utf8'));
});
