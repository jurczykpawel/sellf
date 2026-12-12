'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { WebhookEndpoint } from '@/types/webhooks';
import { useTranslations } from 'next-intl';
import { useWebhooks } from '@/hooks/useWebhooks';
import { useStoredRecord } from '@/hooks/useStoredRecord';
import { isExpectedApiError } from '@/lib/api/client';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { BaseModal, ModalHeader, ModalBody, ModalFooter, Button } from './ui/Modal';

// Sub-components
import WebhookListTable from './webhooks/WebhookListTable';
import WebhookFormModal from './webhooks/WebhookFormModal';
import WebhookTestModal from './webhooks/WebhookTestModal';
import WebhookDeleteModal from './webhooks/WebhookDeleteModal';
import WebhookLogsDrawer from './WebhookLogsDrawer';
import WebhookFailuresPanel from './WebhookFailuresPanel';
import AbandonedEventsPanel from './webhooks/AbandonedEventsPanel';
import RecordLoadingOverlay from './ui/RecordLoadingOverlay';
import WebhookSecretOnce from './webhooks/WebhookSecretOnce';

export default function WebhooksPageContent({ scopingLocked = false, customizationLocked = false }: { scopingLocked?: boolean; customizationLocked?: boolean }) {
  const t = useTranslations('admin.webhooks');
  const tCommon = useTranslations('common');
  const {
    endpoints,
    loading,
    submitting,
    fetchEndpoints,
    createEndpoint,
    updateEndpoint,
    formError,
    clearFormError,
    createdSecret,
    clearCreatedSecret,
    deleteEndpoint,
    setEndpointActive,
    testEndpoint
  } = useWebhooks();

  // UI States
  const [showFormModal, setShowFormModal] = useState(false);
  const [showTestModal, setShowTestModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  
  const [activeEndpoint, setActiveEndpoint] = useState<WebhookEndpoint | null>(null);
  // True from the first submit click until the save finishes, including the waitlist check before it.
  const [checkingSubmit, setCheckingSubmit] = useState(false);
  const formBusy = submitting || checkingSubmit;
  const storedEndpoint = useStoredRecord<WebhookEndpoint>('webhooks');
  const [logsEndpoint, setLogsEndpoint] = useState<WebhookEndpoint | null>(null);
  const [refreshCounter, setRefreshCounter] = useState(0);
  const [isTesting, setIsTesting] = useState(false);
  const [deleteWaitlistWarning, setDeleteWaitlistWarning] = useState<{
    isLastWaitlistWebhook: boolean;
    productsCount: number;
  } | undefined>(undefined);
  const [editWaitlistWarning, setEditWaitlistWarning] = useState<{
    show: boolean;
    productsCount: number;
    pendingData: any;
  } | null>(null);

  useEffect(() => {
    fetchEndpoints();
  }, [fetchEndpoints]);

  // Create/update/delete reload the list inside useWebhooks; after them only the failures panel needs a refresh.
  const triggerGlobalRefresh = () => {
    setRefreshCounter(prev => prev + 1);
    fetchEndpoints();
  };

  // Handlers
  const handleOpenCreate = () => {
    storedEndpoint.cancel();
    setActiveEndpoint(null);
    clearFormError();
    setShowFormModal(true);
  };

  // The form always starts from the stored endpoint: list rows and PATCH responses lack fields it writes back.
  const handleOpenEdit = async (endpoint: WebhookEndpoint) => {
    try {
      const stored = await storedEndpoint.load(endpoint.id);
      if (!stored) return;
      setActiveEndpoint(stored);
      clearFormError();
      setShowFormModal(true);
    } catch (err) {
      if (!isExpectedApiError(err)) toast.error(t('loadError'));
    }
  };

  const handleOpenTest = (endpoint: WebhookEndpoint) => {
    setActiveEndpoint(endpoint);
    setShowTestModal(true);
  };

  const handleOpenDelete = useCallback(async (endpoint: WebhookEndpoint) => {
    setActiveEndpoint(endpoint);

    // Check if this webhook has waitlist.signup event
    const hasWaitlistEvent = endpoint.events.includes('waitlist.signup');

    if (hasWaitlistEvent) {
      // Check if it's the last webhook with this event and if there are products using waitlist
      const otherWaitlistWebhooks = endpoints.filter(
        e => e.id !== endpoint.id && e.events.includes('waitlist.signup') && e.is_active
      );

      if (otherWaitlistWebhooks.length === 0) {
        // This is the last active waitlist webhook - check for products
        try {
          const supabase = await createClient();
          const { data } = await supabase.rpc('check_waitlist_config');
          if (data && data.products_count > 0) {
            setDeleteWaitlistWarning({
              isLastWaitlistWebhook: true,
              productsCount: data.products_count
            });
          } else {
            setDeleteWaitlistWarning(undefined);
          }
        } catch (err) {
          console.error('Failed to check waitlist config:', err);
          setDeleteWaitlistWarning(undefined);
        }
      } else {
        setDeleteWaitlistWarning(undefined);
      }
    } else {
      setDeleteWaitlistWarning(undefined);
    }

    setShowDeleteModal(true);
  }, [endpoints]);

  const onFormSubmit = async (data: any) => {
    if (formBusy) return;
    setCheckingSubmit(true);
    try {
      // Check if editing and removing waitlist.signup event
      if (activeEndpoint && activeEndpoint.events.includes('waitlist.signup')) {
        const newHasWaitlist = data.events?.includes('waitlist.signup');

        if (!newHasWaitlist) {
          // User is removing waitlist.signup - check if it's the last one
          const otherWaitlistWebhooks = endpoints.filter(
            e => e.id !== activeEndpoint.id && e.events.includes('waitlist.signup') && e.is_active
          );

          if (otherWaitlistWebhooks.length === 0) {
            // This is the last webhook with waitlist.signup - check for products
            try {
              const supabase = await createClient();
              const { data: config } = await supabase.rpc('check_waitlist_config');
              if (config && config.products_count > 0) {
                // Show warning and save pending data
                setEditWaitlistWarning({
                  show: true,
                  productsCount: config.products_count,
                  pendingData: data
                });
                return; // Don't submit yet
              }
            } catch (err) {
              console.error('Failed to check waitlist config:', err);
            }
          }
        }
      }

      // Proceed with normal submit
      const success = activeEndpoint
        ? await updateEndpoint(activeEndpoint.id, data)
        : await createEndpoint(data);

      if (success) {
        setShowFormModal(false);
        setRefreshCounter(prev => prev + 1);
      }
    } finally {
      setCheckingSubmit(false);
    }
  };

  const onEditWarningConfirm = async () => {
    if (submitting || !editWaitlistWarning?.pendingData || !activeEndpoint) return;

    const success = await updateEndpoint(activeEndpoint.id, editWaitlistWarning.pendingData);
    if (success) {
      setEditWaitlistWarning(null);
      setShowFormModal(false);
      setRefreshCounter(prev => prev + 1);
    }
  };

  const onEditWarningCancel = () => {
    if (submitting) return;
    setEditWaitlistWarning(null);
  };

  const onDeleteConfirm = async () => {
    if (!activeEndpoint) return;
    const success = await deleteEndpoint(activeEndpoint.id);
    if (success) {
      setShowDeleteModal(false);
      setRefreshCounter(prev => prev + 1);
    }
  };

  const onTestExecute = async (eventType: string) => {
    if (!activeEndpoint) return;
    setIsTesting(true);
    const success = await testEndpoint(activeEndpoint.id, eventType);
    setIsTesting(false);
    if (success) {
      setShowTestModal(false);
      setRefreshCounter(prev => prev + 1);
    }
  };

  const handleToggleStatus = async (endpointId: string, currentStatus: boolean) => {
    if (await setEndpointActive(endpointId, !currentStatus)) triggerGlobalRefresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-[40px] font-[800] text-sf-heading tracking-[-0.03em] leading-[1.1]">{t('title')}</h1>
          <p className="text-sm text-sf-muted mt-1">{t('pageDescription')}</p>
        </div>
        <button
          onClick={handleOpenCreate}
          className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-medium transition-colors"
        >
          {t('addEndpoint')}
        </button>
      </div>

      <AbandonedEventsPanel />
      <WebhookFailuresPanel refreshTrigger={refreshCounter} onRefresh={triggerGlobalRefresh} />

      {loading && endpoints.length === 0 ? (
        <div className="flex justify-center items-center py-20">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
        </div>
      ) : endpoints.length === 0 ? (
        <div className="bg-sf-base p-12 text-center border border-dashed border-sf-border">
          <div className="mx-auto w-12 h-12 bg-sf-raised flex items-center justify-center mb-4">
            <svg className="w-6 h-6 text-sf-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
          </div>
          <p className="text-sf-muted">{t('noEndpoints')}</p>
          <button onClick={handleOpenCreate} className="mt-4 text-blue-600 hover:text-blue-500 font-medium">
            {t('addEndpoint')}
          </button>
        </div>
      ) : (
        <WebhookListTable
          endpoints={endpoints}
          onEdit={handleOpenEdit}
          onDelete={handleOpenDelete}
          onTest={handleOpenTest}
          onLogs={setLogsEndpoint}
          onToggleStatus={handleToggleStatus}
        />
      )}

      {/* Modals */}
      <WebhookFormModal
        isOpen={showFormModal}
        onClose={() => { if (!formBusy) setShowFormModal(false); }}
        onSubmit={onFormSubmit}
        editingEndpoint={activeEndpoint}
        isSubmitting={formBusy}
        onSecretRotated={fetchEndpoints}
        scopingLocked={scopingLocked}
        customizationLocked={customizationLocked}
        returnFocusTo={activeEndpoint ? storedEndpoint.opener : undefined}
        submitError={formError}
      />

      {createdSecret && (
        <BaseModal isOpen onClose={clearCreatedSecret} size="md" labelledBy="webhook-created-secret-title" closeOnBackdropClick={false}>
          <ModalHeader title={<span id="webhook-created-secret-title">{t('createdSecretTitle')}</span>} />
          <ModalBody>
            <p className="mb-3 text-sm text-sf-body">{t('createdSecretIntro')}</p>
            <WebhookSecretOnce secret={createdSecret} />
          </ModalBody>
          <ModalFooter>
            <Button onClick={clearCreatedSecret}>{t('createdSecretDone')}</Button>
          </ModalFooter>
        </BaseModal>
      )}

      <WebhookTestModal
        isOpen={showTestModal}
        onClose={() => setShowTestModal(false)}
        onTest={onTestExecute}
        endpoint={activeEndpoint}
        isSending={isTesting}
      />

      <WebhookDeleteModal
        isOpen={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
        onConfirm={onDeleteConfirm}
        endpoint={activeEndpoint}
        waitlistWarning={deleteWaitlistWarning}
      />

      {/* Edit Waitlist Warning Modal */}
      {editWaitlistWarning?.show && (
        <BaseModal isOpen={true} onClose={onEditWarningCancel} size="md">
          <ModalHeader title={t('waitlistWarning.editTitle')} />
          <ModalBody>
            <div data-testid="waitlist-webhook-warning" className="p-4 bg-sf-warning-soft border border-sf-warning/20">
              <div className="flex items-start gap-3">
                <span className="text-xl">⚠️</span>
                <div>
                  <p className="font-medium text-sf-warning">
                    {t('waitlistWarning.title')}
                  </p>
                  <p className="text-sm text-sf-warning mt-1">
                    {t('waitlistWarning.editDescription', { count: editWaitlistWarning.productsCount })}
                  </p>
                </div>
              </div>
            </div>
          </ModalBody>
          <ModalFooter>
            <Button onClick={onEditWarningCancel} variant="secondary" disabled={submitting}>
              {tCommon('cancel')}
            </Button>
            <Button onClick={onEditWarningConfirm} variant="danger" loading={submitting}>
              {t('waitlistWarning.confirmEdit')}
            </Button>
          </ModalFooter>
        </BaseModal>
      )}

      {storedEndpoint.loadingId && <RecordLoadingOverlay onCancel={storedEndpoint.cancel} />}

      {logsEndpoint && (
        <WebhookLogsDrawer
          isOpen={!!logsEndpoint}
          onClose={() => setLogsEndpoint(null)}
          endpoint={logsEndpoint}
          onRefresh={triggerGlobalRefresh}
        />
      )}
    </div>
  );
}