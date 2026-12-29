/** Every auth mail names the shop; the text never says Sellf. @see supabase/templates/README.md */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { AUTH_EMAIL_TEMPLATES } from '@/lib/auth/auth-email-templates';

const root = join(process.cwd(), '..');

it.each(AUTH_EMAIL_TEMPLATES.map(t => t.file))('%s uses the shop name, else the shop address', file => {
  const html = readFileSync(join(root, 'supabase/templates', file), 'utf8');
  expect(html).not.toContain('Sellf');
  for (const part of [/<title>.*?<\/title>/, /<h1[^>]*>.*?<\/h1>/, /sent automatically by|wysłany automatycznie przez[^\n]*/]) {
    const line = html.split('\n').find(l => part.test(l));
    expect(line, String(part)).toContain('{{ or .Data.shop_name .SiteURL }}');
  }
});

it('no subject says Sellf', () => {
  for (const template of AUTH_EMAIL_TEMPLATES) expect(template.subject).not.toContain('Sellf');
});
