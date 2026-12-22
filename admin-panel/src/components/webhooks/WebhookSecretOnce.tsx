'use client';

/**
 * The full signing secret, shown once right after endpoint creation or rotation.
 * Later reads return only the short form (`whsec_…a1b2`), so the value lives in
 * component state only and disappears when its dialog closes.
 * @see src/lib/webhooks/mask.ts
 */
import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button } from '@/components/ui/Modal';

export default function WebhookSecretOnce({ secret }: { secret: string }) {
  const t = useTranslations('admin.webhooks');
  const inputId = useId();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      toast.success(t('secretCopied'));
    } catch {
      toast.error(t('copySecretError'));
    }
  };

  return (
    <div className="space-y-2">
      <label htmlFor={inputId} className="sr-only">{t('secret')}</label>
      <div className="flex gap-2">
        <input id={inputId} type="text" readOnly autoComplete="off" spellCheck={false} value={secret}
          onFocus={(event) => event.currentTarget.select()}
          className="min-w-0 flex-1 px-3 py-2 border-2 border-sf-border-medium bg-sf-deep text-sf-body font-mono text-sm" />
        <Button type="button" variant="secondary" onClick={copy}>{t('copy')}</Button>
      </div>
      <p role="status" className="text-sm text-sf-warning">{t('secretShownOnce')}</p>
    </div>
  );
}
