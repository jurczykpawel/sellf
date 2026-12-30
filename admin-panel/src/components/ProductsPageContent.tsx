'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Product } from '@/types';
import FilterBar from './FilterBar';
import ProductsTable from './ProductsTable';
import { toast } from 'sonner';
import ProductCreationWizard from './ProductFormModal/wizard/ProductCreationWizard';
import type { ProductFormData } from './ProductFormModal/types';
import EmbedSnippetModal from './EmbedSnippetModal';
import LoginwallSnippetModal from './LoginwallSnippetModal';
import GateSnippetModal from './GateSnippetModal';
import ProductRemoveDialog from './ProductRemoveDialog';
import { exportProductsToCsv } from '@/utils/csvExport';
import { validateProductId } from '@/lib/validations/product';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useProducts, type ProductStatusFilter, type SavedProduct } from '@/hooks/useProducts';
import { isRelativeOrHttpUrl } from '@/lib/validations/redirect';
import { duplicateProductDraft, normalizeSlugBase } from '@/lib/product-duplicate';
import { createClient } from '@/lib/supabase/client';
import { ApiError, isExpectedApiError } from '@/lib/api/client';
import { FOREIGN_CONFIG_KEY_ERROR } from '@/lib/content-items';
import { useStoredRecord } from '@/hooks/useStoredRecord';
import RecordLoadingOverlay from './ui/RecordLoadingOverlay';

/** Addresses already used by copies of this product, so the duplicate starts with a free one. */
async function takenCopySlugs(slug: string): Promise<Set<string>> {
  try {
    const { data } = await (await createClient()).from('products').select('slug').like('slug', `${normalizeSlugBase(slug).slice(0, 60)}%`);
    return new Set((data ?? []).map((row: { slug: string }) => row.slug));
  } catch {
    // The copy still opens; the form reports a taken address when it is saved.
    return new Set();
  }
}

// Server-side failures carry English text; show the localized fallback instead.
const isServerError = (err: unknown): boolean => err instanceof ApiError && err.status >= 500;
// API validation messages are English and generic; the form shows the exact field instead.
// A taken slug (409) also belongs to a field, so it reads the same way.
const isValidationError = (err: unknown): boolean => err instanceof ApiError && (err.status === 400 || !!err.details?.slug);
// Refusals the API marks with `error.details.code`, worded in the panel language instead of the API's English.
const REFUSAL_MESSAGE_KEYS: Record<string, string> = {
  bundle_archived: 'bundleArchivedError',
  product_archived: 'productArchivedError',
  sessions_reserved: 'sessionsReservedError',
};
const refusalMessageKey = (err: unknown): string | undefined => {
  if (!(err instanceof ApiError)) return undefined;
  // A material stored with another type's settings: the generic "check the fields" points at nothing visible.
  if (err.details?._errors?.some(message => message.includes(FOREIGN_CONFIG_KEY_ERROR))) return 'contentKeysError';
  if (err.details?._errors?.some(message => message.includes('bump_sales_mode_mismatch'))) return 'salesModeMismatch';
  if (err.details?.reason?.includes('stale_product')) return 'staleProductError';
  return REFUSAL_MESSAGE_KEYS[err.details?.code?.[0] ?? ''];
};
// Query parameters that only drive the product editor; a closed editor leaves none behind.
const EDITOR_PARAMS = ['open', 'section', 'tutorial'];

interface ProductsPageContentProps {
  hasLicenseIssuance?: boolean;
}

const ProductsPageContent: React.FC<ProductsPageContentProps> = ({ hasLicenseIssuance }) => {
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const t = useTranslations('admin.products');
  const locale = useLocale();
  const searchParams = useSearchParams();
  // Replace, not push: closing the editor adds no history entry, and a refresh no longer reopens it.
  const clearEditorParams = useCallback(() => {
    const url = new URL(window.location.href);
    if (!EDITOR_PARAMS.some(param => url.searchParams.has(param))) return;
    EDITOR_PARAMS.forEach(param => url.searchParams.delete(param));
    window.history.replaceState(null, '', url);
  }, []);
  const productPath = (productSlug: string) => `/p/${productSlug}`;
  const checkoutPath = (productSlug: string) => `/checkout/${productSlug}`;

  // State for modals
  const [productToRemove, setProductToRemove] = useState<{ product: Product; mode: 'remove' | 'permanent' } | null>(null);
  const [showExportConfirmation, setShowExportConfirmation] = useState(false);
  const [showProductForm, setShowProductForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  // True when the wizard was opened via the "New bundle" entry (new products only).
  const [newAsBundle, setNewAsBundle] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // Set synchronously: two clicks before a re-render both see submitting === false.
  const saveInFlight = useRef(false);
  const [showEmbedSnippet, setShowEmbedSnippet] = useState(false);
  const [showLoginwallSnippet, setShowLoginwallSnippet] = useState(false);
  const [showGatingSnippet, setShowGatingSnippet] = useState(false);
  const [productForCodeGeneration, setProductForCodeGeneration] = useState<Product | null>(null);

  // State for pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [limit] = useState(10);

  // State for filtering and sorting
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<ProductStatusFilter>('all');
  const [sortBy, setSortBy] = useState('created_at');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  // Use the v1 API products hook
  const {
    products,
    loading,
    error,
    pagination,
    fetchProducts,
    createProduct,
    updateProduct,
    restoreProduct,
    toggleStatus,
    toggleFeatured,
    toggleListed,
  } = useProducts({
    page: currentPage,
    limit,
    search: debouncedSearchTerm,
    status: statusFilter,
    sortBy,
    sortOrder,
  });

  const handleSort = (column: string) => {
    if (sortBy === column) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(column);
      setSortOrder('asc');
    }
  };

  // Debounce search term to avoid excessive API calls
  useEffect(() => {
    const timerId = setTimeout(() => {
      setDebouncedSearchTerm(searchTerm);
    }, 300);

    return () => {
      clearTimeout(timerId);
    };
  }, [searchTerm]);

  // Fetch products when dependencies change
  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);

  // The wizard always starts from the stored product, never from a list-row copy.
  const storedProduct = useStoredRecord<Product>('products');
  const { load: loadStoredProduct, cancel: cancelStoredProduct } = storedProduct;
  const openStoredProduct = useCallback(async (id: string, asDuplicate = false) => {
    try {
      const product = await loadStoredProduct(id);
      if (!product) return;
      setEditingProduct(asDuplicate ? duplicateProductDraft(product, '[COPY] ', await takenCopySlugs(product.slug), locale.startsWith('pl') ? '-kopia' : '-copy') : product);
      setNewAsBundle(false);
      setShowProductForm(true);
    } catch (err) {
      if (isExpectedApiError(err)) return;
      // A link to a deleted product (404) or a mangled id (400) will not load on retry either.
      const missing = err instanceof ApiError && (err.status === 404 || err.code === 'INVALID_INPUT');
      toast.error(t(missing ? 'notFoundError' : 'loadError'));
      clearEditorParams();
    }
  }, [loadStoredProduct, t, clearEditorParams, locale]);

  const openParam = searchParams.get('open');
  useEffect(() => {
    if (!openParam || openParam === 'new') return;
    if (!validateProductId(openParam).isValid) {
      toast.error(t('notFoundError'));
      clearEditorParams();
      return;
    }
    void openStoredProduct(openParam);
    return cancelStoredProduct;
  }, [openParam, openStoredProduct, cancelStoredProduct, t, clearEditorParams]);
  const [previousOpenParam, setPreviousOpenParam] = useState<string | null>(null);
  if (previousOpenParam !== openParam) {
    setPreviousOpenParam(openParam);
    if (openParam === 'new') {
      cancelStoredProduct();
      setShowProductForm(true);
      setEditingProduct(null);
    }
  }

  // Runs after the closed editor's own focus return (passive cleanups run first): its product row, else the heading.
  const focusAfterClose = useRef<string | null>(null);
  useEffect(() => {
    const productId = focusAfterClose.current;
    if (showProductForm || !productId) return;
    focusAfterClose.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    (document.getElementById(`product-edit-${productId}`) ?? headingRef.current)?.focus();
  }, [showProductForm]);

  // Closing after Cancel or a saved edit alike: no ?open= left to reopen it on refresh, focus back on the page.
  const closeEditor = () => {
    // Opened from a link, the editor had no control to return focus to.
    if (editingProduct?.id && !storedProduct.opener) focusAfterClose.current = editingProduct.id;
    setShowProductForm(false);
    setEditingProduct(null);
    setNewAsBundle(false);
    clearEditorParams();
  };

  // A save that left categories, tags or the OTO offer unwritten is not reported as a success.
  const announceSaved = (saved: SavedProduct, success: string, name: string) => {
    if (saved._warnings?.length) toast.warning(t('savedWithWarnings', { name }));
    else toast.success(success);
  };

  // CRUD Handlers
  const handleCreateProduct = async (formData: ProductFormData) => {
    setSubmitting(true);
    try {
      // Use the v1 API hook to create the product (OTO is handled inside the hook)
      const saved = await createProduct(formData);

      setShowProductForm(false);
      clearEditorParams();
      // Not awaited: a slow list read must not keep the next wizard locked as submitting.
      void fetchProducts();
      announceSaved(saved, t('createSuccess', { name: formData.name }), formData.name);
      setTimeout(() => {
        addButtonRef.current?.focus();
      }, 0);
    } catch (err) {
      const refusal = refusalMessageKey(err);
      toast.error(refusal ? t(refusal) : isValidationError(err) ? t('validationFailed') : err instanceof Error && !isServerError(err) ? err.message : t('createError'));
      return Promise.reject(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateProduct = async (formData: ProductFormData) => {
    if (!editingProduct) return Promise.reject(new Error('No product selected for editing'));
    setSubmitting(true);
    try {
      // Use the v1 API hook to update the product (OTO is handled inside the hook)
      const saved = await updateProduct(editingProduct.id, { ...formData, expected_updated_at: editingProduct.updated_at });

      closeEditor();
      void fetchProducts();
      announceSaved(saved, t('updateSuccess', { name: formData.name }), formData.name);
    } catch (err) {
      const refusal = refusalMessageKey(err);
      // Unsaved work is at stake, and the text says how to keep it: longer than the usual 4 seconds.
      if (refusal === 'staleProductError') toast.error(t(refusal), { duration: 20_000 });
      else toast.error(refusal ? t(refusal) : isValidationError(err) ? t('validationFailed') : err instanceof Error && !isServerError(err) ? err.message : t('updateError'));
      return Promise.reject(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleProductSubmit = async (formData: ProductFormData) => {
    if (saveInFlight.current) return;
    saveInFlight.current = true;
    try {
      return await (editingProduct && editingProduct.id ? handleUpdateProduct(formData) : handleCreateProduct(formData));
    } finally {
      saveInFlight.current = false;
    }
  };

  const handleRemoved = async (outcome: 'archived' | 'deleted') => {
    if (!productToRemove) return;
    const productName = productToRemove.product.name;
    setProductToRemove(null);
    await fetchProducts();
    toast.success(outcome === 'archived' ? t('archiveSuccess', { name: productName }) : t('deleteSuccess', { name: productName }));
  };

  const handleRestoreProduct = async (product: Product) => {
    try {
      await restoreProduct(product.id);
      await fetchProducts();
      toast.success(t('restoreSuccess', { name: product.name }));
    } catch (err) {
      const blocked = err instanceof ApiError && err.details?.code?.[0] === 'bundle_components_archived';
      toast.error(blocked ? t('restoreBlockedComponents', { names: err.details?.components?.[0] ?? '' }) : t('restoreError'));
    }
  };

  // UI Handlers
  const handleEditProduct = (product: Product) => { void openStoredProduct(product.id); };

  const handleDuplicateProduct = (product: Product) => { void openStoredProduct(product.id, true); };

  const handlePreviewProduct = (product: Product) => {
    window.open(`${productPath(product.slug)}?preview=1`, '_blank');
  };

  const handlePreviewRedirect = (product: Product) => {
    const redirectUrl = product.content_config?.redirect_url;
    if (product.content_delivery_type === 'redirect' && redirectUrl && isRelativeOrHttpUrl(redirectUrl)) {
      window.open(redirectUrl, '_blank');
    } else {
      toast.warning(t('noRedirectUrl'));
    }
  };

  const handleGenerateEmbedSnippet = (product: Product) => {
    setProductForCodeGeneration(product);
    setShowEmbedSnippet(true);
  };

  const handleGenerateLoginwallSnippet = (product: Product) => {
    setProductForCodeGeneration(product);
    setShowLoginwallSnippet(true);
  };

  const handleGenerateGatingSnippet = (product: Product) => {
    setProductForCodeGeneration(product);
    setShowGatingSnippet(true);
  };

  const handleDeleteProductClick = (product: Product) => {
    setProductToRemove({ product, mode: product.archived_at ? 'permanent' : 'remove' });
  };

  const handleToggleStatus = async (productId: string, currentStatus: boolean) => {
    try {
      // Use the v1 API hook to toggle status
      await toggleStatus(productId, currentStatus);

      // Refetch to get updated data
      await fetchProducts();

      toast.success(!currentStatus ? t('statusActivated') : t('statusDeactivated'));
    } catch {
      toast.error(t('statusToggleError'));
    }
  };

  const handleToggleFeatured = async (productId: string, currentFeatured: boolean) => {
    try {
      // Use the v1 API hook to toggle featured status
      await toggleFeatured(productId, currentFeatured);

      // Refetch to get updated data
      await fetchProducts();

      toast.success(!currentFeatured ? t('featuredEnabled') : t('featuredDisabled'));
    } catch {
      toast.error(t('featuredToggleError'));
    }
  };

  const handleToggleListed = async (productId: string, currentListed: boolean) => {
    try {
      await toggleListed(productId, currentListed);
      await fetchProducts();
      toast.success(!currentListed ? t('listedEnabled') : t('listedDisabled'));
    } catch {
      toast.error(t('listedToggleError'));
    }
  };

  const handleAddNewProduct = () => {
    cancelStoredProduct();
    setEditingProduct(null);
    setNewAsBundle(false);
    setShowProductForm(true);
  };

  const handleAddNewBundle = () => {
    cancelStoredProduct();
    setEditingProduct(null);
    setNewAsBundle(true);
    setShowProductForm(true);
  };

  const handleSearchChange = (newSearchTerm: string) => {
    setSearchTerm(newSearchTerm);
    setCurrentPage(1);
  };

  const handleStatusFilterChange = (status: string) => {
    setStatusFilter(status as ProductStatusFilter);
    setCurrentPage(1);
  };

  const handlePageChange = (page: number) => {
    setCurrentPage(page);
  };

  const handleExportCsv = useCallback(() => {
    if (products.length === 0) {
      toast.warning(t('noProductsToExport'));
      return;
    }
    setShowExportConfirmation(true);
  }, [products, t]);

  const confirmExport = () => {
    const filename = `products_${new Date().toISOString().split('T')[0]}.csv`;
    exportProductsToCsv(products, filename);
    setShowExportConfirmation(false);
    toast.success(t('exportSuccess', { count: products.length }));
  };

  return (
    <div className="space-y-6">
      <h1 ref={headingRef} tabIndex={-1} className="text-[40px] font-[800] text-sf-heading tracking-[-0.03em] leading-[1.1]">{t('title')}</h1>
      <FilterBar
        searchTerm={searchTerm}
        onSearchChange={handleSearchChange}
        statusFilter={statusFilter}
        onStatusFilterChange={handleStatusFilterChange}
        onAddProduct={handleAddNewProduct}
        onAddBundle={handleAddNewBundle}
        onExport={handleExportCsv}
        onRefresh={fetchProducts}
        addButtonRef={addButtonRef}
      />
      <ProductsTable
        products={products}
        loading={loading}
        error={error}
        productPath={productPath}
        checkoutPath={checkoutPath}
        onEditProduct={handleEditProduct}
        onDuplicateProduct={handleDuplicateProduct}
        onDeleteProduct={handleDeleteProductClick}
        onRestoreProduct={handleRestoreProduct}
        onPreviewProduct={handlePreviewProduct}
        onPreviewRedirect={handlePreviewRedirect}
        onGenerateEmbedSnippet={handleGenerateEmbedSnippet}
        onGenerateLoginwallSnippet={handleGenerateLoginwallSnippet}
        onGenerateGatingSnippet={handleGenerateGatingSnippet}
        onToggleStatus={handleToggleStatus}
        onToggleFeatured={handleToggleFeatured}
        onToggleListed={handleToggleListed}
        currentPage={pagination.currentPage}
        totalPages={pagination.totalPages}
        totalItems={pagination.totalItems}
        onPageChange={handlePageChange}
        limit={limit}
        sortBy={sortBy}
        sortOrder={sortOrder}
        onSort={handleSort}
      />

      {showProductForm && (
        <ProductCreationWizard
          isOpen={showProductForm}
          tutorial={searchParams.get('tutorial') ?? undefined}
          initialFormSection={searchParams.get('section') === 'sales' ? 'sales' : searchParams.get('section') === 'cart' ? 'cart' : undefined}
          onClose={() => {
            // A save in flight closes the wizard itself once it is confirmed.
            if (submitting) return;
            closeEditor();
          }}
          onSubmit={handleProductSubmit}
          product={editingProduct}
          isSubmitting={submitting}
          error={null}
          hasLicenseIssuance={hasLicenseIssuance}
          defaultIsBundle={newAsBundle}
          returnFocusTo={editingProduct ? storedProduct.opener : undefined}
        />
      )}

      {storedProduct.loadingId && <RecordLoadingOverlay onCancel={cancelStoredProduct} />}

      {productToRemove && (
        <ProductRemoveDialog
          product={productToRemove.product}
          mode={productToRemove.mode}
          onClose={() => setProductToRemove(null)}
          onDone={handleRemoved}
        />
      )}

      {showExportConfirmation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 backdrop-blur-sm">
          <div
            className="bg-sf-base p-6 w-full max-w-md"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-bold text-sf-heading">{t('confirmExport')}</h3>
            <p className="mt-2 text-sm text-sf-body">
              {t('exportConfirmMessage', { count: products.length })}
            </p>
            <div className="mt-6 flex justify-end space-x-3">
              <button
                onClick={() => setShowExportConfirmation(false)}
                className="px-4 py-2 text-sm font-medium text-sf-body bg-sf-base border-2 border-sf-border-medium hover:bg-sf-hover focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-sf-accent"
              >
                {t('cancel')}
              </button>
              <button
                onClick={confirmExport}
                className="px-4 py-2 text-sm font-medium text-white bg-sf-accent-bg border border-transparent hover:bg-sf-accent-hover focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-sf-accent"
              >
                {t('export')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showEmbedSnippet && productForCodeGeneration && (
        <EmbedSnippetModal
          isOpen={showEmbedSnippet}
          onClose={() => {
            setShowEmbedSnippet(false);
            setProductForCodeGeneration(null);
          }}
          product={productForCodeGeneration}
        />
      )}

      {showLoginwallSnippet && productForCodeGeneration && (
        <LoginwallSnippetModal
          isOpen={showLoginwallSnippet}
          onClose={() => {
            setShowLoginwallSnippet(false);
            setProductForCodeGeneration(null);
          }}
          product={productForCodeGeneration}
        />
      )}

      {showGatingSnippet && productForCodeGeneration && (
        <GateSnippetModal
          isOpen={showGatingSnippet}
          onClose={() => {
            setShowGatingSnippet(false);
            setProductForCodeGeneration(null);
          }}
          product={productForCodeGeneration}
        />
      )}
    </div>
  );
};

export default ProductsPageContent;
