'use client';


import { useState, useEffect, useCallback, useRef, useSyncExternalStore } from 'react';
import { useLocale } from 'next-intl';
import { Product } from '@/types';
import { mergedRenewal } from '@/lib/api/dto/product';
import { salePriceTooHigh, validateWholeAmounts } from '@/lib/validations/product';
import { eventSessionsSchema, isEventCompatible } from '@/lib/events/schema';
import { parseCheckoutProfile } from '@/lib/checkout-modules/profile';
import { parseMoneyInput } from '@/lib/currency/parse-money-input';
import { ProductContentConfig } from '@/types';
import { fieldErrors as courseFieldErrors, serverCourseErrors, type CourseFieldError } from '@/lib/course/editor';
import { hasCourseLayout, validateCourse, type CourseErrors } from '@/lib/course/schema';
import { marketingFieldsSchema } from '@/lib/validations/product-marketing';
import { getIconEmoji } from '@/utils/themeUtils';
import { getCategories, Category } from '@/lib/actions/categories';
import { getTags, Tag } from '@/lib/actions/tags';
import { readProductDefaults } from '@/lib/api/dashboard-reads';
import type { TaxMode } from '@/lib/actions/shop-config';
import { parseVideoUrl, isTrustedVideoPlatform } from '@/lib/videoUtils';
import { getVideoValidationMessage } from '@/lib/playerstack';
import { isTrustedDownloadUrl } from '@/lib/trustedDownloadProviders';
import { useConfig } from '@/components/providers/config-provider';
import { CONTENT_URL_KEY, MAX_CONTENT_URL_LENGTH, isHttpsUrl, isUrlContentType, pickConfig } from '@/lib/content-items';
import type { UrlContentType } from '@/lib/content-items';
import { createClient } from '@/lib/supabase/client';
import { api, ApiError } from '@/lib/api/client';
import { fetchAllProductsForDropdown } from '@/hooks/useProducts';
import type { EmbeddedTaxonomy } from '@/lib/api/embed';
import { storedSourceId } from '@/lib/product-duplicate';
import {
  ProductFormData,
  OtoState,
  UrlValidation,
  initialFormData,
  initialOtoState,
} from '../types';
import { collectRequiredFieldErrors, collectStep1FieldErrors, serverFieldErrors } from '@/components/ProductFormModal/hooks/required-fields';
import { inferProductTypeFromForm } from '@/lib/product-defaults';
import { resolveSubmitVatFields } from '../submit-vat';
import { managedFormProblem } from '../sales-mode';
import { MANAGED_PAYMENTS_UI_ENABLED } from '@/lib/orders/payment-mode';
import { getSalesModeSettings } from '@/lib/actions/sales-mode';
import { toLatinLetters } from '@/lib/utils/latin-letters';

interface WaitlistWarning {
  show: boolean;
  productsCount: number;
}

interface UseProductFormProps {
  product?: Product | null;
  isOpen: boolean;
  onSubmit: (formData: ProductFormData) => Promise<void>;
  /** Seed a brand-new product as a bundle (ignored when editing an existing product). */
  defaultIsBundle?: boolean;
}

/** Materials stored with another type's settings are cleaned on save; the server refuses them. */
function withoutForeignConfigKeys(config: ProductFormData['content_config']): ProductFormData['content_config'] {
  const items = (config as ProductContentConfig).content_items;
  if (!items) return config;
  return { ...config, content_items: items.map(item => ({ ...item, config: pickConfig(item.type, item.config ?? {}) })) };
}

export function useProductForm({ product, isOpen, onSubmit, defaultIsBundle }: UseProductFormProps) {
  const { trustedDownloadDomains } = useConfig();
  const locale = useLocale();
  const [formData, setFormData] = useState<ProductFormData>(initialFormData);
  const [priceDisplayValue, setPriceDisplayValue] = useState<string>('');
  const [salePriceDisplayValue, setSalePriceDisplayValue] = useState<string>('');
  const [slugModified, setSlugModified] = useState(false);
  const currentDomain = useSyncExternalStore(
    () => () => {},
    () => window.location.origin.replace(/\/\/admin\./, '//'),
    () => '',
  );
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Validation errors for required fields
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // Counts refused saves, so the form shows the first error again even when the error map is unchanged.
  const [rejectedSaves, setRejectedSaves] = useState(0);
  const rejectSave = useCallback((errors: Record<string, string>) => {
    setFieldErrors(errors);
    setRejectedSaves(count => count + 1);
  }, []);

  const [courseErrors, setCourseErrors] = useState<CourseFieldError[]>([]);
  const rejectCourse = useCallback((config: ProductFormData['content_config'], errors: CourseErrors) => {
    setCourseErrors(courseFieldErrors(config, errors));
    rejectSave({ content_url: 'invalid' });
  }, [rejectSave]);

  // Products list for OTO selection
  const [products, setProducts] = useState<Product[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(false);

  // Categories management
  const [allCategories, setAllCategories] = useState<Category[]>([]);
  const [loadingCategories, setLoadingCategories] = useState(false);

  // Tags management
  const [allTags, setAllTags] = useState<Tag[]>([]);
  const [loadingTags, setLoadingTags] = useState(false);

  // Default currency from shop config
  const [defaultCurrency, setDefaultCurrency] = useState<string>('USD');
  const defaultCurrencyRef = useRef('USD');

  // Omnibus Directive global setting
  const [omnibusEnabled, setOmnibusEnabled] = useState<boolean>(true);

  // Shop-level default VAT rate (from shop_config.tax_rate, stored as decimal e.g. 0.23)
  const [shopDefaultVatRate, setShopDefaultVatRate] = useState<number | null>(null);

  // Tax mode from shop config
  const [taxMode, setTaxMode] = useState<TaxMode>('local');

  // The shop switch for Managed Payments; false keeps the mode choice hidden.
  const [managedEnabled, setManagedEnabled] = useState(false);

  // Whether the async readProductDefaults() fetch (below) has settled at least
  // once for this modal-open session. formData.vat_rate is seeded from that
  // fetch for new products, and taxMode/shopDefaultVatRate feed required-
  // field validation (collectVatErrors) directly. Advancing/submitting the
  // wizard before this settles can act on stale defaults (taxMode defaults
  // to 'local', vat_rate to null) — the wizard footer disables "Dalej" /
  // "Publikuj" while this is false, and handleSubmit below early-returns as
  // a second guard (e.g. against Enter-key form submission).
  const [shopConfigLoaded, setShopConfigLoaded] = useState(false);
  // Relations of a stored product read separately (OTO offer, bundle components). Saving waits
  // for them: a save before they arrive would send their empty defaults and wipe the stored ones.
  const [storedDataState, setStoredDataState] = useState<'loading' | 'ready' | 'failed'>('ready');
  // 0 = first read of this form session; each "Try again" bumps it.
  const [storedReadAttempt, setStoredReadAttempt] = useState(0);

  // OTO (One-Time Offer) state
  const [oto, setOto] = useState<OtoState>(initialOtoState);

  const [pristineForm, setPristineForm] = useState<ProductFormData>(initialFormData);
  const [pristineOto, setPristineOto] = useState<OtoState>(initialOtoState);
  const initializeForm = useCallback((value: React.SetStateAction<ProductFormData>) => {
    setFormData(value);
    setPristineForm(value);
  }, []);
  // The count is stored by the system, so a reset changes the saved value and the form's baseline together.
  const productId = product?.id;
  const resetSaleCounter = useCallback(async (): Promise<boolean> => {
    if (!productId) return false;
    try {
      // Through the API client, so an expired session refreshes or announces itself like every other panel call.
      await api.postInternal(`admin/products/${productId}/sale-counter`);
      const zero = (prev: ProductFormData) => ({ ...prev, sale_quantity_sold: 0 });
      setFormData(zero);
      setPristineForm(zero);
      return true;
    } catch {
      return false;
    }
  }, [productId]);
  const initializeOto = useCallback((value: React.SetStateAction<OtoState>) => {
    setOto(value);
    setPristineOto(value);
  }, []);
  const isDirty = Object.keys(formData).some(key => {
    const field = key as keyof ProductFormData;
    return JSON.stringify(formData[field]) !== JSON.stringify(pristineForm[field]);
  }) || JSON.stringify(oto) !== JSON.stringify(pristineOto)
    || !!parseMoneyInput(priceDisplayValue, formData.currency, locale).error
    || !!parseMoneyInput(salePriceDisplayValue, formData.currency, locale).error;

  // URL validation state - maps content item index to validation status
  const [urlValidationOverrides, setUrlValidation] = useState<Record<number, UrlValidation>>({});

  // Waitlist warning state
  const [waitlistWarning, setWaitlistWarning] = useState<WaitlistWarning>({ show: false, productsCount: 0 });
  const [pendingSubmitData, setPendingSubmitData] = useState<ProductFormData | null>(null);

  // Waitlist webhook availability (for disabling checkbox)
  const [hasWaitlistWebhook, setHasWaitlistWebhook] = useState<boolean | null>(null);

  // Fetch categories, default currency, and omnibus setting
  useEffect(() => {
    let active = true;
    if (isOpen) {
      // Fetch all categories
      const fetchCats = async () => {
        try {
          const result = await getCategories();
          if (result.success && result.data) {
            setAllCategories(result.data);
          }
        } catch (err) {
          console.error('Failed to fetch categories', err);
        } finally {
          setLoadingCategories(false);
        }
      };
      fetchCats();

      // Fetch all tags
      const fetchTags = async () => {
        try {
          const result = await getTags();
          if (result.success && result.data) {
            setAllTags(result.data);
          }
        } catch (err) {
          console.error('Failed to fetch tags', err);
        } finally {
          setLoadingTags(false);
        }
      };
      fetchTags();

      // Shop defaults as a GET: a server action here waited behind the page's other queued actions.
      readProductDefaults().then(config => {
        if (!active) return;
        if (config) {
          // Default currency for new products
          if (!product) {
            const previousDefaultCurrency = defaultCurrencyRef.current;
            defaultCurrencyRef.current = config.default_currency || 'USD';
            setDefaultCurrency(defaultCurrencyRef.current);
            initializeForm(prev => ({
              ...prev,
              currency: prev.currency === previousDefaultCurrency ? config.default_currency || 'USD' : prev.currency,
              vat_rate: prev.vat_rate ?? (config.tax_rate != null ? Math.round(config.tax_rate * 100) : null),
            }));
            // New products inherit the shop's VAT-exempt status (and its default
            // exemption note, if set) as the default.
            if (config.is_vat_exempt) {
              initializeForm(prev => ({
                ...prev,
                vat_exempt: true,
                vat_exempt_note: config.vat_exempt_note ?? prev.vat_exempt_note,
              }));
            }
          }
          setOmnibusEnabled(config.omnibus_enabled);
          // tax_rate is stored as decimal (0.23 = 23%)
          setShopDefaultVatRate(config.tax_rate ?? null);
          setTaxMode((config.tax_mode as TaxMode) || 'local');
        }
      }).catch(err => {
        console.error('Failed to fetch shop config', err);
      }).finally(() => {
        if (active) setShopConfigLoaded(true);
      });

      if (MANAGED_PAYMENTS_UI_ENABLED) {
        getSalesModeSettings().then(({ data }) => {
          if (!active || !data) return;
          setManagedEnabled(data.managed_payments_enabled);
          // The shop's default only suggests the mode of a brand-new product; a duplicate keeps its own.
          if (!product && data.managed_payments_enabled && data.default_sales_mode === 'managed') {
            initializeForm(prev => ({ ...prev, sales_mode: 'managed' }));
          }
        }).catch(err => console.error('Failed to fetch payment mode settings', err));
      }

      // Fetch waitlist webhook availability
      (async () => {
        try {
          const supabase = await createClient();
          const { data, error } = await supabase.rpc('check_waitlist_config');
          if (!error && data) {
            setHasWaitlistWebhook(data.has_webhook);
          }
        } catch (err) {
          console.error('Failed to fetch waitlist config', err);
        }
      })();
    }
    return () => { active = false; };
  }, [isOpen, product, initializeForm]);

  const [formSession, setFormSession] = useState<{ isOpen: boolean; productId?: string } | null>(null);
  if (!formSession || formSession.isOpen !== isOpen || formSession.productId !== storedSourceId(product)) {
    setFormSession({ isOpen, productId: storedSourceId(product) });
    if (isOpen) {
      initializeOto(initialOtoState);
      setShopConfigLoaded(false);
      setLoadingCategories(true);
      setLoadingTags(true);
      setLoadingProducts(true);
      setUrlValidation({});
      setStoredDataState(storedSourceId(product) ? 'loading' : 'ready');
      setStoredReadAttempt(0);
      if (product) {
        // For existing products. ux_product_type is form-only state — derive it
        // from the loaded fields so the radio reflects the product's true shape.
        const derivedUxType = inferProductTypeFromForm({
          checkout_template: (product as Product & { checkout_template?: string }).checkout_template ?? 'default',
          product_type: product.product_type ?? 'one_time',
          allow_custom_price: product.allow_custom_price ?? false,
          price: product.price,
        });
        initializeForm({
          name: product.name,
          slug: product.slug,
          description: product.description ?? '',
          long_description: product.long_description || '',
          marketing_fields: product.marketing_fields ?? initialFormData.marketing_fields,
          price: product.price,
          currency: product.currency || 'USD',
          is_active: product.is_active,
          is_featured: product.is_featured || false,
          is_listed: product.is_listed !== false,
          is_bundle: product.is_bundle ?? false,
          // Loaded asynchronously below for existing bundles
          bundleItemIds: [],
          icon: product.icon || getIconEmoji('rocket'),
          image_url: product.image_url || null,
          preview_video_url: product.preview_video_url || null,
          preview_video_config: (product as Product & { preview_video_config?: Record<string, boolean> | null }).preview_video_config || null,
          available_from: product.available_from || '',
          available_until: product.available_until || '',
          auto_grant_duration_days: product.auto_grant_duration_days || null,
          renewalPriceCurrency: product.currency,
          renewal_enabled: product.renewal_enabled ?? false,
          renewal_price: product.renewal_price ?? null,
          renewal_duration_days: product.renewal_duration_days ?? null,
          renewal_after_sale: product.renewal_after_sale ?? false,
          content_delivery_type: product.content_delivery_type || 'content',
          content_config: product.content_config || { content_items: [] },
          success_redirect_url: product.success_redirect_url || '',
          pass_params_to_redirect: product.pass_params_to_redirect || false,
          // GET /api/v1/products/:id embeds the assigned categories and tags; a duplicate carries the original's.
          categories: (product as Product & { categories?: EmbeddedTaxonomy[] }).categories?.map(c => c.id) ?? [],
          tags: (product as Product & { tags?: EmbeddedTaxonomy[] }).tags?.map(tag => tag.id) ?? [],
          omnibus_exempt: product.omnibus_exempt || false,
          sale_price: product.sale_price || null,
          sale_price_until: product.sale_price_until || null,
          sale_quantity_limit: product.sale_quantity_limit || null,
          sale_quantity_sold: product.sale_quantity_sold || 0,
          is_refundable: (product as Product & { is_refundable?: boolean }).is_refundable || false,
          refund_period_days: (product as Product & { refund_period_days?: number | null }).refund_period_days || null,
          // Waitlist settings
          enable_waitlist: product.enable_waitlist || false,
          // VAT/Tax
          vat_rate: product.vat_rate ?? null,
          price_includes_vat: product.price_includes_vat ?? true,
          vat_exempt: product.vat_exempt ?? false,
          vat_exempt_note: product.vat_exempt_note ?? null,
          // Pay What You Want / Custom Pricing
          allow_custom_price: product.allow_custom_price || false,
          custom_price_min: product.custom_price_min ?? 5.00,
          show_price_presets: product.show_price_presets !== false, // default true
          custom_price_presets: Array.isArray(product.custom_price_presets) ? product.custom_price_presets : [5, 10, 25],
          // Embed checkout
          embed_enabled: product.embed_enabled ?? false,
          lead_consent_required: product.lead_consent_required ?? initialFormData.lead_consent_required,
          lead_consent_version: product.lead_consent_version ?? initialFormData.lead_consent_version,
          lead_consent_text_pl: product.lead_consent_text_pl ?? initialFormData.lead_consent_text_pl,
          lead_consent_text_en: product.lead_consent_text_en ?? initialFormData.lead_consent_text_en,
          delivery_consent_required: product.delivery_consent_required ?? false,
          delivery_consent_text_pl: product.delivery_consent_text_pl || initialFormData.delivery_consent_text_pl,
          delivery_consent_text_en: product.delivery_consent_text_en || initialFormData.delivery_consent_text_en,
          // License keys
          issue_license_on_purchase: product.issue_license_on_purchase ?? false,
          license_tier: product.license_tier ?? null,
          license_duration_days: product.license_duration_days ?? null,
          // Subscription (Phase 4)
          product_type: product.product_type ?? 'one_time',
          billing_interval: product.billing_interval ?? null,
          billing_interval_count: product.billing_interval_count ?? null,
          recurring_price: product.recurring_price ?? null,
          trial_days: product.trial_days ?? null,
          payment_grace_days: product.payment_grace_days ?? 14,
          // Checkout template + custom fields (Phase 3 — checkout templates feat)
          checkout_template: (product as Product & { checkout_template?: string }).checkout_template ?? 'default',
          checkout_profile: product.checkout_profile ?? null,
          sales_mode: product.sales_mode === 'managed' ? 'managed' : 'direct',
          stripe_tax_code: product.stripe_tax_code ?? null,
          event_mode: product.event_mode ?? false,
          allow_repeat_purchase: product.allow_repeat_purchase ?? false,
          sessions: product.sessions ?? [],
          custom_checkout_fields: Array.isArray((product as Product & { custom_checkout_fields?: unknown }).custom_checkout_fields)
            ? (product.custom_checkout_fields as ProductFormData['custom_checkout_fields'])
            : [],
          ux_product_type: derivedUxType,
        });

        // Set display value for price
        setPriceDisplayValue(product.price.toString().replace('.', ','));
        setSalePriceDisplayValue(product.sale_price ? product.sale_price.toString().replace('.', ',') : '');
        setSlugModified(true);
      } else {
        // For new products — copy shop default VAT rate so it's explicit per product
        initializeForm({
          ...initialFormData,
          currency: defaultCurrency,
          icon: getIconEmoji('rocket'),
          vat_rate: shopDefaultVatRate != null ? Math.round(shopDefaultVatRate * 100) : null,
          // Seed bundle mode when the seller opened the "new bundle" entry point.
          is_bundle: defaultIsBundle ?? false,
        });
        setPriceDisplayValue('');
        setSalePriceDisplayValue('');
        setSlugModified(false);
        initializeOto(initialOtoState);
      }
    }
  }

  // Reads already completed for the open product: a retry repeats only the failed ones, so it
  // never overwrites what the seller has edited since.
  const storedReads = useRef<{ productId?: string; bundle: boolean; oto: boolean }>({ bundle: false, oto: false });
  const retryStoredData = useCallback(() => {
    setStoredDataState('loading');
    setStoredReadAttempt(attempt => attempt + 1);
  }, []);

  useEffect(() => {
    // A new product has nothing stored to fetch; a duplicate reads the original's relations.
    const productId = storedSourceId(product);
    if (!isOpen || !productId) return;
    let active = true;
    if (storedReadAttempt === 0 || storedReads.current.productId !== productId) {
      storedReads.current = { productId, bundle: false, oto: false };
    }
    const done = storedReads.current;

    const readBundleItems = async (): Promise<void> => {
      if (done.bundle) return;
      if (!product?.is_bundle) { done.bundle = true; return; }
      const supabase = await createClient();
      const { data, error } = await supabase
        .from('bundle_items')
        .select('component_product_id, display_order')
        .eq('bundle_product_id', productId)
        .order('display_order');
      if (error || !data) throw new Error('Failed to fetch bundle components');
      if (!active) return;
      initializeForm(prev => ({
        ...prev,
        bundleItemIds: data.map((r: { component_product_id: string }) => r.component_product_id),
      }));
      done.bundle = true;
    };

    const readOto = async (): Promise<void> => {
      if (done.oto) return;
      const data = await api.getCustom<{
        has_oto: boolean;
        oto_product_id?: string;
        discount_type?: 'percentage' | 'fixed';
        discount_value?: number;
        duration_minutes?: number;
        downsell_product_id?: string | null;
        downsell_discount_type?: 'percentage' | 'fixed' | null;
        downsell_discount_value?: number | null;
        downsell_duration_minutes?: number | null;
      }>(`products/${productId}/oto`);
      if (!active) return;
      if (data.has_oto) {
        const hasDownsell = !!data.downsell_product_id;
        initializeOto({
          enabled: true,
          productId: data.oto_product_id || '',
          discountType: data.discount_type || initialOtoState.discountType,
          discountValue: data.discount_value ?? initialOtoState.discountValue,
          durationMinutes: data.duration_minutes ?? initialOtoState.durationMinutes,
          downsellEnabled: hasDownsell,
          downsellProductId: data.downsell_product_id || '',
          downsellDiscountType: data.downsell_discount_type || initialOtoState.downsellDiscountType,
          downsellDiscountValue: data.downsell_discount_value ?? initialOtoState.downsellDiscountValue,
          downsellDurationMinutes: data.downsell_duration_minutes ?? initialOtoState.downsellDurationMinutes,
        });
      } else {
        initializeOto(initialOtoState);
      }
      done.oto = true;
    };

    Promise.all([readBundleItems(), readOto()])
      .then(() => { if (active) setStoredDataState('ready'); })
      .catch(err => {
        console.error('[useProductForm] Failed to read stored product relations:', err);
        if (active) setStoredDataState('failed');
      });

    return () => { active = false; };
    // product is read for its id and is_bundle only; a new attempt re-runs the failed reads.
  }, [product, isOpen, initializeForm, initializeOto, storedReadAttempt]);

  // Fetch products for OTO dropdown using v1 API
  useEffect(() => {
    const fetchProducts = async () => {
      if (!isOpen) return;
      try {
        setProducts(await fetchAllProductsForDropdown('active'));
      } catch (err) {
        console.error('Failed to fetch products', err);
      } finally {
        setLoadingProducts(false);
      }
    };
    fetchProducts();
  }, [isOpen]);

  // Generate slug from product name
  const generateSlug = useCallback((name: string): string => {
    return toLatinLetters(name)
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/--+/g, '-')
      .replace(/^-+|-+$/g, '');
  }, []);

  // Validate content item URL
  // Returns i18n message keys in `message` field — translated in ContentDeliverySection
  const validateContentItemUrl = useCallback((url: string, type: UrlContentType): UrlValidation => {
    const platformLabels: Record<string, string> = {
      youtube: 'YouTube', vimeo: 'Vimeo', bunny: 'Bunny.net',
      wistia: 'Wistia', twitch: 'Twitch',
    };
    if (!url || url.trim() === '') {
      return { isValid: false, message: 'urlRequired' };
    }

    if (type === 'video_embed') {
      const parsed = parseVideoUrl(url);
      if (!parsed.isValid) {
        const message = getVideoValidationMessage(url);
        if (message === 'bunnyIframeUnsupported') {
          return { isValid: false, message: 'bunnyIframeUnsupported', platform: 'Bunny.net' };
        }
        if (!isTrustedVideoPlatform(url)) {
          return { isValid: false, message: 'untrustedPlatform' };
        }
        return { isValid: false, message: message === 'unsupportedVideoPlatform' ? 'untrustedPlatform' : 'invalidVideoUrl' };
      }
      const label = platformLabels[parsed.platform] ?? parsed.platform;
      return {
        isValid: true,
        message: 'videoDetected',
        platform: label,
      };
    } else if (type === 'download_link') {
      try {
        if (!isTrustedDownloadUrl(url, trustedDownloadDomains)) {
          return { isValid: false, message: 'untrustedDownloadUrl' };
        }
        return { isValid: true, message: 'validDownloadUrl' };
      } catch {
        return { isValid: false, message: 'invalidUrlFormat' };
      }
    } else if (type === 'external_link') {
      if (url.length > MAX_CONTENT_URL_LENGTH) return { isValid: false, message: 'linkUrlTooLong' };
      return isHttpsUrl(url)
        ? { isValid: true, message: 'validLinkUrl' }
        : { isValid: false, message: 'httpsUrlRequired' };
    }

    return { isValid: false, message: 'unknownType' };
  }, [trustedDownloadDomains]);

  const initialUrlValidation: Record<number, UrlValidation> = {};
  if (isOpen && product) {
    const items = (product.content_config as ProductContentConfig)?.content_items || [];
    items.forEach((item, index) => {
      if (!isUrlContentType(item.type)) return;
      const url = item.config?.[CONTENT_URL_KEY[item.type]];
      if (url) initialUrlValidation[index] = validateContentItemUrl(url, item.type);
    });
  }
  const urlValidation = { ...initialUrlValidation, ...urlValidationOverrides };

  const handleInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;

    // Clear field error on change
    setFieldErrors(prev => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });

    if (name === 'name' && !slugModified) {
      setFormData(prev => ({
        ...prev,
        [name]: value,
        slug: generateSlug(value)
      }));
    } else if (name === 'slug') {
      setSlugModified(true);
      setFormData(prev => ({
        ...prev,
        [name]: value
      }));
    } else {
      setFormData(prev => ({
        ...prev,
        [name]: type === 'checkbox'
          ? (e.target as HTMLInputElement).checked
          : value
      }));
    }
  }, [slugModified, generateSlug]);

  const handleCheckboxChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, checked } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: checked
    }));
  }, []);

  const handleIconSelect = useCallback((icon: string) => {
    setFormData(prev => ({
      ...prev,
      icon: icon
    }));
  }, []);

  // Handler for product select dropdown (redirect URL)
  const handleProductSelect = useCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    const selectedSlug = e.target.value;
    if (!selectedSlug) {
      setFormData(prev => ({ ...prev, success_redirect_url: '' }));
      setOto(prev => ({ ...prev, productId: '', enabled: false }));
      return;
    }

    const selectedProduct = products.find(p => p.slug === selectedSlug);
    const currentUrl = formData.success_redirect_url || '';
    const queryParams = currentUrl.includes('?') ? currentUrl.split('?')[1] : '';
    const newUrl = `/checkout/${selectedSlug}${queryParams ? `?${queryParams}` : ''}`;

    setFormData(prev => ({ ...prev, success_redirect_url: newUrl }));

    if (selectedProduct && selectedProduct.price > 0) {
      setOto(prev => ({ ...prev, productId: selectedProduct.id }));
    } else {
      setOto(prev => ({ ...prev, productId: '', enabled: false }));
    }
  }, [products, formData.success_redirect_url]);

  // Helper to detect if redirect URL points to an internal product
  const getSelectedProductFromUrl = useCallback((): Product | null => {
    const url = formData.success_redirect_url || '';
    const match = url.match(/\/checkout\/([^/?]+)/);
    if (match) {
      const slug = match[1];
      return products.find(p => p.slug === slug) || null;
    }
    return null;
  }, [formData.success_redirect_url, products]);

  const selectedRedirectProduct = getSelectedProductFromUrl();
  const canShowOtoOption = selectedRedirectProduct && selectedRedirectProduct.price > 0 && selectedRedirectProduct.id !== product?.id;

  // Handler for hide bump checkbox
  const handleHideBumpChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const isChecked = e.target.checked;
    const currentUrl = formData.success_redirect_url || '';

    try {
      const isRelative = currentUrl.startsWith('/');
      const baseUrl = 'http://dummy.com';
      const urlObj = new URL(currentUrl, baseUrl);

      if (isChecked) {
        urlObj.searchParams.set('hide_bump', 'true');
      } else {
        urlObj.searchParams.delete('hide_bump');
      }

      const newUrlString = isRelative
        ? urlObj.pathname + urlObj.search
        : urlObj.toString();

      setFormData(prev => ({ ...prev, success_redirect_url: newUrlString }));
    } catch {
      if (isChecked && !currentUrl.includes('hide_bump=true')) {
        const separator = currentUrl.includes('?') ? '&' : '?';
        setFormData(prev => ({ ...prev, success_redirect_url: `${currentUrl}${separator}hide_bump=true` }));
      } else if (!isChecked) {
        setFormData(prev => ({ ...prev, success_redirect_url: currentUrl.replace(/[?&]hide_bump=true/, '') }));
      }
    }
  }, [formData.success_redirect_url]);

  // Check waitlist configuration via RPC
  const checkWaitlistConfig = useCallback(async (): Promise<{ has_webhook: boolean; products_count: number }> => {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('check_waitlist_config');
    if (error) {
      console.error('Failed to check waitlist config:', error);
      return { has_webhook: true, products_count: 0 }; // Assume OK on error
    }
    return data as { has_webhook: boolean; products_count: number };
  }, []);

  // The page shows the toast; here a rejected save is caught (no unhandled ApiError)
  // and server field errors are put next to their fields.
  // One save at a time, from the first check (waitlist webhook) until the page has finished saving.
  const saveInFlight = useRef(false);
  const submitAndShowFieldErrors = useCallback(async (data: Parameters<typeof onSubmit>[0]): Promise<void> => {
    saveInFlight.current = true;
    try {
      await onSubmit(data);
    } catch (err) {
      const errors = serverFieldErrors(err instanceof ApiError ? err.details : undefined);
      if (Object.keys(errors).length) rejectSave(errors);
      const course = serverCourseErrors(err instanceof ApiError ? err.details : undefined);
      if (Object.keys(course).length) rejectCourse(data.content_config, course);
    } finally {
      saveInFlight.current = false;
    }
  }, [onSubmit, rejectSave, rejectCourse]);

  // Proceed with submit after user confirms waitlist warning
  const proceedWithSubmit = useCallback(() => {
    if (pendingSubmitData && !saveInFlight.current) {
      void submitAndShowFieldErrors(pendingSubmitData);
      setPendingSubmitData(null);
      setWaitlistWarning({ show: false, productsCount: 0 });
    }
  }, [pendingSubmitData, submitAndShowFieldErrors]);

  // Dismiss waitlist warning
  const dismissWaitlistWarning = useCallback(() => {
    setWaitlistWarning({ show: false, productsCount: 0 });
    setPendingSubmitData(null);
  }, []);

  // Every reason a save is refused, keyed by the field (or field group) that shows it.
  const collectSaveErrors = useCallback((): Record<string, string> => {
    const errors = collectRequiredFieldErrors(formData, priceDisplayValue, taxMode);
    if (!mergedRenewal.safeParse(formData).success ||
      (formData.renewal_price != null && formData.renewalPriceCurrency !== formData.currency)) errors.renewal_price = 'invalid';
    if (!marketingFieldsSchema.safeParse(formData.marketing_fields).success) errors.marketing_fields = 'invalid';
    if (parseMoneyInput(salePriceDisplayValue, formData.currency, locale).error || salePriceTooHigh(formData)) errors.sale_price = 'invalid';
    if (validateWholeAmounts({ sessions: formData.sessions }, formData.currency).length
      || (formData.event_mode && !eventSessionsSchema.safeParse(formData.sessions ?? []).success)) errors.sessions = 'invalid';
    if (!isEventCompatible(formData)) errors.event_mode = 'incompatible';
    if (formData.checkout_profile && !parseCheckoutProfile(formData.checkout_profile, { ...formData }).success) errors.checkout_profile = 'invalid';
    if (MANAGED_PAYMENTS_UI_ENABLED && formData.sales_mode === 'managed') {
      if (!managedEnabled || managedFormProblem(formData, taxMode, products)) errors.sales_mode = 'incompatible';
      else if (!formData.stripe_tax_code) errors.stripe_tax_code = 'required';
    }
    return errors;
  }, [formData, priceDisplayValue, salePriceDisplayValue, taxMode, locale, managedEnabled, products]);

  // Validate just step-1 fields — used by "Dalej" so a missing description
  // doesn't trip the auto-jump-to-step-2 effect when the seller hasn't even
  // tried to submit yet.
  const validateStep1Fields = useCallback((): boolean => {
    const errors = collectStep1FieldErrors(formData, priceDisplayValue, taxMode);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      if (errors.name) nameInputRef.current?.focus();
      return false;
    }
    setFieldErrors({});
    return true;
  }, [formData, priceDisplayValue, taxMode]);

  const handleSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();

    // Required-field validation (below) treats vat_rate as required for any
    // paid, non-exempt, local-tax product — correctly, since neither the
    // shop's own default (still loading here) nor the DB's insert-time
    // fallback (apply_shop_vat_defaults — INSERT only, and only when
    // shop_config.tax_rate is actually set) can be relied on to have run
    // yet. A submit this early would either wrongly fail that check on a
    // value that's merely still loading, or — for edit mode, where the
    // trigger never runs — wrongly save vat_rate=null. Block until the
    // fetch has settled instead; the "Publikuj"/"Dalej" buttons stay
    // disabled for the same reason (WizardFooter), this guards direct form
    // submission (e.g. Enter key) too.
    if (!shopConfigLoaded || storedDataState !== 'ready') return;

    const saveErrors = collectSaveErrors();
    if (Object.keys(saveErrors).length) {
      rejectSave(saveErrors);
      return;
    }
    setFieldErrors({});
    setCourseErrors([]);

    // A course is checked whole, with the validator of the API.
    const isCourse = hasCourseLayout(formData.content_config);
    if (formData.content_delivery_type === 'content' && isCourse) {
      const config = withoutForeignConfigKeys(formData.content_config);
      const errors = validateCourse(config);
      if (Object.keys(errors).length) {
        rejectCourse(config, errors);
        return;
      }
    }

    // Validate all content items with URLs before submission
    if (formData.content_delivery_type === 'content' && !isCourse) {
      const contentItems = (formData.content_config as ProductContentConfig)?.content_items || [];
      const invalidItems: number[] = [];

      contentItems.forEach((item, index) => {
        let validation: UrlValidation | null = null;
        if (isUrlContentType(item.type)) {
          const url = item.config?.[CONTENT_URL_KEY[item.type]];
          // A link material is nothing without its URL; video and file items may be filled in later.
          if (url || item.type === 'external_link') validation = validateContentItemUrl(url ?? '', item.type);
        } else if (item.type === 'markdown_text' && !item.config?.markdown?.trim()) {
          validation = { isValid: false, message: 'markdownRequired' };
        }
        if (validation && !validation.isValid) {
          const invalid = validation;
          invalidItems.push(index);
          setUrlValidation(prev => ({ ...prev, [index]: invalid }));
        }
      });

      if (invalidItems.length > 0) {
        rejectSave({ content_url: 'invalid' });
        return;
      }
    }

    // Include OTO data in the form submission. ux_product_type is form-only
    // state and stripped from `submitData` further below before the API call.
    // Subscriptions use recurring_price, not the one-time `price` (forced to 0 so the API
    // never sees a stale value the UI hid). VAT fields follow the shared submit policy.
    const submitData: ProductFormData = {
      ...formData,
      ...resolveSubmitVatFields(formData),
      // An empty list says the course layout was removed on purpose; without the key the API keeps it.
      content_config: hasCourseLayout(product?.content_config) && !isCourse
        ? { ...withoutForeignConfigKeys(formData.content_config), sections: [] }
        : withoutForeignConfigKeys(formData.content_config),
      oto_enabled: oto.enabled,
      oto_product_id: oto.enabled && oto.productId ? oto.productId : null,
      oto_discount_type: oto.discountType,
      oto_discount_value: oto.discountValue,
      oto_duration_minutes: oto.durationMinutes,
      // Downsell branch — only persist when toggled on AND a product is picked
      oto_downsell_product_id: oto.enabled && oto.downsellEnabled && oto.downsellProductId
        ? oto.downsellProductId : null,
      oto_downsell_discount_type: oto.downsellDiscountType,
      oto_downsell_discount_value: oto.downsellDiscountValue,
      oto_downsell_duration_minutes: oto.downsellDurationMinutes,
    };
    delete submitData.renewalPriceCurrency;
    // While the choice is hidden the save says nothing about the mode; the code goes only with Managed Payments.
    if (!MANAGED_PAYMENTS_UI_ENABLED) delete submitData.sales_mode;
    if (!MANAGED_PAYMENTS_UI_ENABLED || submitData.sales_mode !== 'managed') delete submitData.stripe_tax_code;
    // The suggested consent text is stored only once the seller asks buyers for the consent.
    if (!submitData.delivery_consent_required) {
      if (submitData.delivery_consent_text_pl === initialFormData.delivery_consent_text_pl) delete submitData.delivery_consent_text_pl;
      if (submitData.delivery_consent_text_en === initialFormData.delivery_consent_text_en) delete submitData.delivery_consent_text_en;
    }

    if (saveInFlight.current) return;
    saveInFlight.current = true;
    // Check waitlist config if enabling waitlist
    if (formData.enable_waitlist) {
      const config = await checkWaitlistConfig().catch(() => null);
      if (config && !config.has_webhook) {
        // Show warning modal; the seller decides, the lock is released meanwhile.
        saveInFlight.current = false;
        setPendingSubmitData(submitData);
        setWaitlistWarning({ show: true, productsCount: config.products_count });
        return;
      }
    }

    await submitAndShowFieldErrors(submitData);
  }, [formData, oto, submitAndShowFieldErrors, validateContentItemUrl, checkWaitlistConfig, shopConfigLoaded, storedDataState, collectSaveErrors, rejectSave, rejectCourse, product]);

  return {
    // Form data
    isDirty,
    resetSaleCounter,
    formData,
    setFormData,
    priceDisplayValue,
    setPriceDisplayValue,
    salePriceDisplayValue,
    setSalePriceDisplayValue,
    slugModified,
    setSlugModified,
    currentDomain,
    nameInputRef,

    // Products
    products,
    loadingProducts,

    // Categories
    allCategories,
    loadingCategories,

    // Tags
    allTags,
    loadingTags,

    // Settings
    defaultCurrency,
    omnibusEnabled,
    shopDefaultVatRate,
    taxMode,
    shopConfigLoaded,
    managedEnabled,
    storedDataState,
    retryStoredData,

    // OTO
    oto,
    setOto,
    selectedRedirectProduct,
    canShowOtoOption,

    // Validation
    fieldErrors,
    setFieldErrors,
    rejectedSaves,
    courseErrors,
    setCourseErrors,
    urlValidation,
    setUrlValidation,

    // Handlers
    handleInputChange,
    handleCheckboxChange,
    handleIconSelect,
    handleProductSelect,
    handleHideBumpChange,
    handleSubmit,

    // Utilities
    generateSlug,
    validateContentItemUrl,
    validateStep1Fields,

    // Waitlist warning
    waitlistWarning,
    proceedWithSubmit,
    dismissWaitlistWarning,
    hasWaitlistWebhook,
  };
}
