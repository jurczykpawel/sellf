'use client';

/** Deployment instructions shared by both update surfaces. @see useUpdateCheck.ts */
import { useLocale, useTranslations } from 'next-intl';
import { SELLF_DOCS_URL } from '@/lib/constants';
import UpdateFailureLines from '@/components/UpdateFailureLines';
import type { UpdateInfo } from '@/hooks/useUpdateCheck';

export default function UpgradeInstructions({ updateInfo }: { updateInfo: UpdateInfo }) {
  const locale = useLocale();
  const t = useTranslations('systemUpdate');
  if (updateInfo.updater && !updateInfo.updater.compatible) {
    return (
      <div data-testid="upgrade-instructions" className="mt-3 text-sm text-sf-body space-y-2">
        <p>{t(updateInfo.updater.reason === 'too_old' ? 'deployment.updaterTooOld' : 'deployment.updaterUnverified', {
          installed: updateInfo.updater.version, required: updateInfo.updater.min_updater_version ?? '?',
        })}</p>
        {updateInfo.updater.failure && <UpdateFailureLines failure={updateInfo.updater.failure} attempt={false} />}
        <p>{t('deployment.updaterRecovery', { server: '<server>' })}</p>
        <pre className="overflow-x-auto whitespace-pre-wrap"><code>./local/deploy.sh sellf --ssh={'<server>'} --update</code></pre>
      </div>
    );
  }
  return (
    <div data-testid="upgrade-instructions" className="mt-3 text-sm text-sf-body space-y-2">
      <ol className="list-decimal space-y-2 pl-5">
        <li>{t('deployment.migrations')}</li>
        <li>{t(`deployment.${updateInfo.upgrade?.runtime ?? 'manual'}`, { version: updateInfo.latest_version })}</li>
        <li>{t('deployment.verify')}</li>
        <li>{t('deployment.rollback')}</li>
      </ol>
      <a className="text-sf-accent underline" href={`${SELLF_DOCS_URL}/${locale === 'pl' ? 'pl/' : ''}ui-upgrades/`} target="_blank" rel="noopener noreferrer">
        {t('deployment.docs')}
      </a>
    </div>
  );
}
