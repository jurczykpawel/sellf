// @vitest-environment happy-dom
/**
 * After an update that changed the Supabase Auth mail templates, the dashboard tells the admin to paste
 * them (C1, 12.1). Supabase does not let Sellf read the templates without a Management API token, so the
 * notice stays until the admin confirms the templates of this version are in place.
 * @see src/lib/auth/auth-email-templates.ts
 * @see src/components/dashboard/AuthEmailTemplatesNotice.tsx
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

const confirm = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { success: toastSuccess } }));
vi.mock('@/lib/actions/auth-email-templates', () => ({ confirmAuthEmailTemplatesUpdated: confirm }));

import { AUTH_EMAIL_TEMPLATES, AUTH_EMAIL_TEMPLATES_VERSION, needsAuthEmailTemplatesNotice } from '@/lib/auth/auth-email-templates';
import AuthEmailTemplatesNotice from '@/components/dashboard/AuthEmailTemplatesNotice';

const root = join(process.cwd(), '..');
const configToml = readFileSync(join(root, 'supabase/config.toml'), 'utf8');
const readme = readFileSync(join(root, 'supabase/templates/README.md'), 'utf8');
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Auth mail templates of this release', () => {
  it('offers the exact subjects and files Supabase uses locally and the README lists', () => {
    expect(AUTH_EMAIL_TEMPLATES.map(t => t.file)).toEqual(['confirmation.html', 'magic-link.html', 'email-change.html', 'recovery.html', 'invite.html']);
    for (const template of AUTH_EMAIL_TEMPLATES) {
      const section = configToml.slice(configToml.indexOf(`[auth.email.template.${template.key}]`));
      expect(section.split('\n')[1]).toBe(`subject = '${template.subject}'`);
      expect(section.split('\n')[2]).toBe(`content_path = "./supabase/templates/${template.file}"`);
      expect(readme).toContain(`- \`${template.subjectField}\`: \`${template.subject}\``);
      // The panel links the copy the shop serves; it must be the released file.
      expect(readFileSync(join(process.cwd(), 'public/auth-email-templates', template.file), 'utf8'))
        .toBe(readFileSync(join(root, 'supabase/templates', template.file), 'utf8'));
    }
  });

  it('asks until the admin confirmed the templates of this version', () => {
    expect(AUTH_EMAIL_TEMPLATES_VERSION).toMatch(/^\d{4}\.\d{1,2}\.\d+$/);
    expect(needsAuthEmailTemplatesNotice(undefined)).toBe(true);
    expect(needsAuthEmailTemplatesNotice('2026.11.0')).toBe(true);
    expect(needsAuthEmailTemplatesNotice(AUTH_EMAIL_TEMPLATES_VERSION)).toBe(false);
  });

  // Changing a template file or subject must raise AUTH_EMAIL_TEMPLATES_VERSION (and this pin), or shops
  // that confirmed the previous templates would never be asked to paste the new ones.
  it('pins the template files and subjects to AUTH_EMAIL_TEMPLATES_VERSION', () => {
    const hash = createHash('sha256');
    for (const template of AUTH_EMAIL_TEMPLATES) hash.update(readFileSync(join(root, 'supabase/templates', template.file)));
    for (const template of AUTH_EMAIL_TEMPLATES) hash.update(`subject = '${template.subject}'`);
    expect({ version: AUTH_EMAIL_TEMPLATES_VERSION, sha256: hash.digest('hex') }).toEqual({
      version: '2026.12.8', sha256: 'b56f55382018486c284a7720f494c9d425dcafb7096ab7f4803426b52c9ffef7',
    });
  });

  it('the local stack, which uses the config.toml templates, starts confirmed', () => {
    const seed = readFileSync(join(root, 'supabase/seed.sql'), 'utf8');
    expect(seed).toContain(`'{"auth_email_templates_version": "${AUTH_EMAIL_TEMPLATES_VERSION}"}'::jsonb`);
  });
});

function show(locale: 'en' | 'pl') {
  return render(React.createElement(NextIntlClientProvider, { locale, messages: locale === 'pl' ? pl : en },
    React.createElement('main', { id: 'main-content', tabIndex: -1 }, React.createElement(AuthEmailTemplatesNotice))));
}

describe('dashboard notice', () => {
  it('gives each template, its subject to copy and the guide, in Polish', () => {
    show('pl');
    const notice = screen.getByRole('region', { name: pl.authEmailTemplates.title });
    for (const template of AUTH_EMAIL_TEMPLATES) {
      const link = notice.querySelector(`a[href="/auth-email-templates/${template.file}"]`);
      expect(link, template.file).not.toBeNull();
      expect((notice.querySelector(`textarea[data-template="${template.key}"]`) as HTMLTextAreaElement).value).toBe(template.subject);
    }
    expect(notice.querySelector('a[href="https://docs.sellf.app/pl/email-setup/"]')).not.toBeNull();
    expect(screen.getByRole('button', { name: pl.authEmailTemplates.confirm })).toBeTruthy();
  });

  it('asks for every listed template, without a count that can go stale', () => {
    expect(en.authEmailTemplates.intro).toContain('paste every template below');
    expect(pl.authEmailTemplates.intro).toContain('wklej wszystkie szablony z listy poniżej');
  });

  it('links the English guide in English', () => {
    show('en');
    expect(document.querySelector('a[href="https://docs.sellf.app/email-setup/"]')).not.toBeNull();
  });

  it('disappears once the admin confirms, and says so when saving failed', async () => {
    confirm.mockResolvedValueOnce({ success: false, error: 'x' }).mockResolvedValueOnce({ success: true });
    show('en');
    fireEvent.click(screen.getByRole('button', { name: en.authEmailTemplates.confirm }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', en.authEmailTemplates.confirmFailed);
    fireEvent.click(screen.getByRole('button', { name: en.authEmailTemplates.confirm }));
    await waitFor(() => expect(screen.queryByRole('region', { name: en.authEmailTemplates.title })).toBeNull());
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it.each(['pl', 'en'] as const)('confirms the saved confirmation once the notice is gone (%s)', async locale => {
    const messages = locale === 'pl' ? pl : en;
    confirm.mockResolvedValueOnce({ success: true });
    show(locale);
    fireEvent.click(screen.getByRole('button', { name: messages.authEmailTemplates.confirm }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith(messages.authEmailTemplates.confirmed));
    expect(document.activeElement?.id).toBe('main-content');
    expect(messages.authEmailTemplates.confirmed).toBeTruthy();
  });
});
