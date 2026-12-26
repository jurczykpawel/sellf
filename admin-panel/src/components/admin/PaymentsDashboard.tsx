// components/admin/PaymentsDashboard.tsx
// Main payments dashboard for admin panel

'use client';

import { useState, useEffect, useCallback, useRef, startTransition } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import PaymentStatsCards from './PaymentStatsCards';
import MissingParticipantsPanel from './MissingParticipantsPanel';
import PaymentsReconciliationPanel from './PaymentsReconciliationPanel';
import PaymentTransactionsTable from './PaymentTransactionsTable';
import PaymentSessionsTable from './PaymentSessionsTable';
import PaymentFilters from './PaymentFilters';
import OrdersTable from './OrdersTable';
import type { OrderRow } from '@/lib/orders/merge';
import type { PaymentTransaction, PaymentSession } from '@/types/payment';
import { api, isExpectedApiError } from '@/lib/api/client';
import { fetchPaymentTransactionsPage, dateRangeToDateFrom } from '@/lib/payments/fetch-transactions-page';
import CurrencySelector from '@/components/dashboard/CurrencySelector';
import TutorialTrigger from '@/components/tutorials/TutorialTrigger';
import type { CurrencyAmount } from '@/lib/actions/analytics';

interface PaymentStats {
  totalTransactions: number;
  totalRevenue: CurrencyAmount;
  pendingSessions: number;
  refundedAmount: CurrencyAmount;
  todayRevenue: CurrencyAmount;
  thisMonthRevenue: CurrencyAmount;
}

interface PaymentStatsResponse {
  total_transactions: number;
  total_revenue: number;
  pending_count: number;
  refunded_amount: number;
  today_revenue: number;
  this_month_revenue: number;
  total_revenue_by_currency?: CurrencyAmount;
  refunded_amount_by_currency?: CurrencyAmount;
  today_revenue_by_currency?: CurrencyAmount;
  this_month_revenue_by_currency?: CurrencyAmount;
}

function fieldMatchesSearch(value: unknown, searchLower: string): boolean {
  return typeof value === 'string' && value.toLowerCase().includes(searchLower);
}

export default function PaymentsDashboard() {
  const t = useTranslations('admin.payments');
  const searchParams = useSearchParams();
  const includeTest = searchParams?.get('includeTest') === '1' ? '1' : undefined;
  // `?order=1300` (or `#1300`, or the transaction id) deep-links to one order: it seeds the search and opens its details.
  const unpaidRequested = searchParams?.get('tutorial') === 'unpaid-orders';
  // Bounded by the server's search limit; a transaction id (36 characters) must survive intact.
  const orderParam = searchParams?.get('order')?.trim().slice(0, 200) ?? '';
  const [activeTab, setActiveTab] = useState<'transactions' | 'orders' | 'sessions'>('transactions');
  const [deepLinkOrder, setDeepLinkOrder] = useState(orderParam);
  const [openedFromLink] = useState(Boolean(orderParam));
  const [transactions, setTransactions] = useState<PaymentTransaction[]>([]);
  const [sessions, setSessions] = useState<PaymentSession[]>([]);
  const [stats, setStats] = useState<PaymentStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMoreTransactions, setLoadingMoreTransactions] = useState(false);
  const [transactionsCursor, setTransactionsCursor] = useState<string | null>(null);
  const [hasMoreTransactions, setHasMoreTransactions] = useState(false);
  const [searchPending, setSearchPending] = useState(false);
  // dateRange defaults to 'all', not a narrower window: before this filter was
  // wired to the server it was decorative, so sellers always effectively saw
  // every payment. A narrower default would be a silent behavior change —
  // payments outside the window would vanish on open, and server-side search
  // (see da177bb9) would stop finding an older payment unless the seller
  // first widened the range. A seller now opts into a narrower window
  // explicitly via the dropdown.
  const [filters, setFilters] = useState({
    status: unpaidRequested ? 'awaiting_payment' : 'all',
    dateRange: 'all',
    searchTerm: orderParam,
  });

  useEffect(() => {
    if (unpaidRequested) startTransition(() => {
      setFilters({ status: 'awaiting_payment', dateRange: 'all', searchTerm: '' });
      setActiveTab('transactions');
      setDeepLinkOrder('');
    });
  }, [unpaidRequested]);

  // Fetch payment data (all from v1 API). Transactions are paged (see
  // fetchPaymentTransactionsPage) — the seller's full payment history can
  // grow without bound, so only the first page loads here; "Load more"
  // fetches subsequent pages via handleLoadMoreTransactions below instead of
  // pulling everything into the browser at once. Status, search, and date
  // range are sent to the server on every (re)fetch so a match beyond the
  // first page is still found — filtering only the already-loaded page would
  // silently miss older transactions. Stats intentionally ignore these
  // filters: each stat card already names its own fixed period (today, this
  // month, all-time total/refunded), independent of the dashboard filter bar.
  // Only the newest request may write state: a slower answer to an earlier filter is dropped.
  const latestRequest = useRef(0);
  const loadPaymentData = useCallback(async () => {
    const request = ++latestRequest.current;
    try {
      const [transactionsPage, sessionsRes, statsRes] = await Promise.all([
        fetchPaymentTransactionsPage(undefined, {
          status: filters.status,
          search: filters.searchTerm,
          dateRange: filters.dateRange,
        }),
        fetch('/api/admin/payments/sessions'), // sessions still use old API - no dedicated v1 endpoint
        api.getCustom<PaymentStatsResponse>('payments/stats', { includeTest }),
      ]);

      if (request !== latestRequest.current) return;

      // First page of transactions from v1 API
      setTransactions(transactionsPage.transactions);
      setTransactionsCursor(transactionsPage.nextCursor);
      setHasMoreTransactions(transactionsPage.hasMore);

      // Sessions from old API (embedded checkout doesn't use sessions)
      if (sessionsRes.ok) {
        const sessionsData = await sessionsRes.json();
        if (request !== latestRequest.current) return;
        setSessions(sessionsData);
      }

      // Stats from v1 API (getCustom already extracts .data)
      const statsData = statsRes;
      setStats({
        totalTransactions: statsData.total_transactions,
        totalRevenue: statsData.total_revenue_by_currency || {},
        pendingSessions: statsData.pending_count,
        refundedAmount: statsData.refunded_amount_by_currency || {},
        todayRevenue: statsData.today_revenue_by_currency || {},
        thisMonthRevenue: statsData.this_month_revenue_by_currency || {},
      });
    } catch (err) {
      if (request !== latestRequest.current || isExpectedApiError(err)) return;
      toast.error(t('loadError'));
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, [filters.status, filters.searchTerm, filters.dateRange, includeTest, t]);

  const requestKey = JSON.stringify(filters);
  const [previousKey, setPreviousKey] = useState(requestKey);
  if (previousKey !== requestKey) {
    setPreviousKey(requestKey);
    setLoading(true);
  }

  const fetchPaymentData = useCallback(() => {
    setLoading(true);
    return loadPaymentData();
  }, [loadPaymentData]);

  // Continues the SAME status/search/date-range-filtered result set the
  // current page came from — not a fresh, unfiltered fetch.
  const handleLoadMoreTransactions = useCallback(async () => {
    if (!hasMoreTransactions || loading || loadingMoreTransactions || searchPending) return;

    setLoadingMoreTransactions(true);
    try {
      const nextPage = await fetchPaymentTransactionsPage(transactionsCursor ?? undefined, {
        status: filters.status,
        search: filters.searchTerm,
        dateRange: filters.dateRange,
      });
      setTransactions(prev => [...prev, ...nextPage.transactions]);
      setTransactionsCursor(nextPage.nextCursor);
      setHasMoreTransactions(nextPage.hasMore);
    } catch (err) {
      if (isExpectedApiError(err)) return;
      toast.error(t('moreLoadError'));
    } finally {
      setLoadingMoreTransactions(false);
    }
  }, [hasMoreTransactions, loading, loadingMoreTransactions, searchPending, transactionsCursor, filters.status, filters.searchTerm, filters.dateRange, t]);

  useEffect(() => {
    loadPaymentData();
  }, [loadPaymentData, filters.status, filters.dateRange, filters.searchTerm]);

  // Status and search are now applied server-side (see fetchPaymentData /
  // handleLoadMoreTransactions) so a match beyond the currently loaded page
  // is still found. `transactions` already reflects the active filters.

  // Filter sessions based on current filters. Sessions come from the legacy
  // (non-paginated) endpoint and are always loaded in full, so filtering
  // them client-side — including by date range, using the same day-count
  // cutoff as the transactions tab — is still correct.
  const sessionsDateFrom = dateRangeToDateFrom(filters.dateRange);
  const filteredSessions = sessions.filter(session => {
    if (filters.status !== 'all' && session.status !== filters.status) {
      return false;
    }

    if (sessionsDateFrom && session.created_at < sessionsDateFrom) {
      return false;
    }

    if (filters.searchTerm) {
      const searchLower = filters.searchTerm.toLowerCase();
      return (
        fieldMatchesSearch(session.session_id, searchLower) ||
        fieldMatchesSearch(session.customer_email, searchLower)
      );
    }

    return true;
  });

  const unpaidTarget = unpaidRequested ? transactions.find(tx => tx.payment_provider === 'bank_transfer' && tx.status === 'awaiting_payment')?.id : undefined;
  useEffect(() => {
    if (unpaidTarget) startTransition(() => setDeepLinkOrder(unpaidTarget));
  }, [unpaidTarget]);

  const deepLinkNumber = Number(deepLinkOrder.replace(/^#/, ''));
  const deepLinkTransactionId = deepLinkOrder
    ? transactions.find(transaction => transaction.order_number === deepLinkNumber || transaction.id.toLowerCase() === deepLinkOrder.toLowerCase())?.id ?? null
    : unpaidTarget ?? null;
  // The order from `?order=` is not among the results of its own search: it does not exist (or the link is mangled).
  const linkedOrderMissing = !unpaidRequested && !loading && !!orderParam && deepLinkOrder === orderParam
    && filters.searchTerm === orderParam && !deepLinkTransactionId;

  // Mirror the open order in the URL so the seller can copy a link straight to it.
  const handleDetailsChange = useCallback((transaction: Pick<PaymentTransaction, 'order_number'> | null) => {
    const params = new URLSearchParams(window.location.search);
    if (transaction?.order_number) params.set('order', String(transaction.order_number));
    else params.delete('order');
    if (!transaction) setDeepLinkOrder('');
    const query = params.toString();
    // Next.js syncs history.replaceState with its router without re-rendering the page.
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
  }, []);

  const handleOpenOrder = useCallback((order: OrderRow) => {
    const key = order.orderNumber ? String(order.orderNumber) : order.transactionId ?? '';
    handleDetailsChange({ order_number: order.orderNumber });
    setDeepLinkOrder(key);
    setFilters(current => ({ ...current, status: 'all', searchTerm: order.orderNumber ? key : current.searchTerm }));
    setActiveTab('transactions');
  }, [handleDetailsChange]);

  if (loading && !stats) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-sf-muted">{t('loading')}</div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* An order opened from a link (`?order=`) keeps its own window; the list tutorial would point behind it. */}
      <TutorialTrigger id="payments-orders" auto={!openedFromLink && !unpaidRequested} />
      {unpaidRequested && !loading && !deepLinkTransactionId && <p role="status" className="rounded border border-sf-border p-4">{t('unpaidTutorialEmpty')}</p>}
      {linkedOrderMissing && <p role="status" className="rounded border border-sf-border p-4">{t('orderNotFound')}</p>}
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-sf-heading">
            {t('titleSentence')}
          </h1>
          <p className="text-sf-body">
            {t('subtitle')}
          </p>
        </div>
        <CurrencySelector />
      </div>

      <PaymentsReconciliationPanel />
      <MissingParticipantsPanel />

      {/* Payment Statistics */}
      {stats && <div data-tour="payments-stats"><PaymentStatsCards stats={stats} /></div>}

      {/* Filters */}
      <div data-tour="payments-filters">
        <PaymentFilters
          filters={filters}
          onFiltersChange={setFilters}
          onRefresh={fetchPaymentData}
          onSearchPendingChange={setSearchPending}
        />
      </div>

      {/* Tabs */}
      <div data-tour="payments-table" className="bg-sf-base shadow">
        <div className="border-b border-sf-border">
          <div role="tablist" aria-label={t('tabsLabel')} className="flex flex-wrap gap-x-8 gap-y-2 px-6 py-4">
            {([
              ['transactions', `${t('transactions.titleSentence')}${!loading ? ` (${transactions.length})` : ''}`],
              ['orders', t('orders.title')],
              ['sessions', `${t('sessions.titleSentence')}${!loading ? ` (${filteredSessions.length})` : ''}`],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                data-tour={id === 'orders' ? 'payments-orders-tab' : undefined}
                aria-selected={activeTab === id}
                onClick={() => setActiveTab(id)}
                className={`py-2 px-1 border-b-2 font-medium text-sm ${
                  activeTab === id
                    ? 'border-sf-accent text-sf-accent'
                    : 'border-transparent text-sf-muted hover:text-sf-heading'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className={`p-6 transition-opacity ${loading ? 'opacity-50' : ''}`} aria-busy={loading}>
          {loading && <div role="status" className="pb-2 text-sm text-sf-muted">{t('loading')}</div>}
          {activeTab === 'transactions' ? (
            <>
              <PaymentTransactionsTable
                key={deepLinkTransactionId ?? 'list'}
                transactions={transactions}
                onRefreshData={fetchPaymentData}
                initialDetailsId={deepLinkTransactionId}
                onDetailsChange={handleDetailsChange}
              />
              {hasMoreTransactions && (
                <div className="flex justify-center pt-4">
                  <button
                    type="button"
                    onClick={handleLoadMoreTransactions}
                    disabled={loading || loadingMoreTransactions || searchPending}
                    className="px-4 py-2 text-sm font-medium text-sf-accent border border-sf-border rounded-md hover:bg-sf-hover disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {loadingMoreTransactions ? t('loadingMore') : t('loadMore')}
                  </button>
                </div>
              )}
            </>
          ) : activeTab === 'orders' ? (
            <OrdersTable searchTerm={filters.searchTerm} onOpenTransaction={handleOpenOrder} />
          ) : (
            <PaymentSessionsTable
              sessions={filteredSessions}
              onRefreshData={fetchPaymentData}
            />
          )}
        </div>
      </div>
    </div>
  );
}
