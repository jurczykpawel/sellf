'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { getSalesModeSettings, listManagedProducts, saveSalesModeSettings, type SalesModeSettings } from '@/lib/actions/sales-mode';

export default function ManagedPaymentsSettings() {
  const t = useTranslations('paymentMode');
  const [form, setForm] = useState<SalesModeSettings | null>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const locale = useLocale();
  // Filled only while the saved switch is off.
  const [unavailable, setUnavailable] = useState<{ id: string; name: string }[]>([]);
  const loadUnavailable = async (enabled: boolean) =>
    setUnavailable(enabled ? [] : (await listManagedProducts().catch(() => null))?.data ?? []);
  useEffect(() => {
    let active = true;
    getSalesModeSettings().then(result => {
      if (!active) return;
      setForm(result.data ?? null);
      if (result.data) void loadUnavailable(result.data.managed_payments_enabled);
    }).catch(() => { if (active) setForm(null); });
    return () => { active = false; };
  }, []);
  if (!form) return <p role="status">{t(form === null ? 'loadError' : 'loading')}</p>;
  const change = (next: Partial<SalesModeSettings>) => { setForm({ ...form, ...next }); setMessage(''); };
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!form || busy) return;
    setBusy(true);
    const result = await saveSalesModeSettings(form).catch(() => ({ success: false }));
    setMessage(t(result.success ? 'saved' : 'saveError'));
    if (result.success) await loadUnavailable(form.managed_payments_enabled);
    setBusy(false);
  }
  const option = 'flex gap-3 items-start p-4 rounded-xl border border-sf-border has-checked:bg-sf-accent-soft has-checked:border-sf-accent cursor-pointer';
  return (
    <section aria-label={t('title')} className="rounded-xl border border-sf-border p-4 sm:p-6">
      <h2 className="text-xl font-semibold text-sf-heading">{t('title')}</h2>
      <p className="mt-1 mb-5 text-sm text-sf-muted">{t('intro')}</p>
      {unavailable.length > 0 && (
        <div role="alert" data-testid="managed-unavailable" className="mb-4 rounded-lg border-l-4 border-sf-warning bg-sf-warning-soft p-3 text-sm text-sf-body">
          <p>{t('unavailable')}</p>
          <ul className="mt-2 list-disc pl-5">
            {unavailable.map(product => (
              <li key={product.id} className="break-words">
                <Link className="underline" href={`/${locale}/dashboard/products?open=${product.id}`}>{product.name}</Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <form onSubmit={save} className="space-y-4 text-sm">
        <label className={option}>
          <input type="checkbox" className="mt-1 size-4 shrink-0" checked={form.managed_payments_enabled}
            onChange={e => change({ managed_payments_enabled: e.target.checked })} />
          <span><b className="text-sf-heading">{t('enable')}</b><br /><span className="text-sf-muted">{t('enableHelp')}{' '}
            <a className="underline" href="https://docs.stripe.com/payments/managed-payments/set-up" target="_blank" rel="noreferrer">{t('howTo')}</a></span></span>
        </label>
        <fieldset className="space-y-2">
          <legend className="mb-2 font-semibold text-sf-heading">{t('defaultMode')}</legend>
          {(['direct', 'managed'] as const).map(mode => (
            <label key={mode} className={option}>
              <input type="radio" name="default_sales_mode" className="mt-1 size-4 shrink-0" checked={form.default_sales_mode === mode}
                onChange={() => change({ default_sales_mode: mode })} />
              <span><b className="text-sf-heading">{t(mode)}</b><br /><span className="text-sf-muted">{t(`${mode}ShopHelp`)}</span></span>
            </label>
          ))}
        </fieldset>
        <p className="border-l-4 border-sf-accent bg-sf-accent-soft p-3 text-sf-body">{t('onlyNew')}</p>
        <button type="submit" disabled={busy} className="rounded-lg bg-sf-accent-bg px-5 py-2.5 font-semibold text-white disabled:opacity-50">{t('save')}</button>
        {message && <p role="status">{message}</p>}
      </form>
    </section>
  );
}
