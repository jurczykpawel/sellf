'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { saveShopLogo } from '@/lib/actions/shop-logo';
import { prepareShopLogo } from '@/lib/shop-logo/prepare';
import ShopMark from '@/components/ShopMark';

/** Logo upload and removal; both are saved at once, apart from the form around it. */
export default function ShopLogoField({ initialUrl, shopName }: { initialUrl: string | null; shopName: string }) {
  const t = useTranslations('settings.shop.logo');
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [logoUrl, setLogoUrl] = useState(initialUrl);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (png: string | null) => {
    const result = await saveShopLogo(png).catch(() => ({ success: false as const }));
    if (!result.success) return setError(t('saveError'));
    setLogoUrl(result.logoUrl ?? null);
    toast.success(t(png ? 'saved' : 'removed'));
    router.refresh();
  };

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    await work();
    setBusy(false);
  };

  const choose = (file: File) => run(async () => {
    const prepared = await prepareShopLogo(file);
    if (!prepared.ok) return setError(t(`errors.${prepared.reason}`));
    await save(prepared.png);
  });

  const button = 'min-h-11 px-4 py-2 border-2 border-sf-border-medium bg-sf-raised text-sf-heading font-medium disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-sf-accent';

  return (
    <div role="group" aria-labelledby="shop-logo-label">
      <span id="shop-logo-label" className="block text-sm font-medium text-sf-body mb-2">{t('label')}</span>
      <div className="flex flex-wrap items-center gap-4">
        <div className="w-24 h-24 flex-none grid place-items-center border-2 border-dashed border-sf-border-medium bg-sf-raised [&>*]:!w-[72px] [&>*]:!h-[72px] [&>*]:!text-3xl">
          <ShopMark logoUrl={logoUrl} name={shopName} />
        </div>
        <div className="flex-[1_1_220px] min-w-0">
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            data-testid="shop-logo-file"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void choose(file);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={busy} onClick={() => input.current?.click()}>
              {busy ? t('saving') : t(logoUrl ? 'change' : 'choose')}
            </button>
            {logoUrl && (
              <button type="button" className={button} disabled={busy} onClick={() => void run(() => save(null))}>{t('remove')}</button>
            )}
          </div>
          <p id="shop-logo-help" className="text-sm text-sf-muted mt-2">{t('help')}</p>
          {error && <p role="alert" className="text-sm text-sf-danger mt-2">{error}</p>}
        </div>
      </div>
    </div>
  );
}
