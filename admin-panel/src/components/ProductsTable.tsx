'use client';

import Image from 'next/image';
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { Product } from '@/types';
import { formatPrice } from '@/lib/constants';
import { formatRecurringProductPrice } from '@/lib/product-pricing-display';
import { formatAdminDate } from '@/lib/timezone';
import Pagination from './Pagination';
import { getIconEmoji } from '@/utils/themeUtils';
import { useTranslations } from 'next-intl';
import { useLocale } from 'next-intl';
import { toast } from 'sonner';
import { Tooltip } from '@/components/ui/Tooltip';

interface SortableHeaderProps {
  column: string;
  title: string;
  className?: string;
  sortBy: string;
  sortOrder: 'asc' | 'desc';
  onSort: (column: string) => void;
}

function SortableHeader({ column, title, className = '', sortBy, sortOrder, onSort }: SortableHeaderProps) {
  return (
    <th
      scope="col"
      className={`px-3 py-3 text-left text-xs font-medium text-sf-muted uppercase tracking-wider cursor-pointer whitespace-nowrap ${className}`}
      onClick={() => onSort(column)}
    >
      <div className="flex items-center">
        <span>{title}</span>
        {sortBy === column && (
          <span className="ml-1 flex-shrink-0">
            {sortOrder === 'asc' ? '▲' : '▼'}
          </span>
        )}
      </div>
    </th>
  );
}

interface ProductsTableProps {
  products: Product[];
  loading: boolean;
  error: string | null;
  /** Build product page URL: /p/[slug] */
  productPath: (slug: string) => string;
  /** Build checkout URL: /checkout/[slug] */
  checkoutPath: (slug: string) => string;
  onEditProduct: (product: Product) => void;
  onDuplicateProduct: (product: Product) => void;
  /** Delete (archives a product with orders) or, for an archived product, delete permanently. */
  onDeleteProduct: (product: Product) => void;
  onRestoreProduct: (product: Product) => void;
  onPreviewProduct: (product: Product) => void;
  onPreviewRedirect: (product: Product) => void;
  onGenerateEmbedSnippet: (product: Product) => void;
  onGenerateLoginwallSnippet: (product: Product) => void;
  onGenerateGatingSnippet: (product: Product) => void;
  onToggleStatus: (productId: string, currentStatus: boolean) => void;
  onToggleFeatured: (productId: string, currentFeatured: boolean) => void;
  onToggleListed: (productId: string, currentListed: boolean) => void;
  currentPage: number;
  totalPages: number;
  totalItems: number;
  onPageChange: (page: number) => void;
  limit: number;
  sortBy: string;
  sortOrder: 'asc' | 'desc';
  onSort: (column: string) => void;
}

// ---------------------------------------------------------------------------
// Dropdown for secondary product actions
// Uses position:fixed so it escapes the table's overflow:hidden container.
// ---------------------------------------------------------------------------
interface DropdownItem {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
}

function ActionsDropdown({ items, onClose, openerId }: { items: DropdownItem[]; onClose: () => void; openerId: string | null }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation();
      document.getElementById(openerId ?? '')?.focus(); onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    // defer so the triggering click doesn't immediately close the menu
    const id = setTimeout(() => document.addEventListener('mousedown', handler), 0);
    return () => { clearTimeout(id); document.removeEventListener('mousedown', handler); document.removeEventListener('keydown', onKeyDown); };
  }, [onClose, openerId]);

  return (
    <div ref={ref} className="py-1 min-w-[200px]">
      {items.map((item, i) => (
        <React.Fragment key={i}>
          {item.separator && i > 0 && <div className="my-1 border-t border-sf-border" />}
          <button
            disabled={item.disabled}
            onClick={() => { document.getElementById(openerId ?? '')?.focus(); item.onClick(); onClose(); }}
            className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left transition-colors
              ${ item.disabled
                ? 'text-sf-muted cursor-not-allowed opacity-50'
                : item.danger
                  ? 'text-sf-danger hover:bg-sf-danger-soft'
                  : 'text-sf-body hover:bg-sf-hover'
              }`}
          >
            <span className="w-4 h-4 flex-shrink-0 flex items-center justify-center">{item.icon}</span>
            {item.label}
          </button>
        </React.Fragment>
      ))}
    </div>
  );
}

const ProductsTable: React.FC<ProductsTableProps> = ({
  products,
  loading,
  error,
  productPath,
  checkoutPath,
  onEditProduct,
  onDuplicateProduct,
  onDeleteProduct,
  onRestoreProduct,
  onPreviewProduct,
  onPreviewRedirect,
  onGenerateEmbedSnippet,
  onGenerateLoginwallSnippet,
  onGenerateGatingSnippet,
  onToggleStatus,
  onToggleFeatured,
  onToggleListed,
  currentPage,
  totalPages,
  totalItems,
  onPageChange,
  limit,
  sortBy,
  sortOrder,
  onSort,
}) => {
  const t = useTranslations('admin.products');
  const locale = useLocale();
  const startIndex = (currentPage - 1) * limit + 1;

  // ---------------------------------------------------------------------------
  // Dropdown state — position:fixed panel anchored to the ⋯ button
  // ---------------------------------------------------------------------------
  const [openDropdownId, setOpenDropdownId] = useState<string | null>(null);
  const dropdownTrigger = useRef<HTMLButtonElement>(null);
  const dropdownPanel = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  // A row that leaves the results (search, filter, page) while focus is inside it —
  // its menu open or already closed with Escape, or any row button — hands focus to
  // the results container instead of dropping it on <body> (WCAG 2.4.3).
  const previouslyFocusedRow = useRef<HTMLTableRowElement | null>(null);
  const trackFocusedRow = useCallback((row: HTMLTableRowElement | null) => {
    if (!row) return;
    return () => {
      if (row.contains(document.activeElement)) previouslyFocusedRow.current = row;
    };
  }, []);

  if (openDropdownId && (error || !products.some(product => product.id === openDropdownId))) {
    setOpenDropdownId(null);
  }

  useLayoutEffect(() => {
    const row = previouslyFocusedRow.current;
    previouslyFocusedRow.current = null;
    if (row && !row.isConnected && document.activeElement === document.body) {
      resultsRef.current?.focus();
    }
  });

  const handleToggleDropdown = (productId: string, e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (openDropdownId === productId) {
      setOpenDropdownId(null);
      return;
    }
    setOpenDropdownId(productId);
  };

  // Place the panel against the button: below it when it fits, otherwise above it, otherwise on the
  // roomier side with a scroll inside. The width is set first: before it the fixed panel sits at the
  // narrow right edge, its labels wrap and the measured height is too tall for either side.
  useLayoutEffect(() => {
    const anchor = dropdownTrigger.current?.getBoundingClientRect();
    const panel = dropdownPanel.current;
    if (!openDropdownId || !anchor || !panel) return;
    const margin = 8;
    const gap = 4;
    // align right edge of dropdown with right edge of button, never past the left edge
    panel.style.right = `${Math.max(margin, window.innerWidth - anchor.right)}px`;
    panel.style.maxHeight = '';
    const height = panel.offsetHeight;
    const spaceBelow = window.innerHeight - margin - (anchor.bottom + gap);
    const spaceAbove = anchor.top - gap - margin;
    const below = height <= spaceBelow || (height > spaceAbove && spaceBelow >= spaceAbove);
    const maxHeight = Math.max(below ? spaceBelow : spaceAbove, 0);
    const top = below ? anchor.bottom + gap : anchor.top - gap - Math.min(height, maxHeight);
    Object.assign(panel.style, { top: `${top}px`, maxHeight: `${maxHeight}px`, visibility: 'visible' });
  }, [openDropdownId, products]);
  const endIndex = Math.min(startIndex + products.length - 1, totalItems);

  const sortProps = { sortBy, sortOrder, onSort };

  let content;
  if (loading && products.length === 0) {
    content = (
      <div className="text-center py-10">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-sf-accent mx-auto"></div>
        <p className="mt-4 text-sf-body">{t('loadingProducts')}</p>
      </div>
    );
  } else if (error) {
    content = (
      <div className="bg-sf-danger-soft border border-sf-danger text-sf-danger px-4 py-3" role="alert">
        <strong className="font-bold">{t('error')}:</strong>
        <span className="block sm:inline"> {error}</span>
      </div>
    );
  } else if (products.length === 0) {
    content = (
      <div className="text-center py-10 bg-sf-base border-2 border-sf-border-medium">
        <h3 className="text-lg font-semibold text-sf-heading">{t('noProducts')}</h3>
        <p className="mt-2 text-sm text-sf-muted">
          {t('noProductsMessage')}
        </p>
      </div>
    );
  } else {
    content = (
      <div>
        <div className="overflow-x-auto border-2 border-sf-border-medium sm:bg-sf-base">
            <table className="min-w-full divide-y divide-sf-border-subtle">
              <thead className="bg-sf-raised">
                <tr>
                  <SortableHeader column="name" title={t('name')} {...sortProps} />
                  <SortableHeader column="price" title={t('price')} {...sortProps} />
                  <SortableHeader column="is_active" title={t('status')} {...sortProps} />
                  <SortableHeader column="available_from" title={t('availableFrom')} className="hidden 2xl:table-cell" {...sortProps} />
                  <SortableHeader column="available_until" title={t('availableUntil')} className="hidden 2xl:table-cell" {...sortProps} />
                  <SortableHeader column="auto_grant_duration_days" title={t('autoDuration')} className="hidden 2xl:table-cell" {...sortProps} />
                  <SortableHeader column="created_at" title={t('createdAt')} className="hidden xl:table-cell" {...sortProps} />
                  <th scope="col" className="relative px-3 py-3">
                    <span className="sr-only">{t('actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sf-border-subtle">
                {products.map((product, index) => (
                  <tr key={product.id} ref={trackFocusedRow} className={`hover:bg-sf-hover transition-colors duration-150 ${index % 2 === 1 ? 'bg-sf-row-alt' : ''}`}>
                    <td className="px-3 py-4">
                      <div className="flex items-center max-w-[300px]">
                        <div className="flex-shrink-0 h-8 w-8">
                          {product.image_url ? (
                            <Image unoptimized loading="eager" width={32} height={32}
                              src={product.image_url}
                              alt={product.name}
                              className="h-8 w-8 rounded object-cover"
                            />
                          ) : (
                            <div className="h-8 w-8 bg-sf-raised flex items-center justify-center text-lg">
                              {product.icon?.length === 2 || product.icon?.match(/\p{Emoji}/u) ? product.icon : getIconEmoji(product.icon)}
                            </div>
                          )}
                        </div>
                        <div className="ml-3 min-w-0 flex-1 overflow-hidden">
                          <div className="flex items-center gap-1">
                            <div className="text-sm font-medium text-sf-heading truncate">{product.name}</div>
                            {product.is_featured && (
                              <span
                                className="inline-flex items-center px-1.5 py-0.5 text-xs font-medium bg-sf-warning-soft text-sf-warning flex-shrink-0"
                                title={t('featuredProduct')}
                              >
                                ⭐
                              </span>
                            )}
                            {product.is_listed === false && (
                              <span
                                className="inline-flex items-center px-1.5 py-0.5 text-xs font-medium bg-sf-info-soft text-sf-info flex-shrink-0"
                                title={t('unlistedTooltip')}
                              >
                                {t('unlisted')}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs text-sf-muted truncate">{product.slug}</span>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                navigator.clipboard.writeText(product.id);
                                toast.success(t('idCopied'), { duration: 2000 });
                              }}
                              className="inline-flex items-center gap-0.5 px-1 py-0.5 text-[10px] font-mono text-sf-muted hover:text-sf-body hover:bg-sf-raised transition-colors"
                              title={`${t('copyId')}: ${product.id}`}
                            >
                              <span className="hidden sm:inline">{product.id.slice(0, 8)}...</span>
                              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                              </svg>
                            </button>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-4 whitespace-nowrap text-center">
                      {product.product_type === 'subscription' ? (
                        <div className="flex flex-col items-center gap-1">
                          <span className="px-2 inline-flex text-xs leading-5 font-semibold bg-sf-accent-soft text-sf-accent">
                            {t('subscription')}
                          </span>
                          <div className="text-xs text-sf-muted">
                            {formatRecurringProductPrice(product, locale) ?? '-'}
                          </div>
                        </div>
                      ) : product.allow_custom_price ? (
                        <div className="flex flex-col items-center gap-1">
                          <span className="px-2 inline-flex text-xs leading-5 font-semibold bg-sf-accent-soft text-sf-accent">
                            {t('pwyw')}
                          </span>
                          <div className="text-xs text-sf-muted">
                            {t('pwywFromLabel', { amount: formatPrice(product.custom_price_min, product.currency, locale) })}
                          </div>
                        </div>
                      ) : product.price === 0 ? (
                        <span className="px-2 inline-flex text-xs leading-5 font-semibold bg-sf-accent-soft text-sf-accent">
                          {t('free')}
                        </span>
                      ) : (
                        <div className="text-sm text-sf-heading">{formatPrice(product.price, product.currency, locale)}</div>
                      )}
                    </td>
                    <td className="px-3 py-4 whitespace-nowrap text-center">
                      <div className="flex items-center justify-center gap-1">
                        {product.archived_at ? (
                          <span className="px-2 inline-flex text-xs leading-5 font-semibold bg-sf-raised text-sf-muted">
                            {t('archivedBadge')}
                          </span>
                        ) : product.is_active ? (
                          <button
                            onClick={() => onToggleStatus(product.id, product.is_active)}
                            className="px-2 inline-flex text-xs leading-5 font-semibold cursor-pointer transition-colors hover:opacity-80 bg-sf-success-soft text-sf-success"
                          >
                            {t('active')}
                          </button>
                        ) : (
                          <Tooltip
                            content={
                              <div className="space-y-1.5">
                                <p className="font-medium">{t('inactiveTooltipTitle')}</p>
                                <p>{t('inactiveTooltipDesc')}</p>
                                <p className="text-sf-tooltip-text/70">{t('inactiveTooltipHint')}</p>
                              </div>
                            }
                            side="top"
                            maxWidth={280}
                          >
                            <button
                              onClick={() => onToggleStatus(product.id, product.is_active)}
                              className="px-2 inline-flex text-xs leading-5 font-semibold cursor-pointer transition-colors hover:opacity-80 bg-sf-danger-soft text-sf-danger"
                            >
                              {t('inactive')}
                            </button>
                          </Tooltip>
                        )}
                        {/* Waitlist indicator for inactive products */}
                        {!product.is_active && !product.archived_at && (
                          <Tooltip
                            content={product.enable_waitlist ? t('waitlistEnabled') : t('waitlistDisabled')}
                            side="top"
                          >
                            <span className="text-xs cursor-default">{product.enable_waitlist ? '📋' : '🚫'}</span>
                          </Tooltip>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-4 text-sm text-sf-muted hidden 2xl:table-cell whitespace-nowrap">
                      {product.available_from ? formatAdminDate(product.available_from, locale, false) : '-'}
                    </td>
                    <td className="px-3 py-4 text-sm text-sf-muted hidden 2xl:table-cell whitespace-nowrap">
                      {product.available_until ? formatAdminDate(product.available_until, locale, false) : '-'}
                    </td>
                    <td className="px-3 py-4 text-sm text-sf-muted hidden 2xl:table-cell text-center whitespace-nowrap">
                      {product.auto_grant_duration_days ? (
                        <span className="inline-flex items-center px-2 py-1 text-xs font-medium bg-sf-accent-soft text-sf-accent">
                          {product.auto_grant_duration_days}d
                        </span>
                      ) : (
                        <span className="text-sf-muted">∞</span>
                      )}
                    </td>
                    <td className="px-3 py-4 text-sm text-sf-muted hidden xl:table-cell whitespace-nowrap">
                      {formatAdminDate(product.created_at, locale, false)}
                    </td>
                    <td className="px-3 py-4 text-right text-sm font-medium">
                      <div className="flex items-center justify-end gap-0.5">

                        {/* ── Copy product link ────────────────────────────── */}
                        <button
                          onClick={() => {
                            const url = `${window.location.origin}${productPath(product.slug)}`;
                            navigator.clipboard.writeText(url);
                            toast.success(t('linkCopied'));
                          }}
                          className="p-1.5 rounded text-sf-muted hover:text-sf-heading hover:bg-sf-raised transition-colors"
                          title={t('copyLink')}
                          aria-label={t('copyLinkLabel', { name: product.name })}
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                          </svg>
                        </button>

                        {/* ── Primary action 1: Admin preview ─────────────── */}
                        <button
                          onClick={() => onPreviewProduct(product)}
                          className="p-1.5 rounded text-sf-muted hover:text-sf-heading hover:bg-sf-raised transition-colors"
                          title={t('preview')}
                          aria-label={t('previewLabel', { name: product.name })}
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                          </svg>
                        </button>

                        {/* ── Primary action 2: Edit ───────────────────────── */}
                        <button
                          id={`product-edit-${product.id}`}
                          onClick={() => onEditProduct(product)}
                          className="p-1.5 rounded text-sf-muted hover:text-sf-heading hover:bg-sf-raised transition-colors"
                          title={t('edit')}
                          aria-label={t('editLabel', { name: product.name })}
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.5L16.732 3.732z" />
                          </svg>
                        </button>

                        {/* ── Primary action 3: Open product page ─────────── */}
                        <button
                          onClick={() => window.open(productPath(product.slug), '_blank')}
                          className="p-1.5 rounded text-sf-muted hover:text-sf-heading hover:bg-sf-raised transition-colors"
                          title={t('openProduct')}
                          aria-label={t('openProductLabel', { name: product.name })}
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                          </svg>
                        </button>

                        {/* ── More actions ⋯ ──────────────────────────────── */}
                        <div className="relative">
                          <button
                            id={`product-more-${product.id}`}
                            ref={openDropdownId === product.id ? dropdownTrigger : undefined}
                            onClick={(e) => handleToggleDropdown(product.id, e)}
                            className={`p-1.5 rounded transition-colors ${
                              openDropdownId === product.id
                                ? 'text-sf-heading bg-sf-raised'
                                : 'text-sf-muted hover:text-sf-heading hover:bg-sf-raised'
                            }`}
                            title={t('moreActions')}
                            aria-label={t('moreActions')}
                            aria-expanded={openDropdownId === product.id}
                          >
                            <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
                              <circle cx="5" cy="12" r="1.5" />
                              <circle cx="12" cy="12" r="1.5" />
                              <circle cx="19" cy="12" r="1.5" />
                            </svg>
                          </button>

                          {openDropdownId === product.id && (
                            <div
                              ref={dropdownPanel}
                              className="invisible fixed z-[9999] bg-sf-raised border border-sf-border rounded-lg shadow-[var(--sf-shadow-accent)] overflow-y-auto"
                            >
                              <ActionsDropdown
                                openerId={`product-more-${product.id}`}
                                onClose={() => setOpenDropdownId(null)}
                                items={product.archived_at ? [
                                  {
                                    label: t('restore'),
                                    icon: (
                                      <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-4 h-4">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h10a5 5 0 010 10H9M3 10l4-4M3 10l4 4" />
                                      </svg>
                                    ),
                                    onClick: () => onRestoreProduct(product),
                                  },
                                  {
                                    separator: true,
                                    label: t('deletePermanently'),
                                    icon: (
                                      <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-4 h-4">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                      </svg>
                                    ),
                                    onClick: () => onDeleteProduct(product),
                                    danger: true,
                                  },
                                ] : [
                                  // ── View ────────────────────────────────────
                                  {
                                    label: t('testFunnel'),
                                    icon: (
                                      <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-4 h-4">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 3.104v5.714a2.25 2.25 0 01-.659 1.591L5 14.5M9.75 3.104c-.251.023-.501.05-.75.082m.75-.082a24.301 24.301 0 014.5 0m0 0v5.714a2.25 2.25 0 00.659 1.591L19 14.5M14.25 3.104c.251.023.501.05.75.082M5 14.5l-1.43 5.725a1.125 1.125 0 001.09 1.4h14.68a1.125 1.125 0 001.09-1.4L19 14.5" />
                                      </svg>
                                    ),
                                    onClick: () => window.open(`${checkoutPath(product.slug)}?funnel_test=1`, '_blank'),
                                  },
                                  {
                                    label: t('previewRedirect'),
                                    icon: (
                                      <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-4 h-4">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                                      </svg>
                                    ),
                                    onClick: () => onPreviewRedirect(product),
                                    disabled: product.content_delivery_type !== 'redirect',
                                  },
                                  // ── Toggles ──────────────────────────────────
                                  {
                                    separator: true,
                                    label: product.is_listed !== false ? t('hideFromStore') : t('showOnStore'),
                                    icon: product.is_listed !== false ? (
                                      <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-4 h-4">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.878 9.878L3 3m6.878 6.878L21 21" />
                                      </svg>
                                    ) : (
                                      <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-4 h-4">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                                      </svg>
                                    ),
                                    onClick: () => onToggleListed(product.id, product.is_listed !== false),
                                  },
                                  {
                                    label: product.is_featured ? t('removeFeatured') : t('setFeatured'),
                                    icon: (
                                      <svg fill={product.is_featured ? 'currentColor' : 'none'} stroke="currentColor" viewBox="0 0 24 24" className="w-4 h-4">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
                                      </svg>
                                    ),
                                    onClick: () => onToggleFeatured(product.id, product.is_featured),
                                  },
                                  // ── Dev / CRUD ───────────────────────────────
                                  {
                                    separator: true,
                                    label: t('generateEmbedSnippet'),
                                    icon: (
                                      <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-4 h-4">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4" />
                                      </svg>
                                    ),
                                    onClick: () => onGenerateEmbedSnippet(product),
                                  },
                                  {
                                    label: t('generateLoginwallSnippet'),
                                    icon: (
                                      <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-4 h-4">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 11c0-1.66 1.34-3 3-3s3 1.34 3 3v2H6v-2c0-3.31 2.69-6 6-6 1.66 0 3.16.67 4.24 1.76M9 17h6m-3-3v3" />
                                      </svg>
                                    ),
                                    onClick: () => onGenerateLoginwallSnippet(product),
                                  },
                                  {
                                    label: t('generateGatingSnippet'),
                                    icon: (
                                      <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-4 h-4">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 5h16M4 12h10M4 19h7" />
                                      </svg>
                                    ),
                                    onClick: () => onGenerateGatingSnippet(product),
                                  },
                                  {
                                    label: t('duplicate'),
                                    icon: (
                                      <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-4 h-4">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                                      </svg>
                                    ),
                                    onClick: () => onDuplicateProduct(product),
                                  },
                                  // ── Danger zone ──────────────────────────────
                                  {
                                    separator: true,
                                    label: t('delete'),
                                    icon: (
                                      <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-4 h-4">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                      </svg>
                                    ),
                                    onClick: () => onDeleteProduct(product),
                                    danger: true,
                                  },
                                ]}
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-4 py-3 sm:px-6 border-t border-sf-border">
              <div className="flex items-center justify-between">
                <div className="text-sm text-sf-body">
                  {t('showing')} <span className="font-medium">{startIndex}</span> {t('to')} <span className="font-medium">{endIndex}</span> {t('of')} <span className="font-medium">{totalItems}</span> {t('results')}
                </div>
                <Pagination
                  currentPage={currentPage}
                  totalPages={totalPages}
                  onPageChange={onPageChange}
                />
              </div>
            </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={resultsRef}
      role="region"
      aria-label={t('title')}
      tabIndex={-1}
      aria-busy={loading}
      className={`flex flex-col ${loading && products.length > 0 ? 'opacity-50' : ''}`}
    >
      {content}
    </div>
  );
};



export default ProductsTable;
