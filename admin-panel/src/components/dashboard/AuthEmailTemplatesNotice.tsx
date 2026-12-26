'use client';

/**
 * Dashboard notice: paste the Supabase Auth mail templates of this release (C1, 12.1).
 * Shown to admins until they confirm; the confirmation is audited.
 * @see src/lib/auth/auth-email-templates.ts
 * @see src/lib/actions/auth-email-templates.ts
 */
import { useId, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { confirmAuthEmailTemplatesUpdated } from '@/lib/actions/auth-email-templates';
import { AUTH_EMAIL_TEMPLATES, AUTH_EMAIL_TEMPLATES_VERSION } from '@/lib/auth/auth-email-templates';

export default function AuthEmailTemplatesNotice() {
  const t = useTranslations('authEmailTemplates');
  const locale = useLocale();
  const titleId = useId();
  const [hidden, setHidden] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  if (hidden) return null;

  const copy = async (key: string, subject: string) => {
    try {
      await navigator.clipboard.writeText(subject);
      setCopied(key);
    } catch {
      // Clipboard refused (e.g. insecure origin): the subject stays selectable in its field.
      setCopied(null);
    }
  };

  const confirm = async () => {
    setSaving(true);
    setFailed(false);
    const result = await confirmAuthEmailTemplatesUpdated();
    setSaving(false);
    if (result.success) {
      setHidden(true);
      document.getElementById('main-content')?.focus();
      toast.success(t('confirmed'));
    } else setFailed(true);
  };

  return (
    <section aria-labelledby={titleId} className="mb-4 rounded-xl border border-sf-warning bg-sf-warning-soft p-4 text-sf-body">
      <h2 id={titleId} className="text-base font-semibold text-sf-heading">{t('title')}</h2>
      <p className="mt-1 text-sm">{t('intro', { version: AUTH_EMAIL_TEMPLATES_VERSION })}</p>
      <p className="mt-1 text-sm">{t('steps')}</p>
      <ul className="mt-3 space-y-3">
        {AUTH_EMAIL_TEMPLATES.map(template => {
          const subjectId = `${titleId}-${template.key}`;
          return (
            <li key={template.key} className="rounded-lg border border-sf-border bg-sf-raised p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-sf-heading">{t(`templates.${template.key}`)}</span>
                <a href={`/auth-email-templates/${template.file}`} target="_blank" rel="noopener" className="text-sm font-medium text-sf-accent underline">
                  {t('openFile', { file: template.file })}
                </a>
              </div>
              <label htmlFor={subjectId} className="mt-2 block text-xs font-medium text-sf-muted">{t('subjectLabel')}</label>
              <textarea id={subjectId} data-template={template.key} readOnly rows={2} value={template.subject}
                className="mt-1 w-full resize-y rounded border border-sf-border bg-sf-input p-2 font-mono text-xs text-sf-heading" />
              <button type="button" onClick={() => copy(template.key, template.subject)}
                className="mt-1 text-sm font-medium text-sf-accent underline">
                {copied === template.key ? t('copied') : t('copySubject')}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <a href={`https://docs.sellf.app/${locale === 'pl' ? 'pl/' : ''}email-setup/`} target="_blank" rel="noopener"
          className="text-sm font-medium text-sf-heading underline">{t('guide')}</a>
        <button type="button" onClick={confirm} disabled={saving}
          className="rounded-lg bg-sf-accent-bg px-4 py-2 text-sm font-medium text-white hover:bg-sf-accent-hover disabled:opacity-60">
          {t('confirm')}
        </button>
      </div>
      {failed && <p role="alert" className="mt-2 text-sm text-sf-danger">{t('confirmFailed')}</p>}
    </section>
  );
}
