'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { useTranslations, useLocale } from 'next-intl';
import { formatPrice } from '@/lib/constants';
import { formatAdminDate } from '@/lib/timezone';
import { toast } from 'sonner';
import BaseModal from '@/components/ui/BaseModal';
import type { RefundRequest } from '@/types';
import { getAdminRefundActions } from '@/lib/refunds/flow';
import { parseRefundAmountInput } from '@/lib/refunds/refund-amount';
import { isRecordedRefund } from '@/lib/refunds/payment-status';

import { fromMinorUnits } from '@/lib/currency/minor-units';
const formatPriceLocalized = (locale: string, price: number | null, currency: string | null = 'USD', naLabel = 'N/A', invalidLabel = 'Invalid Price') => {
  if (price === null) return naLabel;
  const numericPrice = typeof price === 'string' ? parseFloat(price) : price;
  if (isNaN(numericPrice)) return invalidLabel;

  return formatPrice(fromMinorUnits(numericPrice, currency || 'USD'), currency || 'USD', locale);
};

export default function RefundRequestsPageContent() {
  const t = useTranslations('refundRequests');
  const locale = useLocale();
  const [requests, setRequests] = useState<RefundRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [actionModalOpen, setActionModalOpen] = useState(false);
  const [selectedRequest, setSelectedRequest] = useState<RefundRequest | null>(null);
  const [actionType, setActionType] = useState<'approve' | 'reject'>('approve');
  const [adminResponse, setAdminResponse] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [transferSent, setTransferSent] = useState(false);
  const [refundableChanged, setRefundableChanged] = useState<number | null>(null);
  // What changed since the list was read (order refunded elsewhere, request decided by someone else).
  const [changeNotice, setChangeNotice] = useState<string | null>(null);
  const tPaymentStatus = useTranslations('admin.payments.transactions.statuses');

  const loadRequests = useCallback(async (): Promise<RefundRequest[] | null> => {
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);

      const response = await fetch(`/api/v1/refund-requests?${params.toString()}`);
      const data = await response.json();

      if (!response.ok) throw new Error(data.error?.message || 'Failed to fetch');

      setRequests(data.data || []);
      return data.data || [];
    } catch (err) {
      const error = err as Error;
      setError(error.message);
      return null;
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  const requestKey = statusFilter;
  const [previousKey, setPreviousKey] = useState(requestKey);
  if (previousKey !== requestKey) {
    setPreviousKey(requestKey);
    setLoading(true);
    setError(null);
  }

  const fetchRequests = useCallback(() => {
    setLoading(true);
    setError(null);
    return loadRequests();
  }, [loadRequests]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  const heading = useRef<HTMLHeadingElement>(null);
  const focusAfterClose = useRef<{ id: string; opener: HTMLButtonElement } | null>(null);
  useEffect(() => {
    const target = focusAfterClose.current;
    if (actionModalOpen || !target) return;
    // Keep focus on the heading while the refreshed rows are absent.
    if (loading) {
      heading.current?.focus();
      return;
    }
    focusAfterClose.current = null;
    if (target.opener.isConnected) return; // BaseModal restores the opener.
    (document.getElementById(`refund-request-${target.id}`) ?? heading.current)?.focus();
  }, [actionModalOpen, loading]);

  const openActionModal = (opener: HTMLButtonElement, request: RefundRequest, action: 'approve' | 'reject') => {
    focusAfterClose.current = { id: request.id, opener };
    setSelectedRequest(request);
    setActionType(action);
    setAdminResponse('');
    setAmountInput('');
    setTransferSent(false);
    setRefundableChanged(null);
    setChangeNotice(null);
    setActionModalOpen(true);
  };

  const closeActionModal = useCallback(() => setActionModalOpen(false), []);

  const renderRequestActions = (request: RefundRequest) => {
    const actions = getAdminRefundActions(request.status);

    if (actions.length > 0) {
      return (
        <div className="flex gap-2 justify-end">
          {actions.includes('approve') && (
            <button
              onClick={event => openActionModal(event.currentTarget, request, 'approve')}
              disabled={processingId === request.id}
              className="px-3 py-1.5 bg-green-700 text-white text-xs rounded-md hover:bg-green-800 disabled:opacity-50"
            >
              {t('approve', { defaultValue: 'Approve' })}
            </button>
          )}
          {actions.includes('reject') && (
            <button
              onClick={event => openActionModal(event.currentTarget, request, 'reject')}
              disabled={processingId === request.id}
              className="px-3 py-1.5 bg-red-600 text-white text-xs rounded-md hover:bg-red-700 disabled:opacity-50"
            >
              {t('reject', { defaultValue: 'Reject' })}
            </button>
          )}
        </div>
      );
    }

    if (request.admin_response) {
      return (
        <span className="text-xs text-sf-muted max-w-xs truncate block" title={request.admin_response}>
          {request.admin_response}
        </span>
      );
    }

    return <span className="text-sf-muted">—</span>;
  };

  // Bank transfer orders: the seller sends the money back and confirms the transfer here (W389).
  const approveByTransfer = actionType === 'approve' && !!selectedRequest?.refund_method && isRecordedRefund(selectedRequest.refund_method);
  const refundable = selectedRequest?.refundable_amount ?? 0;
  // What the approval returns unless the seller enters another amount: what the buyer asked for.
  const approvalAmount = selectedRequest?.approval_amount ?? refundable;
  const approveAmount = actionType === 'approve' && selectedRequest
    ? (amountInput.trim()
      ? parseRefundAmountInput(amountInput, refundable, selectedRequest.currency)
      : { ok: true as const, amountMinor: approvalAmount, partial: approvalAmount < refundable })
    : null;
  const shownAmount = approveAmount?.ok ? approveAmount.amountMinor : approvalAmount;
  const formatMinor = (amount: number) => formatPriceLocalized(locale, amount, selectedRequest?.currency ?? null, t('naLabel'), t('invalidPrice'));

  const processRequest = async () => {
    if (!selectedRequest || changeNotice !== null) return;
    if (actionType === 'approve' && (!approveAmount?.ok || (approveByTransfer && !transferSent))) return;

    try {
      setProcessingId(selectedRequest.id);

      const response = await fetch(`/api/v1/refund-requests/${selectedRequest.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: actionType,
          admin_response: adminResponse || null,
          // The amount shown in the dialog is the amount refunded.
          ...(approveAmount?.ok && approveAmount.amountMinor > 0 && { amount: approveAmount.amountMinor }),
          ...(approveByTransfer && { bank_transfer_sent: true }),
          // The status this dialog shows: the server refuses when someone else decided the request meanwhile.
          expected_status: selectedRequest.status,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        if (data.error?.details?.reason?.includes('rate_limited')) {
          const seconds = Number(response.headers.get('Retry-After'));
          toast.error(t('refundRateLimited', { minutes: Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds / 60) : 60 }));
          return;
        }
        // The order changed since the list was read (e.g. refunded elsewhere): show its current state.
        if (data.error?.details?.reason?.includes('payment_not_refundable')) {
          const fresh = (await loadRequests())?.find((request) => request.id === selectedRequest.id);
          if (fresh?.payment_status) {
            const status = fresh.payment_status;
            setSelectedRequest(fresh);
            setRefundableChanged(null);
            setChangeNotice(t('paymentStatusChanged', { status: tPaymentStatus.has(status) ? tPaymentStatus(status) : status }));
            return;
          }
          toast.error(t('paymentNotRefundableError'));
          return;
        }
        // Someone else decided the request in the meantime: say how, the list is already current.
        if (data.error?.details?.reason?.includes('request_not_open')) {
          const fresh = (await loadRequests())?.find((request) => request.id === selectedRequest.id);
          if (fresh) {
            setSelectedRequest(fresh);
            setRefundableChanged(null);
            setChangeNotice(t('requestAlreadyDecided', { status: t(fresh.status) }));
            return;
          }
        }
        // Stripe may have taken the refund: the request stays approved.
        if (data.error?.details?.reason?.includes('refund_outcome_unknown')) {
          await loadRequests();
          setChangeNotice(t('refundOutcomeUnknown'));
          return;
        }
        // The Stripe refund of this approval is still running (the request stays approved): not a failure.
        if (data.error?.details?.reason?.includes('request_in_progress')) {
          await loadRequests();
          setChangeNotice(t('refundInProgress'));
          return;
        }
        // Another refund changed what is left since the list was read: show the current amounts.
        if (data.error?.details?.reason?.includes('amount_exceeds_refundable')) {
          const fresh = (await loadRequests())?.find((request) => request.id === selectedRequest.id);
          if (fresh) {
            setSelectedRequest(fresh);
            setAmountInput('');
            setTransferSent(false);
            setRefundableChanged(fresh.refundable_amount ?? 0);
            setChangeNotice(null);
            return;
          }
        }
        throw new Error(data.error?.message || 'Failed to process');
      }

      setActionModalOpen(false);
      setSelectedRequest(null);
      if (actionType === 'approve') {
        const refunded = typeof data.data?.refunded_amount === 'number' ? data.data.refunded_amount : shownAmount;
        toast.success(t('approvedToast', { amount: formatMinor(refunded) }));
      } else {
        toast.success(t('rejectedToast'));
      }
      await fetchRequests();
    } catch (err) {
      console.error('[handleAction] Error:', err);
      toast.error(t('processError'));
    } finally {
      setProcessingId(null);
    }
  };

  const getStatusBadge = (status: string) => {
    const statusStyles: Record<string, string> = {
      pending: 'bg-sf-warning-soft text-sf-warning',
      approved: 'bg-sf-success-soft text-sf-success',
      rejected: 'bg-sf-danger-soft text-sf-danger',
      cancelled: 'bg-sf-raised text-sf-muted',
    };

    return (
      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${statusStyles[status] || statusStyles.pending}`}>
        {t(status, { defaultValue: status.charAt(0).toUpperCase() + status.slice(1) })}
      </span>
    );
  };

  return (
    <div className="p-6">
      <div className="mb-6">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold text-sf-heading">
          {t('title', { defaultValue: 'Refund Requests' })}
        </h1>
        <p className="text-sf-body mt-1">
          {t('subtitle', { defaultValue: 'Review and process customer refund requests' })}
        </p>
      </div>

      {/* Filters */}
      <div className="mb-6 flex gap-4">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label={t('filterByStatus', { defaultValue: 'Filter by status' })}
          className="px-4 py-2 border border-sf-border rounded-lg bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent"
        >
          <option value="">{t('allStatuses', { defaultValue: 'All Statuses' })}</option>
          <option value="pending">{t('pending', { defaultValue: 'Pending' })}</option>
          <option value="approved">{t('approved', { defaultValue: 'Approved' })}</option>
          <option value="rejected">{t('rejected', { defaultValue: 'Rejected' })}</option>
          <option value="cancelled">{t('cancelled', { defaultValue: 'Cancelled' })}</option>
        </select>

        <button
          onClick={fetchRequests}
          className="px-4 py-2 bg-sf-accent-bg hover:bg-sf-accent-hover text-white rounded-lg transition-colors"
        >
          {t('refresh', { defaultValue: 'Refresh' })}
        </button>
      </div>

      {error && (
        <div className="mb-6 p-4 bg-sf-danger-soft border border-sf-danger/20 rounded-lg text-sf-danger">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-12">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-sf-accent"></div>
        </div>
      ) : requests.length === 0 ? (
        <div className="text-center py-12 bg-sf-raised rounded-lg">
          <div className="text-4xl mb-4">📋</div>
          <p className="text-sf-muted">
            {t('noRequests', { defaultValue: 'No refund requests found' })}
          </p>
        </div>
      ) : (
        <div className="bg-sf-base rounded-lg shadow overflow-x-auto">
          <table className="min-w-full divide-y divide-sf-border">
            <thead className="bg-sf-raised">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-sf-muted uppercase tracking-wider">
                  {t('product', { defaultValue: 'Product' })}
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-sf-muted uppercase tracking-wider">
                  {t('customer', { defaultValue: 'Customer' })}
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-sf-muted uppercase tracking-wider">
                  {t('amount', { defaultValue: 'Amount' })}
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-sf-muted uppercase tracking-wider">
                  {t('status', { defaultValue: 'Status' })}
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-sf-muted uppercase tracking-wider">
                  {t('requestedOn', { defaultValue: 'Requested' })}
                </th>
                <th className="px-6 py-3 text-right text-xs font-medium text-sf-muted uppercase tracking-wider">
                  {t('actions', { defaultValue: 'Actions' })}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sf-border">
              {requests.map((request) => (
                <tr key={request.id} id={`refund-request-${request.id}`} tabIndex={-1} className="hover:bg-sf-hover">
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="text-sm font-medium text-sf-heading">
                      {request.product_name}
                    </div>
                    <div className="text-xs text-sf-muted">
                      {t('purchasedOn', { defaultValue: 'Purchased' })}: {formatAdminDate(request.purchase_date, locale, true, t('naLabel'))}
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="text-sm text-sf-heading">
                      {request.customer_email}
                    </div>
                    {request.reason && (
                      <div className="text-xs text-sf-muted max-w-xs truncate" title={request.reason}>
                        {t('reason', { defaultValue: 'Reason' })}: {request.reason}
                      </div>
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="text-sm font-medium text-sf-heading">
                      {formatPriceLocalized(locale, request.requested_amount, request.currency, t('naLabel'), t('invalidPrice'))}
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    {getStatusBadge(request.status)}
                    {request.status === 'pending' && request.failed_refund_id && (
                      <div className="mt-1 max-w-48 whitespace-normal text-xs text-sf-danger">
                        {t('refundFailedReopened', { id: request.failed_refund_id })}
                      </div>
                    )}
                    {request.processed_at && (
                      <div className="text-xs text-sf-muted mt-1">
                        {formatAdminDate(request.processed_at, locale, true, t('naLabel'))}
                      </div>
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-sf-muted">
                    {formatAdminDate(request.created_at, locale, true, t('naLabel'))}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                    {renderRequestActions(request)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Action Modal */}
      {actionModalOpen && selectedRequest && (
        <BaseModal
          isOpen
          onClose={closeActionModal}
          labelledBy="refund-request-action-title"
          showCloseButton={false}
          closeOnBackdropClick={processingId === null}
          closeOnEscape={processingId === null}
        >
          <div className="rounded-xl p-6">
            <h2 id="refund-request-action-title" className="text-xl font-bold text-sf-heading mb-4">
              {actionType === 'approve'
                ? t('approveTitle', { defaultValue: 'Approve Refund Request' })
                : t('rejectTitle', { defaultValue: 'Reject Refund Request' })}
            </h2>

            <div className="mb-4 p-4 bg-sf-raised rounded-lg">
              <div className="text-sm text-sf-heading font-medium">
                {selectedRequest.product_name}
              </div>
              <div className="text-sm text-sf-body">
                {selectedRequest.customer_email}
              </div>
              <div className="text-lg font-bold text-sf-heading mt-2">
                {formatPriceLocalized(locale, selectedRequest.requested_amount, selectedRequest.currency, t('naLabel'), t('invalidPrice'))}
              </div>
              {selectedRequest.reason && (
                <div className="mt-2 text-sm text-sf-body">
                  <span className="font-medium">{t('customerReason', { defaultValue: 'Customer reason' })}:</span>{' '}
                  {selectedRequest.reason}
                </div>
              )}
            </div>

            <div className="mb-4">
              <label className="block text-sm font-medium text-sf-body mb-2">
                {actionType === 'approve'
                  ? t('approveNote', { defaultValue: 'Note (optional)' })
                  : t('rejectReason', { defaultValue: 'Reason for rejection' })}
              </label>
              <textarea
                value={adminResponse}
                onChange={(e) => setAdminResponse(e.target.value)}
                rows={3}
                className="w-full px-3 py-2 border border-sf-border rounded-lg bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent"
                placeholder={
                  actionType === 'approve'
                    ? t('approveNotePlaceholder', { defaultValue: 'Add any notes for the customer...' })
                    : t('rejectReasonPlaceholder', { defaultValue: 'Explain why the refund was rejected...' })
                }
              />
              <p className="mt-1 text-xs text-sf-muted">{t('noteShownToCustomer')}</p>
            </div>

            {actionType === 'approve' && (
              <div className="mb-4 p-4 bg-sf-warning-soft border border-sf-warning/20 rounded-lg">
                <div className="flex items-start">
                  <svg className="h-5 w-5 text-sf-warning mr-2 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
                  </svg>
                  <p className="text-sm text-sf-warning">
                    {approveByTransfer
                      ? t('approveTransferWarning', { amount: formatMinor(shownAmount) })
                      : t('approveStripeAmountWarning', { amount: formatMinor(shownAmount) })}
                  </p>
                </div>
              </div>
            )}

            {changeNotice !== null && (
              <p role="alert" className="mb-4 text-sm text-sf-danger">{changeNotice}</p>
            )}

            {actionType === 'approve' && (
              <div className="mb-4 space-y-3">
                {refundableChanged !== null && (
                  <p role="alert" className="text-sm text-sf-danger">{t('refundableChanged', { amount: formatMinor(refundableChanged) })}</p>
                )}
                <div>
                  <label htmlFor="sf-request-refund-amount" className="block text-sm font-medium text-sf-body mb-2">
                    {t(approveByTransfer ? 'transferAmountLabel' : 'refundAmountLabel', { currency: selectedRequest.currency.toUpperCase() })}
                  </label>
                  <input
                    id="sf-request-refund-amount"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder={String(fromMinorUnits(approvalAmount, selectedRequest.currency))}
                    aria-invalid={approveAmount?.ok === false}
                    className="w-full px-3 py-2 border border-sf-border rounded-lg bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent"
                  />
                  <p className="mt-1 text-xs text-sf-muted">{t('amountHint', { amount: formatMinor(approvalAmount) })}</p>
                  {approveAmount?.ok === false && (
                    <p role="alert" className="mt-1 text-xs text-sf-danger">{t('amountInvalid', { amount: formatMinor(refundable) })}</p>
                  )}
                </div>
                {approveByTransfer && (
                  <label className="flex items-start gap-2 text-sm text-sf-body">
                    <input type="checkbox" checked={transferSent} onChange={(e) => setTransferSent(e.target.checked)} className="mt-1" />
                    <span>{t('transferConfirm', { amount: formatMinor(shownAmount) })}</span>
                  </label>
                )}
              </div>
            )}

            <div className="flex gap-3">
              <button
                onClick={closeActionModal}
                disabled={processingId !== null}
                className="flex-1 px-4 py-2 border border-sf-border text-sf-body rounded-lg hover:bg-sf-hover transition-colors disabled:opacity-50"
              >
                {t('cancel', { defaultValue: 'Cancel' })}
              </button>
              <button
                onClick={processRequest}
                disabled={processingId !== null || changeNotice !== null || (actionType === 'approve' && (!approveAmount?.ok || (approveByTransfer && !transferSent)))}
                className={`flex-1 px-4 py-2 text-white rounded-lg transition-colors disabled:opacity-50 ${
                  actionType === 'approve'
                    ? 'bg-green-600 hover:bg-green-700'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {processingId
                  ? t('processing', { defaultValue: 'Processing...' })
                  : approveByTransfer
                  ? t('confirmApproveTransfer')
                  : actionType === 'approve'
                  ? t('confirmApprove', { defaultValue: 'Approve & Refund' })
                  : t('confirmReject', { defaultValue: 'Reject Request' })}
              </button>
            </div>
          </div>
        </BaseModal>
      )}
    </div>
  );
}
