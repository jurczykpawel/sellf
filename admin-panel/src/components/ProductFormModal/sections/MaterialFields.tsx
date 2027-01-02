'use client';

/** Fields of one material, shared by the plain list and the course editor. */
import React from 'react';
import MarkdownContent from '@/components/MarkdownContent';
import { VideoOptionsPanel } from '@/components/player/VideoOptionsPanel';
import { BUTTON_LABEL_MAX_LENGTH, CONTENT_URL_KEY, MARKDOWN_MAX_LENGTH, MAX_CONTENT_URL_LENGTH, isUrlContentType } from '@/lib/content-items';
import type { UrlContentType } from '@/lib/content-items';
import type { ContentItem } from '@/types';
import type { UrlValidation, TranslationFunction } from '../types';

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
    </svg>
  );
}

function XIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
    </svg>
  );
}

function WarningIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.732-.833-2.5 0L4.268 15.5c-.77.833.192 2.5 1.732 2.5z" />
    </svg>
  );
}

// ── Validation message ─────────────────────────────────────────────────────────

function ValidationMessage({ validation, t }: { validation: UrlValidation; t: TranslationFunction }) {
  return (
    <div className={`mt-2 text-xs flex items-start space-x-1 ${
      validation.isValid ? 'text-sf-success' : 'text-sf-danger'
    }`}>
      {validation.isValid
        ? <CheckIcon className="w-3 h-3 mt-0.5 flex-shrink-0" />
        : <WarningIcon className="w-3 h-3 mt-0.5 flex-shrink-0" />
      }
      <span>
        {validation.isValid && validation.platform
          ? t('videoDetected', { platform: validation.platform })
          : t(validation.message, { max: MAX_CONTENT_URL_LENGTH })}
      </span>
    </div>
  );
}

interface MaterialFieldsProps {
  item: ContentItem;
  /** Suffix of element ids and test ids: the position in the plain list, the material id in a course. */
  domId: string | number;
  t: TranslationFunction;
  validation?: UrlValidation;
  /** null drops the message. */
  onValidation: (validation: UrlValidation | null) => void;
  validateContentItemUrl: (url: string, type: UrlContentType) => UrlValidation;
  onChange: (item: ContentItem) => void;
  onRemove: () => void;
  /** Course layout: one field per row with 44px targets. */
  stacked?: boolean;
  /** Refusals of the last save, by field. */
  errors?: { title?: string; url?: string; markdown?: string };
}

export function MaterialFields({ item, domId, t, validation, onValidation, validateContentItemUrl, onChange, onRemove, stacked, errors = {} }: MaterialFieldsProps) {
  const urlType = isUrlContentType(item.type) ? item.type : null;
  const size = stacked ? 'w-full min-h-11' : '';
  const setConfig = (key: string, value: string | boolean) => onChange({ ...item, config: { ...item.config, [key]: value } });
  const refusal = (field: keyof typeof errors) => errors[field] && (
    <p id={`content_${field}_${domId}_error`} role="alert" className="mt-1 text-xs text-sf-danger">{errors[field]}</p>
  );
  const invalid = (field: keyof typeof errors) => errors[field]
    ? { 'aria-invalid': true as const, 'aria-describedby': `content_${field}_${domId}_error` } : {};

  const changeType = (type: ContentItem['type']) => {
    // Settings of the previous type stay until save, so switching back loses nothing.
    const config: ContentItem['config'] = { ...item.config };
    if (isUrlContentType(type)) {
      const key = CONTENT_URL_KEY[type];
      config[key] = isUrlContentType(item.type) ? item.config?.[CONTENT_URL_KEY[item.type]] ?? '' : config[key] ?? '';
    }
    onChange({ ...item, type, config });
    onValidation(null);
  };

  return (
    <>
      {/* Item header: type, title, URL, remove */}
      <div className={stacked ? 'flex flex-col gap-2 mb-2' : 'flex items-center space-x-2 mb-2'}>
        <select
          value={item.type}
          aria-label={t('contentType')}
          onChange={(e) => changeType(e.target.value as ContentItem['type'])}
          className={`px-2 py-1 border-2 border-sf-border-medium text-sm bg-sf-input text-sf-heading ${size}`}
        >
          <option value="video_embed">{t('videoEmbed')}</option>
          <option value="download_link">{t('downloadLink')}</option>
          <option value="external_link">{t('externalLink')}</option>
          <option value="markdown_text">{t('markdownText')}</option>
        </select>
        <input
          type="text"
          placeholder={t('title')}
          aria-label={stacked ? t('title') : undefined}
          value={item.title}
          onChange={(e) => onChange({ ...item, title: e.target.value })}
          className={`flex-1 px-2 py-1 border-2 border-sf-border-medium text-sm bg-sf-input text-sf-heading ${size}`}
          {...invalid('title')}
        />
        {refusal('title')}
        {urlType && (
          <div className="flex-1 relative">
            <input
              type="text"
              id={`content_url_${domId}`}
              aria-invalid={validation?.isValid === false || !!errors.url}
              aria-describedby={errors.url ? `content_url_${domId}_error` : undefined}
              // One over the limit: a longer paste is reported instead of silently cut to a valid-looking address.
              maxLength={urlType === 'external_link' ? MAX_CONTENT_URL_LENGTH + 1 : undefined}
              placeholder={t('url')}
              aria-label={stacked ? t('url') : undefined}
              value={item.config?.[CONTENT_URL_KEY[urlType]] || ''}
              onChange={(e) => setConfig(CONTENT_URL_KEY[urlType], e.target.value)}
              onBlur={(e) => onValidation(e.target.value ? validateContentItemUrl(e.target.value, urlType) : null)}
              className={`w-full px-2 py-1 pr-8 border text-sm bg-sf-input text-sf-heading ${size} ${
                validation ? validation.isValid ? 'border-green-500' : 'border-red-500' : 'border-sf-border'
              }`}
            />
            {validation && (
              <div className="absolute right-2 top-1/2 transform -translate-y-1/2">
                {validation.isValid
                  ? <CheckIcon className="w-4 h-4 text-green-500" />
                  : <XIcon className="w-4 h-4 text-red-500" />
                }
              </div>
            )}
          </div>
        )}
        {urlType && refusal('url')}
        <button
          type="button"
          onClick={onRemove}
          className={`px-2 py-1 text-sf-danger hover:text-sf-danger ${stacked ? 'min-h-11 self-start' : ''}`}
        >
          {t('remove')}
        </button>
      </div>

      {validation && <ValidationMessage validation={validation} t={t} />}

      {item.type === 'video_embed' && (
        <VideoOptionsPanel
          mode="content"
          config={item.config}
          platform={validation?.platform ?? null}
          t={t}
          onOptionChange={setConfig}
          testId={`content-video-options-${domId}`}
        />
      )}

      {item.type === 'external_link' && (
        <input
          type="text"
          maxLength={BUTTON_LABEL_MAX_LENGTH}
          aria-label={t('buttonLabel')}
          placeholder={t('buttonLabelPlaceholder')}
          value={item.config?.button_label ?? ''}
          onChange={(e) => setConfig('button_label', e.target.value)}
          className={`mt-2 w-full px-2 py-1 border-2 border-sf-border-medium text-sm bg-sf-input text-sf-heading ${size}`}
        />
      )}

      {item.type === 'markdown_text' && (
        <div className="space-y-2">
          <textarea
            id={`content_url_${domId}`}
            rows={6}
            maxLength={MARKDOWN_MAX_LENGTH}
            aria-label={t('markdownContent')}
            aria-invalid={validation?.isValid === false || !!errors.markdown}
            aria-describedby={errors.markdown ? `content_markdown_${domId}_error` : undefined}
            placeholder={t('markdownPlaceholder')}
            value={item.config?.markdown ?? ''}
            onChange={(e) => {
              setConfig('markdown', e.target.value);
              onValidation(null);
            }}
            className="w-full px-2 py-1 border-2 border-sf-border-medium text-sm font-mono bg-sf-input text-sf-heading"
          />
          {refusal('markdown')}
          {item.config?.markdown && (
            <div data-testid="markdown-preview" className="p-3 border border-sf-border bg-sf-input">
              <p className="text-xs text-sf-muted mb-2">{t('preview')}</p>
              <MarkdownContent linkRel="noopener noreferrer nofollow">{item.config.markdown}</MarkdownContent>
            </div>
          )}
        </div>
      )}
    </>
  );
}
