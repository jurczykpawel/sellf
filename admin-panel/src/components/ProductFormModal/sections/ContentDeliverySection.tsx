'use client';

import React, { useState } from 'react';
import { useLocale } from 'next-intl';
import { ModalSection } from '@/components/ui/Modal';
import { applyCourseOps } from '@/lib/course/apply';
import { lessonsOf, organizeOp, withIds, type CourseLang } from '@/lib/course/editor';
import { hasCourseLayout } from '@/lib/course/schema';
import type { ProductContentConfig } from '@/types';
import type { ContentDeliverySectionProps, UrlValidation } from '../types';
import { CourseEditor } from './CourseEditor';
import { InlineConfirm } from './InlineConfirm';
import { MaterialFields } from './MaterialFields';

// ── Small helpers ──────────────────────────────────────────────────────────────

function InfoIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="currentColor" viewBox="0 0 20 20">
      <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" />
    </svg>
  );
}

function ShieldIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="currentColor" viewBox="0 0 20 20">
      <path fillRule="evenodd" d="M2.166 4.999A11.954 11.954 0 0010 1.944 11.954 11.954 0 0017.834 5c.11.65.166 1.32.166 2.001 0 5.225-3.34 9.67-8 11.317C5.34 16.67 2 12.225 2 7c0-.682.057-1.35.166-2.001zm11.541 3.708a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
    </svg>
  );
}

// ── Info banners ───────────────────────────────────────────────────────────────

function InfoBanner({ icon, color, title, description, children }: {
  icon: React.ReactNode;
  color: 'accent' | 'success';
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  const colorClasses = color === 'accent'
    ? { bg: 'bg-sf-accent-soft', border: 'border-sf-accent/20', text: 'text-sf-accent' }
    : { bg: 'bg-sf-success-soft', border: 'border-sf-success/20', text: 'text-sf-success' };

  return (
    <div className={`mb-3 p-3 ${colorClasses.bg} border ${colorClasses.border}`}>
      <div className="flex items-start">
        <div className="flex-shrink-0">{icon}</div>
        <div className="ml-3">
          <h4 className={`text-sm font-medium ${colorClasses.text}`}>{title}</h4>
          <p className={`text-xs ${colorClasses.text} mt-1`}>{description}</p>
          {children && (
            <div className={`mt-2 text-xs ${colorClasses.text} leading-relaxed`}>{children}</div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

export function ContentDeliverySection({
  formData,
  setFormData,
  t,
  urlValidation,
  setUrlValidation,
  validateContentItemUrl,
  courseErrors = [],
  setCourseErrors,
}: ContentDeliverySectionProps) {
  const locale = useLocale();
  const isCourse = hasCourseLayout(formData.content_config);
  /** Question shown before a change of layout; `organize` carries the chosen lesson language. */
  const [asking, setAsking] = useState<{ what: 'organize'; lang: CourseLang } | { what: 'redirect' } | null>(null);
  const contentItems = (formData.content_config as ProductContentConfig)?.content_items || [];
  const hasVideoEmbeds = contentItems.some(item => item.type === 'video_embed');
  const hasDownloadLinks = contentItems.some(item => item.type === 'download_link');

  // ── Handlers ───────────────────────────────────────────────────────────────

  const updateContentItems = (updater: (items: typeof contentItems) => typeof contentItems) => {
    setFormData(prev => ({
      ...prev,
      content_config: { ...prev.content_config, content_items: updater(contentItems) },
    }));
  };

  const handleContentTypeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    if (e.target.value === 'redirect' && isCourse) return setAsking({ what: 'redirect' });
    setFormData(prev => ({
      ...prev,
      content_delivery_type: e.target.value as 'redirect' | 'content',
    }));
  };

  const handleRedirectUrlChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData(prev => ({
      ...prev,
      content_config: { redirect_url: e.target.value },
    }));
  };

  const clearValidation = (index: number) => {
    setUrlValidation(prev => {
      const next = { ...prev };
      delete next[index];
      return next;
    });
  };

  const handleRemoveItem = (index: number) => {
    updateContentItems(items => items.filter((_, i) => i !== index));
    setUrlValidation(prev => {
      const next: Record<number, UrlValidation> = {};
      Object.entries(prev).forEach(([key, val]) => {
        const idx = parseInt(key);
        if (idx < index) next[idx] = val;
        else if (idx > index) next[idx - 1] = val;
      });
      return next;
    });
  };

  const handleAddItem = () => {
    updateContentItems(items => [...items, {
      id: `temp-${Date.now()}`,
      type: 'video_embed' as const,
      title: '',
      config: { embed_url: '' },
      order: items.length + 1,
      is_active: true,
    }]);
  };

  const organize = (lang: CourseLang) => {
    const config = withIds(formData.content_config);
    const result = applyCourseOps(config, [organizeOp(config, lang, lang === 'pl' ? 'Lekcje' : 'Lessons')], { draft: true });
    if (result.success) setFormData(prev => ({ ...prev, content_config: result.config as typeof prev.content_config }));
    setUrlValidation({});
    setAsking(null);
  };

  const switchToRedirect = () => {
    setFormData(prev => ({ ...prev, content_delivery_type: 'redirect', content_config: { content_items: [] } }));
    setAsking(null);
  };

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <ModalSection title={t('contentDelivery')} collapsible defaultExpanded={true}>
      <div className="space-y-4">
        {/* Delivery type selector */}
        <div>
          <label htmlFor="content_delivery_type" className="block text-sm font-medium text-sf-body mb-2">
            {t('contentDeliveryType')}
          </label>
          <select
            id="content_delivery_type"
            value={formData.content_delivery_type}
            onChange={handleContentTypeChange}
            className="w-full px-3 py-2.5 border-2 border-sf-border-medium focus:outline-none focus:ring-2 focus:ring-sf-accent focus:border-transparent bg-sf-input text-sf-heading"
          >
            <option value="content">{t('contentItems')}</option>
            <option value="redirect">{t('redirect')}</option>
          </select>
        </div>

        {asking?.what === 'redirect' && (
          <InlineConfirm
            question={t('course.confirmRedirect', {
              lessons: lessonsOf(formData.content_config, 'pl').length + lessonsOf(formData.content_config, 'en').length,
              count: contentItems.length,
            })}
            confirmLabel={t('course.removeCourse')}
            cancelLabel={t('course.keepCourse')}
            onConfirm={switchToRedirect}
            onCancel={() => setAsking(null)}
            danger
          />
        )}

        {/* Redirect URL input */}
        {formData.content_delivery_type === 'redirect' && (
          <div>
            <label htmlFor="redirect_url" className="block text-sm font-medium text-sf-body mb-2">
              {t('redirectUrl')}
            </label>
            <input
              type="text"
              id="redirect_url"
              aria-describedby="redirect_url-description"
              placeholder={t('redirectPlaceholder')}
              value={(formData.content_config as { redirect_url?: string })?.redirect_url || ''}
              onChange={handleRedirectUrlChange}
              className="w-full px-3 py-2.5 border-2 border-sf-border-medium focus:outline-none focus:ring-2 focus:ring-sf-accent focus:border-transparent bg-sf-input text-sf-heading"
            />
            <p id="redirect_url-description" className="mt-1 text-xs text-sf-muted">{t('redirectDescription')}</p>
          </div>
        )}

        {/* Content items list */}
        {formData.content_delivery_type === 'content' && isCourse && (
          <CourseEditor
            formData={formData}
            setFormData={setFormData}
            t={t}
            validateContentItemUrl={validateContentItemUrl}
            errors={courseErrors}
            setErrors={setCourseErrors}
          />
        )}

        {formData.content_delivery_type === 'content' && !isCourse && (
          <div>
            <p className="block text-sm font-medium text-sf-body mb-2">
              {t('contentItems')}
            </p>

            {hasVideoEmbeds && (
              <InfoBanner
                icon={<InfoIcon className="h-5 w-5 text-sf-accent" />}
                color="accent"
                title={t('supportedVideoPlatforms')}
                description={t('supportedVideoPlatformsDesc')}
              >
                {t('supportedVideoPlatformsList')}
              </InfoBanner>
            )}

            {hasDownloadLinks && (
              <InfoBanner
                icon={<ShieldIcon className="h-5 w-5 text-sf-success" />}
                color="success"
                title={t('trustedStorageProviders')}
                description={t('trustedStorageProvidersDesc')}
              >
                <div>{t('storageCloudProviders')}</div>
                <div>{t('storagePersonalProviders')}</div>
                <div>{t('storageCdnProviders')}</div>
                <div>{t('storageFileSharingProviders')}</div>
              </InfoBanner>
            )}

            <div className="space-y-3">
              {contentItems.map((item, index) => (
                <div key={index} data-testid="content-item" className="p-3 bg-sf-raised border-2 border-sf-border-medium">
                  <MaterialFields
                    item={item}
                    domId={index}
                    t={t}
                    validation={urlValidation[index]}
                    onValidation={(validation: UrlValidation | null) => {
                      if (validation) setUrlValidation(prev => ({ ...prev, [index]: validation }));
                      else clearValidation(index);
                    }}
                    validateContentItemUrl={validateContentItemUrl}
                    onChange={next => updateContentItems(items => items.map((old, i) => (i === index ? next : old)))}
                    onRemove={() => handleRemoveItem(index)}
                  />
                </div>
              ))}

              <button
                type="button"
                onClick={handleAddItem}
                className="px-3 py-1 text-sm bg-sf-accent-bg text-white hover:bg-sf-accent-hover"
              >
                {t('addContentItem')}
              </button>

              {asking?.what === 'organize' ? (
                <InlineConfirm
                  question={t('course.organizeQuestion', { count: contentItems.length })}
                  confirmLabel={t('course.organizeConfirm')}
                  cancelLabel={t('cancel')}
                  onConfirm={() => organize(asking.lang)}
                  onCancel={() => setAsking(null)}
                >
                  <label className="flex flex-wrap items-center gap-2 text-sm text-sf-body">
                    {t('course.language')}
                    <select
                      value={asking.lang}
                      onChange={(e) => setAsking({ what: 'organize', lang: e.target.value as CourseLang })}
                      className="min-h-11 px-3 border-2 border-sf-border-medium bg-sf-input text-sf-heading"
                    >
                      <option value="pl">{t('course.langPl')}</option>
                      <option value="en">{t('course.langEn')}</option>
                    </select>
                  </label>
                  <ol className="list-decimal pl-5 max-h-48 overflow-y-auto text-sm text-sf-body">
                    {contentItems.map((item, index) => <li key={index}>{item.title || t('course.untitled')}</li>)}
                  </ol>
                </InlineConfirm>
              ) : (
                <button
                  type="button"
                  onClick={() => setAsking({ what: 'organize', lang: locale === 'pl' ? 'pl' : 'en' })}
                  className="min-h-11 ml-2 px-3 text-sm border-2 border-sf-border-medium text-sf-heading hover:bg-sf-hover"
                >
                  {t('course.organize')}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </ModalSection>
  );
}
