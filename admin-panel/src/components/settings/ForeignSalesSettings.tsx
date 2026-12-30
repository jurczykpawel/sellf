'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { decimalMinor, fromMinorUnits, minorFactor } from '@/lib/currency/minor-units';
import { getForeignSales, saveForeignSales } from '@/lib/fx/actions';
import { applyMargin, convertPrice } from '@/lib/fx/prices';
import { settingsSchema } from '@/lib/fx/settings';
import type { Preview } from '@/lib/fx/actions';

export default function ForeignSalesSettings() {
  const t = useTranslations('foreignSales');
  const [data, setData] = useState<Preview | null>();
  useEffect(() => {
    let active = true;
    getForeignSales()
      .then((result) => {
        if (active) setData(result.data ?? null);
      })
      .catch(() => {
        if (active) setData(null);
      });
    return () => {
      active = false;
    };
  }, []);
  if (!data) return <p role="status">{t(data === null ? 'loadError' : 'loading')}</p>;
  return <SettingsForm initial={data} />;
}

function SettingsForm({ initial }: { initial: Preview }) {
  const t = useTranslations('foreignSales');
  const locale = useLocale();
  const [saved, setSaved] = useState(initial);
  const [form, setForm] = useState(initial);
  const [margin, setMargin] = useState(String(initial.fx_margin_bps / 100));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [expanded, setExpanded] = useState(false);
  const bps = Number(decimalMinor(margin, 2) ?? NaN);
  const invalid = !Number.isInteger(bps) || bps > 1000;
  const base = form.default_currency;
  const sample = minorFactor(base) === 1 ? 100 : 9999;
  const money = (minor: number, currency: string) =>
    fromMinorUnits(minor, currency).toLocaleString(locale, { style: 'currency', currency });
  const regions = new Intl.DisplayNames(locale, { type: 'region' });
  const names = new Intl.DisplayNames(locale, { type: 'currency' });
  const visible = expanded ? form.currencies : form.currencies.filter((row, i) => i < 6 || row.enabled);
  const option =
    'flex gap-3 items-start p-4 rounded-xl border border-sf-border has-checked:bg-sf-accent-soft has-checked:border-sf-accent cursor-pointer';
  async function save(event: React.FormEvent) {
    event.preventDefault();
    const input = settingsSchema.safeParse({
      foreign_sales_mode: form.foreign_sales_mode,
      fx_margin_bps: bps,
      fx_rounding_enabled: form.fx_rounding_enabled,
      currencies: form.currencies
        .filter((row, i) => row.enabled !== saved.currencies[i].enabled)
        .map(({ currency, enabled }) => ({ currency, enabled })),
    });
    if (!input.success || busy) return;
    setBusy(true);
    try {
      const result = await saveForeignSales(input.data);
      if (result.success) setSaved({ ...form, fx_margin_bps: bps });
      setMessage(t(result.success ? 'saved' : result.errorCode === 'invalidMargin' ? 'invalidMargin' : 'saveError'));
    } catch {
      setMessage(t('saveError'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label={t('title')} className="rounded-xl border border-sf-border p-4 sm:p-6">
      <h2 className="text-xl font-semibold text-sf-heading">{t('title')}</h2>
      <p className="mt-1 mb-5 text-sm text-sf-muted">{t('intro')}</p>
      <form onSubmit={save} onChange={() => setMessage('')} noValidate>
        <fieldset disabled={busy} className="space-y-5 text-sm accent-sf-accent">
          <legend className="sr-only">{t('title')}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {(['off', 'convert'] as const).map((mode) => (
              <label key={mode} className={option}>
                <input
                  type="radio"
                  className="mt-1 size-4 shrink-0"
                  name="foreign_sales_mode"
                  value={mode}
                  checked={form.foreign_sales_mode === mode}
                  onChange={() => {
                    if (mode === 'off' && invalid) setMargin(String(saved.fx_margin_bps / 100));
                    setForm({ ...form, foreign_sales_mode: mode });
                  }}
                />
                <span>
                  <strong>{t(mode)}</strong>
                  <span className="block mt-1 text-sf-muted">{t(mode === 'off' ? 'offHelp' : 'convertHelp')}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="text-sf-muted">{t('managed')}</p>
          {form.foreign_sales_mode === 'convert' && (
            <>
              <h3 className="text-base font-semibold">{t('price')}</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="font-medium">
                    {t('margin')}
                    <input
                      className="block my-2 w-32 bg-sf-input border border-sf-border rounded-lg px-3 py-2"
                      type="number"
                      step="0.01"
                      min="0"
                      max="10"
                      required
                      value={margin}
                      aria-invalid={invalid}
                      aria-describedby="fx-help"
                      onChange={(event) => setMargin(event.target.value)}
                    />
                  </label>
                  <p id="fx-help" className={invalid ? 'text-sf-danger' : 'text-sf-muted'}>
                    {t(invalid ? 'invalidMargin' : 'hint')}
                  </p>
                </div>
                <label className={option}>
                  <input
                    className="mt-1 size-4 shrink-0"
                    type="checkbox"
                    checked={form.fx_rounding_enabled}
                    onChange={(e) => setForm({ ...form, fx_rounding_enabled: e.target.checked })}
                  />
                  <span>
                    <strong>{t('rounding')}</strong>
                    <span className="block mt-1 text-sf-muted">{t('roundHelp')}</span>
                  </span>
                </label>
              </div>
              <h3 className="text-base font-semibold">{t('currencies')}</h3>
              <div role="table" aria-label={t('currencies')} className="divide-y divide-sf-border border-y border-sf-border">
                <div role="row" className="sr-only md:not-sr-only md:grid grid-cols-[1fr_1.2fr_1.6fr_1fr] gap-3 py-3 text-sf-muted font-medium">
                  <span role="columnheader">{t('currency')}</span>
                  <span role="columnheader">{t('rate')}</span>
                  <span role="columnheader">{t('countries')}</span>
                  <span role="columnheader" className="text-right">{money(sample, base)} →</span>
                </div>
                {visible.map((row) => {
                  const code = row.currency;
                  const quote = form.rates[code];
                  const price =
                    quote && row.enabled && !invalid
                      ? convertPrice(
                          sample,
                          base,
                          code,
                          applyMargin(quote.fx_rate_mid, row.margin_bps ?? bps).fx_rate,
                          form.fx_rounding_enabled,
                          row.rounding_enabled,
                        )
                      : null;
                  const countries = form.countries
                    .filter((c) => c.currency === code)
                    .map((c) => regions.of(c.country))
                    .join(', ');
                  return (
                    <div
                      key={code}
                      role="row"
                      className="grid md:grid-cols-[1fr_1.2fr_1.6fr_1fr] gap-2 md:gap-3 py-3 items-center"
                    >
                      <div role="rowheader">
                        <label className="flex items-center gap-3 min-h-11 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={row.enabled}
                            className="size-5 shrink-0"
                            onChange={(e) =>
                              setForm({
                                ...form,
                                currencies: form.currencies.map((c) =>
                                  c.currency === code ? { ...c, enabled: e.target.checked } : c,
                                ),
                              })
                            }
                          />
                          <span>
                            <strong>{code}</strong>
                            <span className="block text-xs text-sf-muted">{names.of(code)}</span>
                          </span>
                        </label>
                      </div>
                      <div role="cell">
                        {quote ? (
                          <div>
                            1 {base} = {quote.fx_rate_mid.toLocaleString(locale, { maximumFractionDigits: 8 })}{' '}
                            {code}
                            <div className="text-xs text-sf-muted">
                              {quote.fx_source === 'fixed' ? t('fixedRate') : quote.fx_source.toUpperCase()} ·{' '}
                              {new Date(quote.fx_rate_at).toLocaleDateString(locale, { timeZone: 'UTC' })}
                            </div>
                          </div>
                        ) : (
                          <span className="text-sf-muted">{t('unavailable')}</span>
                        )}
                      </div>
                      <div role="cell" className="text-xs leading-5 text-sf-muted">
                        <span className="md:hidden" aria-hidden="true">{t('countries')} </span>
                        {countries || '—'}
                      </div>
                      <div role="cell" className="md:text-right font-semibold tabular-nums">
                        <span className="md:hidden">{money(sample, base)} → </span>
                        {price === null ? '—' : money(price, code)}
                      </div>
                    </div>
                  );
                })}
              </div>
              {(expanded || visible.length < form.currencies.length) && (
                <button
                  type="button"
                  aria-expanded={expanded}
                  className="underline underline-offset-4 font-medium py-2"
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? t('less') : t('more', { count: form.currencies.length })}
                </button>
              )}
              <p className="text-sf-muted">{t('other')}</p>
              <p className="rounded-lg bg-sf-accent-soft p-3">{t('exceptions')}</p>
            </>
          )}
          <div className="flex flex-wrap gap-3 items-center justify-end">
            <span role="status" className="mr-auto">
              {message}
            </span>
            <button
              type="button"
              className="border border-sf-border rounded-lg px-4 py-2.5"
              onClick={() => {
                setForm(saved);
                setMargin(String(saved.fx_margin_bps / 100));
                setMessage('');
              }}
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={invalid}
              className="rounded-lg bg-sf-accent-bg text-sf-inverse px-5 py-2.5 font-semibold disabled:opacity-50"
            >
              {t('save')}
            </button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}
