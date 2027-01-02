/** Every auth mail names the shop; the text never says Sellf. @see supabase/templates/README.md */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { AUTH_EMAIL_TEMPLATES } from '@/lib/auth/auth-email-templates';

const root = join(process.cwd(), '..');

/** Sellf prepares these two and puts `shop_name` in them. Auth sends the rest on its own, where only the account holder could set it. */
const prepared = ['confirmation.html', 'magic-link.html'];
const files = AUTH_EMAIL_TEMPLATES.map(t => t.file);
const template = (file: string) => readFileSync(join(root, 'supabase/templates', file), 'utf8');
const namingLines = (html: string) => [/<title>.*?<\/title>/, /<h1[^>]*>.*?<\/h1>/, /sent automatically by|wysłany automatycznie przez[^\n]*/]
  .map(part => html.split('\n').find(l => part.test(l)));

it.each(files.filter(f => prepared.includes(f)))('%s uses the shop name, else the shop address', file => {
  expect(template(file)).not.toContain('Sellf');
  for (const line of namingLines(template(file))) expect(line).toContain('{{ or .Data.shop_name .SiteURL }}');
});

it.each(files.filter(f => !prepared.includes(f)))('%s shows the shop address and nothing from the account', file => {
  expect(template(file)).not.toContain('Sellf');
  expect(template(file).replace(/\{\{ if (?:eq|ne) \.Data\.locale "(?:en|pl)" \}\}/g, '')).not.toContain('.Data.');
  for (const line of namingLines(template(file))) expect(line).toContain('{{ .SiteURL }}');
});

it('no subject says Sellf', () => {
  for (const template of AUTH_EMAIL_TEMPLATES) expect(template.subject).not.toContain('Sellf');
});
