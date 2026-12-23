'use client';

import { useState, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { getRetiredLicenseKeys, revokeSellerLicenseKey, type RetiredLicenseKey } from '@/lib/actions/license-config';
import { BaseModal, ModalHeader, ModalBody, ModalFooter, Button } from '@/components/ui/Modal';

/** Retired signing keys with the action that revokes one. `refreshKey` changes when the signing key does. */
export default function RetiredLicenseKeys({ refreshKey }: { refreshKey: string | null }) {
  const t = useTranslations('settings.licenseKeys.retired');
  const locale = useLocale();
  const [keys, setKeys] = useState<RetiredLicenseKey[]>([]);
  const [selected, setSelected] = useState<RetiredLicenseKey | null>(null);
  const [working, setWorking] = useState(false);

  const load = useCallback(async () => {
    const res = await getRetiredLicenseKeys().catch(() => null);
    if (res?.success) setKeys(res.data ?? []);
    else toast.error(t('loadError'));
  }, [t]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const revoke = async (kid: string) => {
    setWorking(true);
    try {
      const res = await revokeSellerLicenseKey(kid);
      if (res.success) toast.success(t('success'));
      else toast.error(t('error'));
      setSelected(null);
      await load();
    } finally {
      setWorking(false);
    }
  };

  if (!keys.length) return null;

  return (
    <div className="space-y-2" data-testid="retired-license-keys">
      <h3 className="text-sm font-semibold text-sf-heading">{t('title')}</h3>
      <p className="text-xs text-sf-muted">{t('hint')}</p>
      <ul className="border-2 border-sf-border-medium divide-y divide-sf-border">
        {keys.map(key => (
          <li key={key.kid} data-kid={key.kid} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-3">
            <code className="font-mono text-xs text-sf-heading break-all">{key.kid}</code>
            <span className="text-xs text-sf-muted">{t('added', { date: new Date(key.createdAt).toLocaleDateString(locale) })}</span>
            <span className="text-xs text-sf-muted flex-1">{t('licenses', { count: key.validLicenses })}</span>
            <button type="button" onClick={() => setSelected(key)} className="text-xs font-medium text-sf-danger hover:underline">
              {t('revoke')}
            </button>
          </li>
        ))}
      </ul>

      <BaseModal isOpen={!!selected} onClose={() => setSelected(null)} size="md">
        {selected && (
          <>
            <ModalHeader title={t('confirmTitle', { kid: selected.kid })} />
            <ModalBody>
              <p className="text-sm text-sf-body">{t('confirmStops', { count: selected.validLicenses })}</p>
              <p className="mt-2 text-sm text-sf-danger">{t('confirmFinal')}</p>
            </ModalBody>
            <ModalFooter>
              <Button variant="secondary" onClick={() => setSelected(null)} disabled={working}>{t('cancel')}</Button>
              <Button variant="danger" onClick={() => revoke(selected.kid)} loading={working}>{t('confirm')}</Button>
            </ModalFooter>
          </>
        )}
      </BaseModal>
    </div>
  );
}
