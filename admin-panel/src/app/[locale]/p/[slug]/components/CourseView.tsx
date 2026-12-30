'use client';

/**
 * Course screen: a Start page and one lesson at a time. The whole content is already in the browser,
 * so moving between lessons only changes the address.
 *
 * @see lib/course/view.ts
 * @see docs/agents/features/course-content.md
 */
import { useCallback, useEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import DigitalContentRenderer from '@/components/DigitalContentRenderer';
import EventAccess from '@/components/EventAccess';
import FloatingToolbar from '@/components/FloatingToolbar';
import { courseView, lessonTime, type CourseLang, type ShownLesson } from '@/lib/course/view';
import { AccessDateBanner, AccessFooter, AccessOverlays, AccessStatusBadge, BuyerExtras, InactivePreviewBanner } from './AccessParts';
import type { SecureProductResponse } from './ProductAccessView';

interface CourseViewProps {
  data: SecureProductResponse;
  licenseValid: boolean;
  previewMode: boolean;
}

/** Real link: a plain click changes the address in place, everything else is left to the browser. */
type LinkTo = (lessonId: string | null, lang?: CourseLang, focus?: boolean) => { href: string; onClick: (event: MouseEvent) => void };

const asLang = (value: string | null, fallback: CourseLang): CourseLang => (value === 'pl' || value === 'en' ? value : fallback);
const buttonClass = 'inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors';
const primaryClass = `${buttonClass} bg-sf-accent-bg text-white hover:bg-sf-accent-hover`;
const headingClass = 'text-[clamp(26px,3vw,34px)] font-bold leading-tight tracking-tight text-sf-heading';

/** Short on Start; in the lesson it follows a dot and says these are reading minutes. */
function Time({ lesson, inLesson }: { lesson: ShownLesson; inLesson?: boolean }) {
  const t = useTranslations('course');
  const time = lessonTime(lesson.items);
  if (time === null) return null;
  const label = typeof time === 'number' ? t(inLesson ? 'readingMinutes' : 'minutes', { count: time }) : time;
  return inLesson
    ? <><span aria-hidden="true">·</span><span>{label}</span></>
    : <span className="shrink-0 text-xs text-sf-body">{label}</span>;
}

function Contents({ lessons, current, lang, to }: { lessons: ShownLesson[]; current?: string; lang: CourseLang; to: LinkTo }) {
  const item = (active: boolean) => `flex min-h-11 items-center gap-3 rounded-r-lg border-l-[3px] px-3 py-2 text-sm ${
    active ? 'border-sf-accent bg-sf-accent-soft font-semibold text-sf-heading' : 'border-transparent text-sf-body hover:bg-sf-raised'}`;
  const t = useTranslations('course');
  return (
    <>
      <a {...to(null)} aria-current={current ? undefined : 'page'} className={item(!current)}>{t('start')}</a>
      <ol lang={lang}>
        {lessons.map((lesson, i) => (
          <li key={lesson.id}>
            {lesson.sectionId !== lessons[i - 1]?.sectionId && (
              <p className="px-3 pb-1 pt-5 text-sm font-semibold text-sf-heading">{lesson.sectionTitle}</p>
            )}
            <a {...to(lesson.id)} aria-current={lesson.id === current ? 'page' : undefined} className={item(lesson.id === current)}>
              <span className="flex min-w-0 items-baseline gap-3">
                <span className="shrink-0 text-xs tabular-nums">{String(lesson.number).padStart(2, '0')}</span>
                <span className="min-w-0">{lesson.title}</span>
              </span>
            </a>
          </li>
        ))}
      </ol>
    </>
  );
}

function Start({ data, view, lang, to, heading }: {
  data: SecureProductResponse; view: ReturnType<typeof courseView>; lang: CourseLang; to: LinkTo; heading: RefObject<HTMLHeadingElement | null>;
}) {
  const t = useTranslations('course');
  const { product, userAccess } = data;
  const { lessons, languages, notice } = view;
  const other = languages.find(code => code !== lang);
  return (
    <>
      <h1 ref={heading} tabIndex={-1} className={headingClass}>{product.name}</h1>
      {product.description && <p className="mt-3 text-base leading-relaxed text-sf-body">{product.description}</p>}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <AccessStatusBadge expired={userAccess.is_expired} />
        <AccessDateBanner userAccess={userAccess} />
      </div>

      {notice && <p role="status" className="mt-5 rounded-lg border border-sf-warning/30 bg-sf-warning-soft p-3 text-sm text-sf-heading">{t(notice, { lang })}</p>}
      {lessons.length === 0 && (
        <div className="mt-6">
          <p role="status" className="mb-3 font-semibold text-sf-heading">{other ? t('noneInLanguage', { lang }) : t('none')}</p>
          {other && <a {...to(null, other, false)} className={primaryClass}>{t('showOther', { lang: other })}</a>}
        </div>
      )}

      <div className="mt-6">
        <BuyerExtras data={data} />
        <EventAccess productId={product.id} />
      </div>

      {lessons[0] && (
        <a {...to(lessons[0].id)} className={primaryClass}>
          <span className="min-w-0">{t('begin')} <span lang={lang}>{lessons[0].title}</span></span>
          <span aria-hidden="true">›</span>
        </a>
      )}

      {lessons.map((first, i) => first.sectionId !== lessons[i - 1]?.sectionId && (
        <section key={first.sectionId} className="mt-8" lang={lang}>
          <h2 className="mb-3 text-xl font-bold text-sf-heading">{first.sectionTitle}</h2>
          <ol className="divide-y divide-sf-border overflow-hidden rounded-xl border border-sf-border bg-sf-base">
            {lessons.filter(lesson => lesson.sectionId === first.sectionId).map(lesson => (
              <li key={lesson.id}>
                <a {...to(lesson.id)} className="flex min-h-12 items-center gap-3 px-4 py-2.5 text-sf-heading hover:bg-sf-raised">
                  <span className="shrink-0 text-xs tabular-nums text-sf-body">{String(lesson.number).padStart(2, '0')}</span>
                  <span className="min-w-0 flex-1 font-medium">{lesson.title}</span>
                  <Time lesson={lesson} />
                </a>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </>
  );
}

function Lesson({ view, lesson, lang, to, heading }: {
  view: ReturnType<typeof courseView>; lesson: ShownLesson; lang: CourseLang; to: LinkTo; heading: RefObject<HTMLHeadingElement | null>;
}) {
  const t = useTranslations('course');
  const [outline, setOutline] = useState<Array<{ id: string; text: string }>>([]);
  const materials = useCallback((node: HTMLDivElement | null) => {
    if (node) setOutline(Array.from(node.querySelectorAll('[data-outline]'), h => ({ id: h.id, text: h.textContent ?? '' })));
  }, []);
  const neighbours = [
    { lesson: view.previous, label: t('previous'), className: `${buttonClass} border border-sf-accent text-sf-accent hover:bg-sf-accent-soft` },
    { lesson: view.next, label: t('next'), className: `${primaryClass} sm:col-start-2` },
  ];

  return (
    <article>
      <p className="mb-2 flex flex-wrap items-center gap-x-2 text-sm text-sf-body">
        <span lang={lang} className="font-semibold text-sf-accent">{lesson.sectionTitle}</span>
        <span aria-hidden="true">·</span>
        <span>{t('position', { number: lesson.number, total: view.lessons.length })}</span>
        <Time lesson={lesson} inLesson />
      </p>
      <h1 ref={heading} tabIndex={-1} lang={lang} className={`${headingClass} mb-6`}>{lesson.title}</h1>

      {outline.length > 1 && (
        <details className="mb-4 rounded-lg border border-sf-border bg-sf-float">
          <summary className="min-h-11 cursor-pointer px-4 py-2.5 text-sm font-semibold text-sf-heading">{t('inThisLesson')}</summary>
          <ul lang={lang} className="px-4 pb-2">
            {outline.map(entry => (
              <li key={entry.id}><a href={`#${entry.id}`} className="flex min-h-11 items-center text-sm text-sf-accent underline">{entry.text}</a></li>
            ))}
          </ul>
        </details>
      )}
      <div ref={materials} lang={lang}>
        <DigitalContentRenderer contentItems={lesson.items} productName={lesson.title} course={{ lessonTitle: lesson.title }} />
      </div>

      <nav aria-label={t('neighbours')} className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {neighbours.map(({ lesson: target, label, className }) => target && (
          <a key={label} {...to(target.id)} className={`${className} flex-col !gap-0 text-center`}>
            <span className="text-xs font-normal">{label}</span>
            <span lang={lang} className="max-w-full">{target.title}</span>
          </a>
        ))}
      </nav>
    </article>
  );
}

export default function CourseView({ data, licenseValid, previewMode }: CourseViewProps) {
  const t = useTranslations('course');
  const locale = useLocale();
  const params = useSearchParams();
  const { product } = data;
  const siteLang = asLang(locale, 'en');
  const lang = asLang(params.get('lang'), siteLang);
  const view = courseView(product.content_config, lang, params.get('lesson'));
  const lessonId = view.current?.id;
  const shown = `${lang}:${lessonId ?? ''}`;

  const heading = useRef<HTMLHeadingElement>(null);
  const focusHeading = useRef(false);
  useEffect(() => {
    if (!focusHeading.current) return;
    focusHeading.current = false;
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [shown]);

  const to: LinkTo = (target, targetLang = lang, focus = true) => {
    const query = new URLSearchParams({
      ...(previewMode && { preview: '1' }),
      ...(targetLang !== siteLang && { lang: targetLang }),
      ...(target && { lesson: target }),
    }).toString();
    const href = `/${locale}/p/${product.slug}${query && `?${query}`}`;
    return {
      href,
      onClick: event => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (href === window.location.pathname + window.location.search) {
          if (focus) heading.current?.focus();
          return;
        }
        focusHeading.current = focus;
        window.history.pushState(null, '', href);
      },
    };
  };
  const contents = <Contents lessons={view.lessons} current={lessonId} lang={lang} to={to} />;
  const switchable = view.languages.length > 1 || (view.lessons.length === 0 && view.languages.length > 0);

  return (
    <div className="min-h-screen bg-sf-deep font-sans wrap-anywhere">
      <a href="#course-main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-30 focus:rounded-lg focus:bg-sf-base focus:px-4 focus:py-3 focus:text-sf-accent">{t('skip')}</a>
      {previewMode && !product.is_active && <InactivePreviewBanner />}

      <header className="sticky top-0 z-20 border-b border-sf-border bg-sf-base/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1208px] items-center gap-2 px-[18px]">
          <span className="shrink-0 text-lg leading-none" aria-hidden="true">{product.icon}</span>
          <a {...to(null)} className="flex min-h-11 min-w-0 flex-1 items-center text-sm font-semibold text-sf-heading">
            <span className="line-clamp-2">{product.name}</span>
          </a>
          {switchable && (
            <nav aria-label={t('language')} className="flex shrink-0 gap-2">
              {(['pl', 'en'] as const).map(code => (
                <a key={code} {...to(params.get('lesson'), code, false)} aria-current={code === lang ? 'true' : undefined} hrefLang={code}
                  className={`inline-flex h-11 w-11 items-center justify-center rounded-lg border text-sm font-semibold ${
                    code === lang ? 'border-sf-accent bg-sf-accent-soft text-sf-heading' : 'border-sf-border text-sf-body'}`}>
                  {code.toUpperCase()}
                </a>
              ))}
            </nav>
          )}
          <FloatingToolbar mode="inline" />
        </div>
      </header>

      <div className="mx-auto max-w-[1208px] min-[760px]:grid min-[760px]:grid-cols-[304px_minmax(0,1fr)]">
        <nav aria-label={t('contents')} className="sticky top-14 hidden h-[calc(100dvh-3.5rem)] overflow-y-auto border-r border-sf-border bg-sf-float p-4 min-[760px]:block">
          {contents}
        </nav>
        <main id="course-main" tabIndex={-1} className="min-w-0 px-[18px] py-8 pb-24">
          <div className="mx-auto max-w-[690px]">
            {view.current ? (
              <>
                <details key={`toc ${shown}`} className="mb-6 rounded-lg border border-sf-border bg-sf-float min-[760px]:hidden">
                  <summary className="min-h-12 cursor-pointer px-4 py-3 text-sm font-semibold text-sf-heading">{t('contents')}</summary>
                  {/* The open lesson re-renders nothing when chosen again, so the list closes here. */}
                  <nav aria-label={t('contents')} className="p-2"
                    onClick={event => { if (event.defaultPrevented) event.currentTarget.closest('details')!.open = false; }}>{contents}</nav>
                </details>
                <Lesson key={shown} view={view} lesson={view.current} lang={lang} to={to} heading={heading} />
              </>
            ) : (
              <Start data={data} view={view} lang={lang} to={to} heading={heading} />
            )}
            <AccessFooter data={data} />
          </div>
        </main>
      </div>

      <AccessOverlays licenseValid={licenseValid} previewMode={previewMode} />
    </div>
  );
}
