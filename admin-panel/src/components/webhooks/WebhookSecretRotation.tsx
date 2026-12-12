'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { api, isExpectedApiError } from '@/lib/api/client';
import { Button } from '@/components/ui/Modal';
import WebhookSecretOnce from '@/components/webhooks/WebhookSecretOnce';

interface WebhookSecretRotationProps {
  endpointId: string;
  /** Short form from the API (`whsec_…a1b2`); '' when the stored value is unreadable. */
  secret: string;
  onRotated: () => void;
}

export default function WebhookSecretRotation({ endpointId, secret, onRotated }: WebhookSecretRotationProps) {
  const t = useTranslations('admin.webhooks');
  const [rotatedSecret, setRotatedSecret] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);

  const rotate = async () => {
    setPending(true);
    try {
      const result = await api.postCustom<{ secret: string }>(`webhooks/${endpointId}/rotate-secret`);
      setRotatedSecret(result.secret);
      setConfirming(false);
      onRotated();
    } catch (err) {
      if (isExpectedApiError(err)) return;
      toast.error(t('rotateSecretError'));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="space-y-2">
      {rotatedSecret ? <WebhookSecretOnce secret={rotatedSecret} /> : secret ? (
        <>
          <code className="block w-full px-3 py-2 border-2 border-sf-border-medium bg-sf-deep text-sf-body font-mono text-sm">{secret}</code>
          <p className="text-sm text-sf-muted">{t('secretMaskedHint')}</p>
        </>
      ) : <p className="text-sm text-sf-muted">{t('secretUnavailable')}</p>}
      {confirming ? (
        <div className="space-y-2">
          <p className="text-sm text-sf-warning">{t('rotateSecretWarning')}</p>
          <Button type="button" variant="danger" disabled={pending} loading={pending} onClick={rotate}>{t('confirmRotateSecret')}</Button>
          <Button type="button" variant="secondary" disabled={pending} onClick={() => setConfirming(false)}>{t('cancelRotateSecret')}</Button>
        </div>
      ) : <Button type="button" variant="danger" onClick={() => setConfirming(true)}>{t('rotateSecret')}</Button>}
    </div>
  );
}
