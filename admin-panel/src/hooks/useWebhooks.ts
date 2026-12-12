/**
 * Webhooks Hook for v1 API
 *
 * Provides a consistent interface for webhook endpoint operations.
 */

import { useState, useCallback } from 'react';
import { useLatestRequest } from '@/hooks/useLatestRequest';
import { WebhookEndpoint } from '@/types/webhooks';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { WEBHOOK_URL_REASONS, type WebhookUrlReason } from '@/lib/webhooks/customization-form';
import { api, ApiError, isExpectedApiError } from '@/lib/api/client';

/** A refused save, shown in the form (at the URL field when the URL is the reason), not as a toast. */
export interface WebhookFormError {
  field?: 'url';
  message: string;
}

export function useWebhooks() {
  const t = useTranslations('admin.webhooks');
  const tCommon = useTranslations('common');

  const errorMessage = (err: ApiError): string => {
    const reason = err.details?.url_reason?.[0];
    if (reason && (WEBHOOK_URL_REASONS as readonly string[]).includes(reason)) return t(`urlErrors.${reason as WebhookUrlReason}`);
    return err.details?.payload_field_selection?.length ? t('customization.fieldsInvalid') : err.message;
  };
  const saveError = (err: unknown): WebhookFormError => err instanceof ApiError
    ? { ...(err.details?.url_reason?.length ? { field: 'url' as const } : {}), message: errorMessage(err) }
    : { message: tCommon('error') };
  const [formError, setFormError] = useState<WebhookFormError | null>(null);
  // Full signing secret from the create response: shown once, never returned by reads.
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);

  const [endpoints, setEndpoints] = useState<WebhookEndpoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const beginFetch = useLatestRequest();
  const fetchEndpoints = useCallback(async () => {
    const isCurrent = beginFetch();
    try {
      setLoading(true);
      const { data, truncated } = await api.listAll<WebhookEndpoint>('webhooks');
      if (!isCurrent()) return;
      if (truncated) {
        console.warn('[useWebhooks] Endpoint list truncated at the safety ceiling; not every endpoint was loaded.');
      }
      setEndpoints(data);
    } catch (err) {
      if (!isCurrent() || isExpectedApiError(err)) return;
      console.error(err);
      toast.error(tCommon('error'));
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [tCommon, beginFetch]);

  const createEndpoint = async (data: Partial<WebhookEndpoint>) => {
    setSubmitting(true);
    setFormError(null);
    try {
      const created = await api.create<WebhookEndpoint>('webhooks', data as Record<string, unknown>);
      setCreatedSecret(created.secret || null);
      toast.success(t('createSuccess'));
      fetchEndpoints();
      return true;
    } catch (err) {
      if (isExpectedApiError(err)) return false;
      setFormError(saveError(err));
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  const updateEndpoint = async (id: string, data: Partial<WebhookEndpoint>) => {
    setSubmitting(true);
    setFormError(null);
    try {
      await api.update<WebhookEndpoint>('webhooks', id, data as Record<string, unknown>);
      toast.success(t('updateSuccess'));
      fetchEndpoints();
      return true;
    } catch (err) {
      if (isExpectedApiError(err)) return false;
      setFormError(saveError(err));
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  const deleteEndpoint = async (id: string) => {
    try {
      await api.delete('webhooks', id);
      setEndpoints(prev => prev.filter(endpoint => endpoint.id !== id));
      toast.success(tCommon('success'));
      fetchEndpoints();
      return true;
    } catch (err) {
      if (isExpectedApiError(err)) return false;
      if (err instanceof ApiError) {
        toast.error(err.message);
      } else {
        toast.error(tCommon('error'));
      }
      return false;
    }
  };

  /** Activate/deactivate; an expired session is handled by the API client's shared notice. */
  const setEndpointActive = async (id: string, isActive: boolean): Promise<boolean> => {
    try {
      await api.update('webhooks', id, { is_active: isActive });
      toast.success(t(isActive ? 'statusActivated' : 'statusDeactivated'));
      return true;
    } catch (err) {
      if (!isExpectedApiError(err)) toast.error(t('statusToggleError'));
      return false;
    }
  };

  const testEndpoint = async (id: string, eventType: string) => {
    try {
      // Use v1 test endpoint
      const response = await api.postCustom<{ success: boolean; http_status: number; error?: string }>(
        `webhooks/${id}/test`,
        { event_type: eventType }
      );

      if (response.success) {
        toast.success(t('testSuccess') + ` (HTTP ${response.http_status})`);
        return true;
      } else {
        toast.error(t('testFailed') + `: ${response.error}`);
        return false;
      }
    } catch (err) {
      if (isExpectedApiError(err)) return false;
      if (err instanceof ApiError) {
        toast.error(t('testFailed') + `: ${err.message}`);
      } else {
        toast.error(tCommon('error'));
      }
      return false;
    }
  };

  return {
    endpoints,
    loading,
    submitting,
    fetchEndpoints,
    createEndpoint,
    updateEndpoint,
    formError,
    clearFormError: () => setFormError(null),
    createdSecret,
    clearCreatedSecret: () => setCreatedSecret(null),
    deleteEndpoint,
    setEndpointActive,
    testEndpoint
  };
}
