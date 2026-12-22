'use client';

import React, { useId, useState } from 'react';
import { WebhookLog } from '@/types/webhooks';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { formatAdminDate } from '@/lib/timezone';

interface WebhookLogsTableProps {
  logs: WebhookLog[];
  onRetry: (logId: string) => void;
  retryingId: string | null;
  showEndpointColumn?: boolean;
  onRefresh?: () => void;
  onReplay?: (logId: string) => void;
  onForceRetry?: (logId: string) => void;
  onCancel?: (logId: string) => void;
  replayingId?: string | null;
  actingId?: string | null;
  // When provided, render a checkbox column for actionable rows (DLQ page).
  selectedIds?: Set<string>;
  onToggleSelected?: (logId: string) => void;
}

export default function WebhookLogsTable({
  logs,
  onRetry,
  retryingId,
  showEndpointColumn = false,
  onRefresh,
  onReplay,
  onForceRetry,
  onCancel,
  replayingId = null,
  actingId = null,
  selectedIds,
  onToggleSelected,
}: WebhookLogsTableProps) {
  const id = useId();
  const selectionEnabled = !!selectedIds && !!onToggleSelected;
  const isSelectable = (log: WebhookLog) =>
    !log.endpoint_url_changed && (log.status === 'permanently_failed' || log.status === 'pending_retry');
  const t = useTranslations('admin.webhooks.logs');
  const locale = useLocale();
  const tCommon = useTranslations('common');
  const [expandedLog, setExpandedLog] = useState<string | null>(null);
  const [archivingId, setArchivingId] = useState<string | null>(null);

  const getStatusBadge = (log: WebhookLog) => {
    if (log.status === 'success') {
      return (
        <span className="px-2 py-1 bg-sf-success-soft text-sf-success rounded text-xs font-medium border border-sf-success/20">
          HTTP {log.http_status}
        </span>
      );
    }
    if (log.status === 'retried') {
      return (
        <span className="px-2 py-1 bg-sf-warning-soft text-sf-warning rounded text-xs font-medium border border-sf-warning/20">
          {t('retried')}
        </span>
      );
    }
    if (log.status === 'archived') {
        return (
          <span className="px-2 py-1 bg-sf-raised text-sf-body rounded text-xs font-medium border-2 border-sf-border-medium">
            {t('archived')}
          </span>
        );
    }
    if (log.status === 'pending_retry') {
      return (
        <span className="px-2 py-1 bg-sf-warning-soft text-sf-warning rounded text-xs font-medium border border-sf-warning/20">
          {t('filterPendingRetry')}
        </span>
      );
    }
    if (log.status === 'permanently_failed' && log.endpoint_url_changed) {
      return (
        <span className="px-2 py-1 bg-sf-raised text-sf-body rounded text-xs font-medium border-2 border-sf-border-medium" title={t('destinationChanged')}>
          {t('destinationChangedBadge')}
        </span>
      );
    }
    if (log.status === 'permanently_failed') {
      return (
        <span className="px-2 py-1 bg-sf-danger-soft text-sf-danger rounded text-xs font-medium border border-sf-danger/20">
          DLQ
        </span>
      );
    }

    // Legacy 'failed'
    if (log.http_status === 0) {
      return <span className="px-2 py-1 bg-sf-danger-soft text-sf-danger rounded text-xs font-medium border border-sf-danger/20">{t('networkError')}</span>;
    }
    return <span className="px-2 py-1 bg-sf-danger-soft text-sf-danger rounded text-xs font-medium border border-sf-danger/20">HTTP {log.http_status}</span>;
  };

  const handleRetryClick = (e: React.MouseEvent, logId: string) => {
    e.stopPropagation();
    onRetry(logId);
  };

  const handleArchive = async (e: React.MouseEvent, logId: string) => {
    e.stopPropagation();
    setArchivingId(logId);
    try {
      const res = await fetch(`/api/v1/webhooks/logs/${logId}/archive`, {
        method: 'POST'
      });
      if (res.ok) {
        toast.success(t('logArchived'));
        onRefresh?.();
      }
    } catch {
      toast.error(t('archiveError'));
    } finally {
      setArchivingId(null);
    }
  };

  return (
    <div className="border-2 border-sf-border-medium overflow-x-auto bg-sf-base">
      <table className="min-w-full divide-y divide-sf-border-subtle">
        <thead className="bg-sf-raised">
          <tr>
            {selectionEnabled && (
              <th className="px-3 py-3 w-10 text-left">
                <input
                  type="checkbox"
                  aria-label={t('selectAllVisible')}
                  className="rounded border-sf-border-medium accent-sf-accent"
                  checked={
                    logs.filter(isSelectable).length > 0 &&
                    logs.filter(isSelectable).every((l) => selectedIds!.has(l.id))
                  }
                  ref={(el) => {
                    if (!el) return;
                    const selectable = logs.filter(isSelectable);
                    const here = selectable.filter((l) => selectedIds!.has(l.id)).length;
                    el.indeterminate = here > 0 && here < selectable.length;
                  }}
                  onChange={(e) => {
                    const selectable = logs.filter(isSelectable);
                    if (e.target.checked) {
                      selectable.forEach((l) => {
                        if (!selectedIds!.has(l.id)) onToggleSelected!(l.id);
                      });
                    } else {
                      selectable.forEach((l) => {
                        if (selectedIds!.has(l.id)) onToggleSelected!(l.id);
                      });
                    }
                  }}
                />
              </th>
            )}
            <th className="px-4 py-3 text-left text-xs font-medium text-sf-muted uppercase tracking-wider">{t('date')}</th>
            {showEndpointColumn && (
              <th className="px-4 py-3 text-left text-xs font-medium text-sf-muted uppercase tracking-wider">{t('endpoint')}</th>
            )}
            <th className="px-4 py-3 text-left text-xs font-medium text-sf-muted uppercase tracking-wider">{t('event')}</th>
            <th className="px-4 py-3 text-left text-xs font-medium text-sf-muted uppercase tracking-wider">{t('status')}</th>
            <th className="px-4 py-3 text-right text-xs font-medium text-sf-muted uppercase tracking-wider">{t('duration')}</th>
            <th className="px-4 py-3 text-right text-xs font-medium text-sf-muted uppercase tracking-wider">{tCommon('actions')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-sf-border-subtle">
          {logs.map((log) => (
            <React.Fragment key={log.id}>
              <tr
                onClick={() => setExpandedLog(expandedLog === log.id ? null : log.id)}
                className={`cursor-pointer transition-colors ${
                  expandedLog === log.id
                    ? 'bg-sf-accent-soft'
                    : 'hover:bg-sf-hover'
                }`}
              >
                {selectionEnabled && (
                  <td className="px-3 py-3 w-10" onClick={(e) => e.stopPropagation()}>
                    {isSelectable(log) && (
                      <input
                        type="checkbox"
                        aria-label={t('selectRow', { id: log.id.slice(0, 8) })}
                        className="rounded border-sf-border-medium accent-sf-accent"
                        checked={selectedIds!.has(log.id)}
                        onChange={() => onToggleSelected!(log.id)}
                      />
                    )}
                  </td>
                )}
                <td className="px-4 py-3 text-sm text-sf-heading whitespace-nowrap">
                  {formatAdminDate(log.created_at, locale)}
                </td>
                
                {showEndpointColumn && (
                  <td className="px-4 py-3">
                    <div className="text-sm font-medium text-sf-heading max-w-[200px] truncate">
                      {log.endpoint?.description || 'Webhook'}
                    </div>
                    <div className="text-xs text-sf-muted font-mono truncate max-w-[200px]">
                      {log.endpoint?.url}
                    </div>
                  </td>
                )}

                <td className="px-4 py-3 text-sm text-sf-heading font-mono text-[10px]">
                  <button type="button" aria-expanded={expandedLog === log.id} aria-controls={`${id}-${log.id}`}
                    onClick={(e) => { e.stopPropagation(); setExpandedLog(expandedLog === log.id ? null : log.id); }}
                    className="min-h-11 underline decoration-dotted focus-visible:outline-2 focus-visible:outline-sf-accent">
                    {log.event_type}
                  </button>
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {getStatusBadge(log)}
                </td>
                <td className="px-4 py-3 text-sm text-sf-muted text-right whitespace-nowrap">
                  {log.duration_ms != null ? `${log.duration_ms}ms` : '---'}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                  {log.status === 'permanently_failed' && !log.endpoint_url_changed && onReplay && (
                    <button
                      onClick={(e) => { e.stopPropagation(); onReplay(log.id); }}
                      disabled={replayingId === log.id}
                      className="inline-flex items-center px-2.5 py-1.5 border text-xs font-medium rounded border-sf-border text-sf-accent bg-sf-accent-soft hover:bg-sf-hover disabled:opacity-50"
                    >
                      {replayingId === log.id ? '...' : t('replay')}
                    </button>
                  )}
                  {log.status === 'pending_retry' && !log.endpoint_url_changed && onForceRetry && (
                    <button
                      onClick={(e) => { e.stopPropagation(); onForceRetry(log.id); }}
                      disabled={actingId === log.id}
                      className="inline-flex items-center px-2.5 py-1.5 border text-xs font-medium rounded border-sf-border text-sf-accent bg-sf-raised hover:bg-sf-hover disabled:opacity-50"
                    >
                      {actingId === log.id ? '...' : t('forceRetry')}
                    </button>
                  )}
                  {log.status === 'pending_retry' && onCancel && (
                    <button
                      onClick={(e) => { e.stopPropagation(); onCancel(log.id); }}
                      disabled={actingId === log.id}
                      className="inline-flex items-center px-2.5 py-1.5 border text-xs font-medium rounded border-sf-border text-sf-muted bg-sf-raised hover:text-sf-danger disabled:opacity-50"
                    >
                      {actingId === log.id ? '...' : t('cancel')}
                    </button>
                  )}
                  {log.status === 'failed' && (
                    <button
                      onClick={(e) => handleRetryClick(e, log.id)}
                      disabled={retryingId === log.id}
                      className="inline-flex items-center px-2.5 py-1.5 border text-xs font-medium rounded disabled:opacity-50 transition-all border-sf-border text-sf-accent bg-sf-accent-soft hover:bg-sf-hover"
                    >
                      {retryingId === log.id ? '...' : t('retry')}
                    </button>
                  )}
                  {log.status === 'failed' && (
                    <button
                      onClick={(e) => handleArchive(e, log.id)}
                      disabled={archivingId === log.id}
                      title={t('archiveDismiss')}
                      className="inline-flex items-center p-1.5 border-2 border-sf-border-medium text-sf-muted hover:text-sf-danger transition-colors"
                    >
                      {archivingId === log.id ? (
                        <svg className="animate-spin h-4 w-4" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                        </svg>
                      ) : (
                        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 6l12 12" />
                        </svg>
                      )}
                    </button>
                  )}
                </td>
              </tr>
              {expandedLog === log.id && (
                <tr id={`${id}-${log.id}`} className="bg-sf-raised">
                  <td colSpan={showEndpointColumn ? 6 : 5} className="px-4 py-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <h4 className="text-xs font-bold text-sf-muted uppercase mb-2">{t('payload')}</h4>
                        <pre className="text-[10px] bg-sf-base p-3 rounded border-2 border-sf-border-medium overflow-x-auto h-48 font-mono text-sf-body">
                          {JSON.stringify(log.payload, null, 2)}
                        </pre>
                      </div>
                      <div>
                        <h4 className="text-xs font-bold text-sf-muted uppercase mb-2">{t('response')}</h4>
                        <div className="text-[10px] bg-sf-base p-3 rounded border-2 border-sf-border-medium h-48 overflow-y-auto">
                          {log.error_message && (
                            <div className="text-sf-danger font-medium mb-2 border-b border-sf-danger/20 pb-2">
                              {t('errorPrefix', { message: log.error_message })}
                            </div>
                          )}
                          <pre className="whitespace-pre-wrap font-mono text-sf-body">
                            {log.response_body || t('emptyResponse')}
                          </pre>
                        </div>
                      </div>
                      <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px]">
                        {typeof log.attempt_count === 'number' && (
                          <div>
                            <span className="text-sf-muted">{t('attemptCount')}: </span>
                            <span className="text-sf-heading font-mono">
                              {t('attemptOf', { count: log.attempt_count, max: log.max_attempts })}
                            </span>
                          </div>
                        )}
                        {log.next_retry_at && (
                          <div>
                            <span className="text-sf-muted">{t('nextRetryAt')}: </span>
                            <span className="text-sf-heading font-mono">{formatAdminDate(log.next_retry_at, locale)}</span>
                          </div>
                        )}
                        {log.failed_permanently_at && (
                          <div>
                            <span className="text-sf-muted">{t('failedPermanentlyAt')}: </span>
                            <span className="text-sf-heading font-mono">{formatAdminDate(log.failed_permanently_at, locale)}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </td>
                </tr>
              )}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
