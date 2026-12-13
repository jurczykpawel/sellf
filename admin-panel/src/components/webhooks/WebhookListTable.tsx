'use client';

import React from 'react';
import { WebhookEndpoint } from '@/types/webhooks';
import { useTranslations } from 'next-intl';

interface WebhookListTableProps {
  endpoints: WebhookEndpoint[];
  onEdit: (endpoint: WebhookEndpoint) => void;
  onDelete: (endpoint: WebhookEndpoint) => void;
  onTest: (endpoint: WebhookEndpoint) => void;
  onLogs: (endpoint: WebhookEndpoint) => void;
  onToggleStatus: (endpointId: string, currentStatus: boolean) => void;
}

const WebhookRow = ({
  endpoint,
  onEdit,
  onDelete,
  onTest,
  onLogs,
  onToggleStatus,
  getEventLabel
}: {
  endpoint: WebhookEndpoint;
  onEdit: (e: WebhookEndpoint) => void;
  onDelete: (e: WebhookEndpoint) => void;
  onTest: (e: WebhookEndpoint) => void;
  onLogs: (e: WebhookEndpoint) => void;
  onToggleStatus: (endpointId: string, currentStatus: boolean) => void;
  getEventLabel: (key: string) => string;
}) => {
  const t = useTranslations('admin.webhooks');
  const tCommon = useTranslations('common');
  // Buttons are named after the webhook: its description, else the host of its address.
  const name = endpoint.description || hostOf(endpoint.url);

  return (
    <tr className={`hover:bg-sf-hover transition-colors`}>
      <td className="px-3 py-4 2xl:px-6">
        <div className="text-sm font-medium text-sf-heading truncate max-w-full" title={name}>
          {endpoint.description || endpoint.url}
        </div>
        <div className="text-xs text-sf-muted mt-0.5 truncate max-w-full font-mono">
          {endpoint.url}
        </div>
      </td>
      <td className="px-3 py-4 2xl:px-6">
        <div className="flex flex-wrap gap-1">
          {endpoint.events.map((ev) => (
            <span
              key={ev}
              className="inline-flex items-center px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-sf-accent-soft text-sf-accent border-2 border-sf-border-medium max-w-full whitespace-normal break-words"
            >
              {getEventLabel(ev)}
            </span>
          ))}
        </div>
        <div className="mt-1.5">
          <span className="inline-flex items-center px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-sf-raised text-sf-muted border-2 border-sf-border-medium max-w-full whitespace-normal break-words">
            {endpoint.product_filter_mode === 'selected'
              ? t('scopeSelected', { count: endpoint.product_ids?.length ?? 0 })
              : t('scopeAll')}
          </span>
        </div>
      </td>
      <td className="px-3 py-4 2xl:px-6">
        <code className="text-xs bg-sf-raised px-2 py-1 border-2 border-sf-border-medium font-mono text-sf-body">
          {endpoint.secret || '—'}
        </code>
      </td>
      <td className="px-3 py-4 2xl:px-6 max-w-full whitespace-normal break-words text-center">
        <button
          onClick={() => onToggleStatus(endpoint.id, endpoint.is_active)}
          className={`px-2 inline-flex text-xs leading-5 font-semibold cursor-pointer transition-colors hover:opacity-80 ${
            endpoint.is_active ? 'bg-sf-success-soft text-sf-success' : 'bg-sf-raised text-sf-muted'
          }`}
        >
          {endpoint.is_active ? t('active') : tCommon('inactive')}
        </button>
      </td>
      <td className="px-3 py-4 2xl:px-6 max-w-full whitespace-normal break-words text-right text-sm font-medium">
        <div className="flex flex-wrap justify-end gap-x-3 gap-y-2">
        <button
          onClick={() => onLogs(endpoint)}
          aria-label={t('logsLabel', { name })}
          className="text-sf-body hover:text-sf-heading transition-colors"
        >
          {t('logsButtonLabel')}
        </button>
        <button
          onClick={() => onTest(endpoint)}
          aria-label={t('testLabel', { name })}
          className="text-sf-accent hover:text-sf-heading transition-colors"
        >
          {t('test')}
        </button>
        <button
          onClick={() => onEdit(endpoint)}
          aria-label={t('editLabel', { name })}
          className="text-sf-accent hover:text-sf-heading transition-colors"
        >
          {t('edit')}
        </button>
        <button
          onClick={() => onDelete(endpoint)}
          aria-label={t('deleteLabel', { name })}
          className="text-sf-danger hover:text-sf-heading transition-colors"
        >
          {t('delete')}
        </button>
        </div>
      </td>
    </tr>
  );
};

export default function WebhookListTable({
  endpoints,
  onEdit,
  onDelete,
  onTest,
  onLogs,
  onToggleStatus
}: WebhookListTableProps) {
  const t = useTranslations('admin.webhooks');
  const tCommon = useTranslations('common');

  const getEventLabel = (eventValue: string) => {
    const key = eventValue.replace('.', '_');
    try {
      return t(`events_list.${key}`);
    } catch {
      return eventValue;
    }
  };

  return (
    <div className="bg-sf-base border-2 border-sf-border-medium overflow-x-auto">
      <table className="w-full min-w-[680px] table-fixed divide-y divide-sf-border-subtle">
        <colgroup><col className="w-[26%]" /><col className="w-[23%]" /><col className="w-[19%]" /><col className="w-[10%]" /><col className="w-[22%]" /></colgroup>
        <thead className="bg-sf-raised">
          <tr>
            <th className="px-3 py-3 2xl:px-6 text-left text-xs font-medium text-sf-muted uppercase tracking-wider">
              {t('description')} / {t('url')}
            </th>
            <th className="px-3 py-3 2xl:px-6 text-left text-xs font-medium text-sf-muted uppercase tracking-wider">
              {t('events')}
            </th>
            <th className="px-3 py-3 2xl:px-6 text-left text-xs font-medium text-sf-muted uppercase tracking-wider">
              {t('secret')}
            </th>
            <th className="px-3 py-3 2xl:px-6 text-center text-xs font-medium text-sf-muted uppercase tracking-wider">
              {t('active')}
            </th>
            <th className="px-3 py-3 2xl:px-6 text-right text-xs font-medium text-sf-muted uppercase tracking-wider">
              {tCommon('actions')}
            </th>
          </tr>
        </thead>
        <tbody className="bg-sf-base divide-y divide-sf-border-subtle">
          {endpoints.map((endpoint) => (
            <WebhookRow
              key={endpoint.id}
              endpoint={endpoint}
              onEdit={onEdit}
              onDelete={onDelete}
              onTest={onTest}
              onLogs={onLogs}
              onToggleStatus={onToggleStatus}
              getEventLabel={getEventLabel}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function hostOf(url: string): string {
  try { return new URL(url).host || url; } catch { return url; }
}
