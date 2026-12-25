'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { cancelFreeOrder } from '@/lib/actions/free-order';

/** A completed order of nothing: there is no money to refund, so the seller cancels the registration itself. */
export default function FreeOrderSection({ transaction, onRefresh }: {
  transaction: { id: string; status: string; payment_provider?: string | null }; onRefresh: () => void | Promise<void>;
}) {
  const t = useTranslations('admin.payments.freeOrder');
  const [asking, setAsking] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  if (transaction.payment_provider !== 'free' || transaction.status !== 'completed') return null;
  const cancel = async () => {
    setPending(true);
    setFailed(false);
    const result = await cancelFreeOrder(transaction.id);
    setPending(false);
    if (!result.success) { setFailed(true); return; }
    await onRefresh();
  };
  return <section className="space-y-2" data-testid="free-order-section">
    {asking ? <>
      <p className="text-sm text-sf-body">{t('confirm')}</p>
      <button type="button" disabled={pending} onClick={cancel} className="rounded-lg bg-sf-danger-soft px-4 py-2 text-sm font-medium text-sf-danger disabled:opacity-50">{t('yes')}</button>
      <button type="button" disabled={pending} onClick={() => setAsking(false)} className="ml-2 px-4 py-2 text-sm text-sf-muted">{t('no')}</button>
    </> : <button type="button" onClick={() => setAsking(true)} className="rounded-lg border border-sf-border px-4 py-2 text-sm text-sf-heading">{t('cancel')}</button>}
    {failed && <p role="alert" className="text-sm text-sf-danger">{t('failed')}</p>}
  </section>;
}
