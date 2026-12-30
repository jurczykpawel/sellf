'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { ContentItem } from '@/types';
import { parseVideoUrl } from '@/lib/videoUtils';
import MarkdownContent from '@/components/MarkdownContent';
import PlayerstackEmbed from '@/components/player/PlayerstackEmbed';
import { isHttpsUrl } from '@/lib/content-items';
import { getVideoValidationMessage, isPlayerstackPlatform } from '@/lib/playerstack';
import { isTrustedDownloadUrl } from '@/lib/trustedDownloadProviders';
import { useConfig } from '@/components/providers/config-provider';

interface DigitalContentRendererProps {
  contentItems: ContentItem[];
  productName: string;
  /** One lesson of a course: titles one level under the lesson heading, wrapped, with 44px targets. */
  course?: { lessonTitle: string };
}

// Detect file type from filename for styled icons
/** Badge colors: the 9px label reads at 4.5:1 on its tinted badge in both themes. */
function getFileType(filename?: string | null): { label: string; color: string; bg: string } {
  const ext = filename?.split('.').pop()?.toLowerCase() ?? '';
  if (['pdf'].includes(ext))                    return { label: 'PDF', color: 'text-red-700 dark:text-red-300',    bg: 'bg-red-500/10' };
  if (['zip', 'rar', '7z', 'tar'].includes(ext)) return { label: ext.toUpperCase(), color: 'text-amber-800 dark:text-amber-300', bg: 'bg-amber-500/10' };
  if (['mp4', 'mov', 'avi', 'mkv'].includes(ext)) return { label: 'VID', color: 'text-blue-700 dark:text-blue-300',  bg: 'bg-blue-500/10' };
  if (['mp3', 'wav', 'm4a'].includes(ext))      return { label: 'AUD', color: 'text-purple-700 dark:text-purple-300', bg: 'bg-purple-500/10' };
  if (['doc', 'docx'].includes(ext))            return { label: 'DOC', color: 'text-sky-700 dark:text-sky-300',    bg: 'bg-sky-500/10' };
  if (['xls', 'xlsx', 'csv'].includes(ext))     return { label: 'XLS', color: 'text-emerald-800 dark:text-emerald-300', bg: 'bg-emerald-500/10' };
  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) return { label: 'IMG', color: 'text-violet-700 dark:text-violet-300', bg: 'bg-violet-500/10' };
  return { label: 'FILE', color: 'text-sf-muted', bg: 'bg-sf-raised' };
}

const PLATFORM_LABELS: Record<string, string> = {
  youtube:     'YouTube',
  vimeo:       'Vimeo',
  bunny:       'Bunny.net',
  wistia:      'Wistia',
  twitch:      'Twitch',
};

export default function DigitalContentRenderer({ contentItems, course }: DigitalContentRendererProps) {
  const t = useTranslations('digitalContent');
  const { trustedDownloadDomains } = useConfig();
  const sortedItems = contentItems
    .filter(item => item.is_active)
    .sort((a, b) => a.order - b.order);

  const Title = course ? 'h2' : 'h3';
  const FileTitle = course ? 'h2' : 'p';
  const tall = course ? ' min-h-11' : '';
  const wrap = course ? ' break-words' : '';

  const renderContentItem = (item: ContentItem) => {
    if (!item.config) return null;
    // A material named like its lesson is named once, by the lesson heading.
    const titled = item.title.trim() !== course?.lessonTitle.trim();

    switch (item.type) {

      // ── Video ──────────────────────────────────────────────────────────────
      case 'video_embed': {
        const url = item.config.embed_url;
        const parsed = url ? parseVideoUrl(url) : null;
        const platformLabel = parsed?.platform ? PLATFORM_LABELS[parsed.platform] : null;
        const canRenderPlayerstack = Boolean(parsed?.isValid && isPlayerstackPlatform(parsed.platform));
        const validationMessage = url ? getVideoValidationMessage(url) : 'invalidVideoUrl';
        const hasHeader = titled || Boolean(item.config.duration || item.description);

        return (
          <div key={item.id} className="rounded-xl border border-sf-border bg-sf-float overflow-hidden">
            {/* Card header, left out when only its icon would remain */}
            {hasHeader && <div className="px-5 pt-4 pb-3 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="mt-0.5 shrink-0 w-7 h-7 rounded-lg bg-sf-accent-soft flex items-center justify-center">
                  <svg className="w-4 h-4 text-sf-accent" fill="currentColor" viewBox="0 0 24 24">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    {titled && <Title className={`text-sf-heading font-semibold text-sm leading-snug${wrap}`} id={`content-item-${item.id}`}>{item.title}</Title>}
                    {item.config.duration && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-sf-raised border border-sf-border text-sf-body">
                        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                        {item.config.duration}
                      </span>
                    )}
                  </div>
                  {item.description && (
                    <p className="text-sf-body text-xs mt-1 leading-relaxed">{item.description}</p>
                  )}
                </div>
              </div>
              {platformLabel && (
                <span className="shrink-0 text-xs font-medium text-sf-body bg-sf-raised border border-sf-border rounded-md px-2 py-1">
                  {platformLabel}
                </span>
              )}
            </div>}

            {/* Video embed */}
            {url && (
              <div className={`px-5 pb-5${hasHeader ? '' : ' pt-5'}`}>
                <div className="aspect-video bg-black rounded-lg overflow-hidden">
                  {canRenderPlayerstack ? (
                    <PlayerstackEmbed
                      url={url}
                      title={item.title}
                      config={item.config}
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center h-full gap-2 text-center p-6">
                      <svg className="w-8 h-8 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" /></svg>
                      {/* Always on the black player box, in both themes. */}
                      <p className="text-sm font-medium text-white">
                        {validationMessage === 'bunnyIframeUnsupported'
                          ? t('bunnyIframeUnsupported')
                          : validationMessage === 'unsupportedVideoPlatform'
                            ? t('trustedPlatformsOnly')
                            : t('unableToParseUrl')}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

          </div>
        );
      }

      // ── Download link ──────────────────────────────────────────────────────
      case 'download_link': {
        const url = item.config.download_url;
        const isValid = url ? isTrustedDownloadUrl(url, trustedDownloadDomains) : false;
        const fileType = getFileType(item.config.file_name);

        return (
          <div key={item.id} className={`rounded-xl border border-sf-border bg-sf-float px-5 py-4 flex items-center gap-4${course ? ' flex-wrap' : ''}`}>
            {/* File type badge */}
            <div className={`shrink-0 w-11 h-11 rounded-xl ${fileType.bg} flex flex-col items-center justify-center`}>
              <svg className={`w-5 h-5 ${fileType.color}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
              <span className={`text-[9px] font-bold leading-none mt-0.5 ${fileType.color}`}>{fileType.label}</span>
            </div>

            {/* Info */}
            <div className={`flex-1 min-w-0${course ? ' basis-40 break-words' : ''}`}>
              {titled && <FileTitle className={`text-sf-heading font-semibold text-sm${course ? '' : ' truncate'}`}>{item.title}</FileTitle>}
              {item.description && (
                <p className={`text-sf-body text-xs mt-0.5${course ? '' : ' truncate'}`}>{item.description}</p>
              )}
              {(item.config.file_name || item.config.file_size) && (
                <div className="flex items-center gap-2 mt-1 text-xs text-sf-body">
                  {item.config.file_name && <span className={course ? 'min-w-0 break-all' : 'truncate max-w-[160px]'}>{item.config.file_name}</span>}
                  {item.config.file_name && item.config.file_size && <span className="shrink-0">·</span>}
                  {item.config.file_size && <span className="shrink-0">{item.config.file_size}</span>}
                </div>
              )}
            </div>

            {/* Action */}
            {url ? (
              isValid ? (
                <a
                  href={url}
                  download
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-sf-accent-bg hover:bg-sf-accent-hover text-white text-sm font-semibold transition-colors active:scale-[0.97]${tall}`}
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                  {t('download')}
                </a>
              ) : (
                <div className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sf-danger-soft border border-sf-danger/30 text-sf-danger text-xs font-medium">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" /></svg>
                  {t('invalidUrl')}
                </div>
              )
            ) : null}
          </div>
        );
      }

      // ── External link ──────────────────────────────────────────────────────
      case 'external_link': {
        const url = item.config.url;
        return (
          <div key={item.id} className="rounded-xl border border-sf-border bg-sf-float px-5 py-4 flex flex-wrap items-center gap-4">
            <div className="flex-1 min-w-0 basis-40">
              {titled && <Title className="text-sf-heading font-semibold text-sm break-words">{item.title}</Title>}
              {item.description && (
                <p className="text-sf-body text-xs mt-0.5 break-words">{item.description}</p>
              )}
              {course && url && isHttpsUrl(url) && (
                <p className="text-sf-body text-xs mt-0.5 break-all">{new URL(url).hostname.replace(/^www\./, '')}</p>
              )}
            </div>
            {url && isHttpsUrl(url) && (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className={`max-w-full break-words inline-flex items-center px-4 py-2 rounded-full bg-sf-accent-bg hover:bg-sf-accent-hover text-white text-sm font-semibold transition-colors active:scale-[0.97]${tall}`}
              >
                {item.config.button_label?.trim() || t('openLink')}
              </a>
            )}
          </div>
        );
      }

      // ── Text ───────────────────────────────────────────────────────────────
      case 'markdown_text':
        return (
          <div key={item.id} className="rounded-xl border border-sf-border bg-sf-float px-5 py-4">
            {titled && <Title className={`text-sf-heading font-semibold text-sm${course ? ' break-words mb-3' : ''}`}>{item.title}</Title>}
            {item.description && (
              <p className="text-sf-body text-xs mt-0.5 mb-3">{item.description}</p>
            )}
            <MarkdownContent linkRel="noopener noreferrer nofollow" course={course && { headingLevel: titled ? 3 : 2 }}>{item.config.markdown ?? ''}</MarkdownContent>
          </div>
        );

      // ── Hosted video / file (future) ───────────────────────────────────────
      case 'hosted_video':
      case 'hosted_file': {
        const isVideo = item.type === 'hosted_video';
        return (
          <div key={item.id} className="rounded-xl border border-sf-border border-dashed bg-sf-float px-5 py-6 flex items-center gap-4">
            <div className="w-10 h-10 rounded-xl bg-sf-raised flex items-center justify-center shrink-0">
              {isVideo ? (
                <svg className="w-5 h-5 text-sf-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
              ) : (
                <svg className="w-5 h-5 text-sf-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
              )}
            </div>
            <div>
              <p className="text-sf-heading font-semibold text-sm">{item.title}</p>
              <p className="text-xs text-sf-body mt-0.5">{isVideo ? t('hostedVideoComingSoon') : t('hostedFileComingSoon')}</p>
            </div>
          </div>
        );
      }

      default:
        return null;
    }
  };

  // ── Empty state ──────────────────────────────────────────────────────────
  if (sortedItems.length === 0) {
    return (
      <div className="rounded-xl border border-sf-border border-dashed py-12 flex flex-col items-center justify-center text-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-sf-raised flex items-center justify-center">
          <svg className="w-6 h-6 text-sf-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-4.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
          </svg>
        </div>
        <div>
          <p className="text-sm font-semibold text-sf-heading">{t('noContent')}</p>
          <p className="text-xs text-sf-body mt-1">{t('noContentMessage')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {sortedItems.map(renderContentItem)}
    </div>
  );
}
