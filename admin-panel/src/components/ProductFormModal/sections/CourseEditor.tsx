'use client';

/**
 * Course layout of a product's materials: sections → lessons → materials, one lesson language at a time.
 * Every change of the layout goes through `applyCourseOps`; the form saves the result with the product.
 *
 * @see ../../../lib/course/editor.ts
 */
import React, { useEffect, useState } from 'react';
import { useLocale } from 'next-intl';
import { applyCourseOps, type CourseOperation } from '@/lib/course/apply';
import { lessonNumber, lessonsOf, moveOp, newId, translationChoices, type CourseFieldError, type CourseLang, type MoveTarget } from '@/lib/course/editor';
import type { ContentItem, CourseLesson, CourseSection } from '@/types';
import type { ContentDeliverySectionProps, UrlValidation } from '../types';
import { InlineConfirm } from './InlineConfirm';
import { MaterialFields } from './MaterialFields';
import { SelectAction } from './SelectAction';

type Props = Pick<ContentDeliverySectionProps, 'formData' | 'setFormData' | 't' | 'validateContentItemUrl'> & {
  errors: CourseFieldError[];
  setErrors?: ContentDeliverySectionProps['setCourseErrors'];
};

const CONTROL = 'min-h-11 px-3 text-sm border-2 border-sf-border-medium';
const BUTTON_SHAPE = `${CONTROL} min-w-11 hover:bg-sf-hover aria-disabled:opacity-40 aria-disabled:cursor-default`;
const BUTTON = `${BUTTON_SHAPE} text-sf-heading`;
const DANGER_BUTTON = `${BUTTON_SHAPE} text-sf-danger`;
const SELECT = `${CONTROL} bg-sf-input text-sf-heading`;
const FIELD = `${SELECT} w-full`;
const NEW_KINDS = ['video_embed', 'markdown_text', 'external_link', 'download_link', 'prompt', 'image'] as const;
type NewKind = typeof NEW_KINDS[number];

/** A new material; `prompt` and `image` are text with a ready Markdown fragment. */
function newMaterial(kind: NewKind, lang: CourseLang): Omit<ContentItem, 'order'> {
  const pl = lang === 'pl';
  const [type, title, config]: [ContentItem['type'], string, ContentItem['config']] =
    kind === 'prompt' ? ['markdown_text', 'Prompt', { markdown: `\`\`\`text\n${pl ? 'Tu wpisz prompt' : 'Write the prompt here'}\n\`\`\`` }]
      : kind === 'image' ? ['markdown_text', pl ? 'Obraz' : 'Image', { markdown: `![${pl ? 'Opis obrazu' : 'Image description'}](https://)` }]
        : kind === 'markdown_text' ? [kind, '', { markdown: '' }]
          : [kind, '', { [kind === 'video_embed' ? 'embed_url' : kind === 'download_link' ? 'download_url' : 'url']: '' }];
  return { id: newId('m'), type, title, config, is_active: true };
}

export function CourseEditor({ formData, setFormData, t, validateContentItemUrl, errors, setErrors }: Props) {
  const locale = useLocale();
  const config = formData.content_config;
  const sections = config.sections ?? [];
  const items = new Map((config.content_items ?? []).map(item => [item.id, item]));

  const [lang, setLang] = useState<CourseLang>(() => {
    const own: CourseLang = locale === 'pl' ? 'pl' : 'en';
    return sections.some(section => section.lang === own) ? own : sections[0]?.lang ?? own;
  });
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState<{ question: string; confirm: string; ops: CourseOperation[] } | null>(null);
  /** Section waiting for the choice of a translation, and the lesson chosen. */
  const [linking, setLinking] = useState<{ sectionId: string; lessonId: string } | null>(null);
  const [urls, setUrls] = useState<Record<string, UrlValidation>>({});
  const [announcement, setAnnouncement] = useState('');
  const [focusTarget, setFocusTarget] = useState<{ id: string } | null>(null);

  // A newly refused save shows its first error: that language, with the lessons holding errors open.
  const [shown, setShown] = useState<CourseFieldError[]>([]);
  if (errors.length && !errors.some(error => shown.includes(error))) {
    setShown(errors);
    const first = errors.find(error => error.lang);
    if (first?.lang) setLang(first.lang);
    setOpen(new Set([...open, ...errors.flatMap(error => (error.lessonId ? [`${error.lang}-${error.lessonId}`] : []))]));
  }

  useEffect(() => {
    if (focusTarget) document.getElementById(focusTarget.id)?.focus();
  }, [focusTarget]);

  const apply = (...ops: CourseOperation[]) => {
    const result = applyCourseOps(config, ops, { draft: true });
    if (!result.success) return null;
    const next = result.config as typeof config;
    setFormData(prev => ({ ...prev, content_config: next }));
    return next;
  };
  const clearErrors = (prefix: string) => setErrors?.(prev => prev.filter(error => !error.field.startsWith(prefix)));
  const message = (field: string) => {
    const code = errors.find(error => error.field === field)?.code;
    if (!code) return undefined;
    const known = ['title_length', 'invalid_url', 'invalid_markdown', 'invalid_image', 'lesson_items_count', 'too_large'];
    return known.includes(code) ? t(`course.errors.${code}`) : t('course.errors.other', { code });
  };
  const refusal = (field: string) => message(field) && <p id={`${field}-error`} role="alert" className="text-xs text-sf-danger">{message(field)}</p>;
  const invalid = (field: string) => (message(field) ? { 'aria-invalid': true as const, 'aria-describedby': `${field}-error` } : {});

  const setOpened = (key: string, value: boolean) => setOpen(prev => {
    const next = new Set(prev);
    if (value) next.add(key); else next.delete(key);
    return next;
  });

  const move = (target: MoveTarget, step: -1 | 1, buttonId: string) => {
    const op = moveOp(config, target, step);
    const next = op && apply(op);
    if (!next) return;
    setFocusTarget({ id: buttonId });
    if ('sectionId' in target) {
      const own = (next.sections ?? []).filter(section => section.lang === lang);
      setAnnouncement(t('course.sectionPosition', { n: own.findIndex(section => section.id === target.sectionId) + 1, total: own.length }));
    } else if (target.itemId) {
      const ids = lessonsOf(next, lang).find(lesson => lesson.id === target.lessonId)!.item_ids;
      setAnnouncement(t('course.materialPosition', { n: ids.indexOf(target.itemId) + 1, total: ids.length }));
    } else {
      setAnnouncement(t('course.lessonPosition', lessonNumber(next, lang, target.lessonId)));
    }
  };

  /** "Up" and "Down"; at the end of the parent a button stays focusable and does nothing. */
  const arrows = (target: MoveTarget, id: string, name: string) => ([[-1, 'up'], [1, 'down']] as const).map(([step, key]) => (
    <button key={key} id={`${id}-${key}`} type="button" className={BUTTON} aria-disabled={!moveOp(config, target, step)}
      aria-label={`${t(`course.${key}`)}: ${name}`} onClick={() => move(target, step, `${id}-${key}`)}>
      {t(`course.${key}`)}
    </button>
  ));

  const addLesson = (section: CourseSection, id: string) => {
    if (!apply({ op: 'add_lesson', section_id: section.id, before_id: null, lesson: { id, title: '', item_ids: [] }, items: [] })) return;
    setLinking(null);
    setOpened(`${lang}-${id}`, true);
    setFocusTarget({ id: `course-title-${lang}-${id}` });
  };

  const removeOps = (lessons: CourseLesson[]): CourseOperation[] => lessons.flatMap(lesson => [
    ...lesson.item_ids.map(id => ({ op: 'remove_item' as const, id })),
    { op: 'remove_lesson' as const, lang, id: lesson.id },
  ]);
  /** Removes at once when nothing is inside, otherwise says how many materials go. */
  const remove = (name: string, lessons: CourseLesson[], empty: boolean, ops: CourseOperation[]) => {
    if (empty) return run(ops);
    setAsking({ question: t('course.confirmRemove', { name, count: lessons.reduce((sum, l) => sum + l.item_ids.length, 0) }), confirm: t('remove'), ops });
  };
  const run = (ops: CourseOperation[]) => { apply(...ops); clearErrors(''); setAsking(null); };

  const backToList = () => setAsking({
    question: t('course.confirmList', { count: items.size }),
    confirm: t('course.backToList'),
    ops: [{ op: 'flatten' }],
  });

  const material = (lesson: CourseLesson, id: string, index: number) => {
    const item = items.get(id);
    if (!item) return null;
    const name = item.title || t('course.untitled');
    const target = { lang, lessonId: lesson.id, itemId: id };
    const error = (key: string) => message(`item:${id}:${key}`);
    return (
      <div key={id} id={`course-item-${id}`} tabIndex={-1} role="group" aria-label={name} data-testid="course-item" className="p-3 bg-sf-base border-2 border-sf-border-medium space-y-2">
        <p className="text-xs text-sf-muted">{t('course.material', { n: index + 1 })}</p>
        <MaterialFields
          stacked
          item={item}
          domId={id}
          t={t}
          validation={urls[id]}
          errors={{ title: error('title'), url: error('url'), markdown: error('markdown') }}
          onValidation={validation => setUrls(all => (validation ? { ...all, [id]: validation } : Object.fromEntries(Object.entries(all).filter(([other]) => other !== id))))}
          validateContentItemUrl={validateContentItemUrl}
          onChange={next => {
            setFormData(prev => ({ ...prev, content_config: { ...prev.content_config, content_items: prev.content_config.content_items?.map(old => (old.id === id ? next : old)) } }));
            clearErrors(`item:${id}:`);
          }}
          onRemove={() => { apply({ op: 'remove_item', id }); setFocusTarget({ id: `course-add-${lang}-${lesson.id}` }); }}
        />
        <label className="flex min-h-11 items-center gap-2 text-sm text-sf-body">
          <input type="checkbox" className="h-5 w-5" checked={item.is_active !== false}
            onChange={e => apply({ op: 'edit_item', id, changes: { is_active: e.target.checked } })} />
          {t('course.visible')}
        </label>
        <div className="flex flex-wrap gap-2">
          {arrows(target, `course-item-${id}`, name)}
          <SelectAction id={`course-item-${id}-to`} aria-label={`${t('course.moveTo')}: ${name}`} label={t('course.moveTo')}
            action={t('course.move')} actionName={`${t('course.move')}: ${name}`} className={FIELD} buttonClassName={BUTTON}
            options={lessonsOf(config, lang).filter(other => other.id !== lesson.id)
              .map(other => ({ value: other.id, label: `${lessonNumber(config, lang, other.id).n}. ${other.title || t('course.untitled')}` }))}
            onRun={lessonId => {
              const next = apply({ op: 'move_item', id, lang, lesson_id: lessonId, before_id: null });
              if (!next) return;
              setOpened(`${lang}-${lessonId}`, true);
              setFocusTarget({ id: `course-item-${id}-to` });
              const ids = lessonsOf(next, lang).find(other => other.id === lessonId)!.item_ids;
              setAnnouncement(t('course.materialMoved', { n: ids.length, total: ids.length, lesson: lessonNumber(next, lang, lessonId).n }));
            }} />
        </div>
      </div>
    );
  };

  const own = sections.filter(section => section.lang === lang);
  const choices = translationChoices(config, lang);

  return (
    <div data-testid="course-editor" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm font-medium text-sf-body">
          {t('course.language')}
          <select value={lang} onChange={e => { setLang(e.target.value as CourseLang); setLinking(null); }} className={SELECT}>
            <option value="pl">{t('course.langPl')}</option>
            <option value="en">{t('course.langEn')}</option>
          </select>
        </label>
        <button type="button" className={BUTTON} onClick={backToList}>{t('course.backToList')}</button>
      </div>
      <p aria-live="polite" className="sr-only">{announcement}</p>
      {refusal('course')}
      {asking && <InlineConfirm question={asking.question} confirmLabel={asking.confirm} cancelLabel={t('cancel')} onConfirm={() => run(asking.ops)} onCancel={() => setAsking(null)} danger />}
      {!own.length && <p className="text-sm text-sf-muted">{t('course.noSections')}</p>}

      {own.map((section, s) => (
        <div key={section.id} data-testid="course-section" className="p-3 bg-sf-raised border-2 border-sf-border-medium space-y-3">
          <label className="block text-sm font-medium text-sf-body">
            {t('course.section', { n: s + 1 })}
            <input lang={lang} className={`${FIELD} mt-1`} value={section.title} {...invalid(`section:${section.id}:title`)}
              onChange={e => { apply({ op: 'rename_section', id: section.id, title: e.target.value }); clearErrors(`section:${section.id}:`); }} />
          </label>
          {refusal(`section:${section.id}:title`)}
          <div className="flex flex-wrap gap-2">
            {arrows({ sectionId: section.id }, `course-section-${section.id}`, section.title)}
            <button type="button" className={DANGER_BUTTON} aria-disabled={sections.length === 1}
              aria-label={`${t('course.removeSection')}: ${section.title}`}
              onClick={() => sections.length > 1 && remove(section.title, section.lessons, !section.lessons.length, [...removeOps(section.lessons), { op: 'remove_section', id: section.id }])}>
              {t('course.removeSection')}
            </button>
          </div>

          {section.lessons.map(lesson => {
            const key = `${lang}-${lesson.id}`;
            const expanded = open.has(key);
            const field = `lesson:${lang}:${lesson.id}`;
            const name = lesson.title || t('course.untitled');
            return (
              <div key={lesson.id} data-testid="course-lesson" className="border-t border-sf-border pt-2 space-y-3">
                <button type="button" id={`course-lesson-${key}`} aria-expanded={expanded} onClick={() => setOpened(key, !expanded)}
                  className="flex w-full min-h-11 items-center justify-between gap-2 text-left text-sm font-semibold text-sf-heading">
                  <span className="min-w-0 break-words">{String(lessonNumber(config, lang, lesson.id).n).padStart(2, '0')} · {name}</span>
                  <span aria-hidden="true">{expanded ? '▴' : '▾'}</span>
                </button>
                {expanded && (
                  <div className="space-y-3">
                    <label className="block text-sm font-medium text-sf-body">
                      {t('course.lessonTitle')}
                      <input lang={lang} id={`course-title-${key}`} className={`${FIELD} mt-1`} value={lesson.title} {...invalid(`${field}:title`)}
                        onChange={e => { apply({ op: 'rename_lesson', lang, id: lesson.id, title: e.target.value }); clearErrors(`${field}:title`); }} />
                    </label>
                    {refusal(`${field}:title`)}
                    <div className="flex flex-wrap gap-2">
                      {arrows({ lang, lessonId: lesson.id }, `course-lesson-${key}`, name)}
                      <SelectAction aria-label={`${t('course.moveTo')}: ${name}`} label={t('course.moveTo')}
                        action={t('course.move')} actionName={`${t('course.move')}: ${name}`} className={FIELD} buttonClassName={BUTTON}
                        options={own.filter(other => other.id !== section.id).map(other => ({ value: other.id, label: other.title }))}
                        onRun={sectionId => {
                          const next = apply({ op: 'move_lesson', lang, id: lesson.id, section_id: sectionId, before_id: null });
                          if (!next) return;
                          setFocusTarget({ id: `course-lesson-${key}` });
                          setAnnouncement(t('course.lessonPosition', lessonNumber(next, lang, lesson.id)));
                        }} />
                      <button type="button" className={DANGER_BUTTON} aria-label={`${t('course.removeLesson')}: ${name}`}
                        onClick={() => remove(name, [lesson], !lesson.item_ids.length, removeOps([lesson]))}>
                        {t('course.removeLesson')}
                      </button>
                    </div>

                    <p className="text-sm font-semibold text-sf-heading">{t('course.materials')}</p>
                    {lesson.item_ids.map((id, index) => material(lesson, id, index))}
                    <SelectAction id={`course-add-${key}`} aria-label={t('course.addMaterial')} label={t('course.addMaterial')}
                      action={t('course.add')} actionName={t('course.addMaterial')} className={FIELD} buttonClassName={BUTTON}
                      {...invalid(`${field}:item_ids`)}
                      options={NEW_KINDS.map(kind => ({ value: kind, label: t(`course.kinds.${kind}`) }))}
                      onRun={kind => {
                        const item = newMaterial(kind as NewKind, lang) as Extract<CourseOperation, { op: 'add_item' }>['item'];
                        if (!apply({ op: 'add_item', lang, lesson_id: lesson.id, before_id: null, item })) return;
                        clearErrors(`${field}:item_ids`);
                        setFocusTarget({ id: `course-item-${item.id}` });
                      }} />
                    {refusal(`${field}:item_ids`)}
                  </div>
                )}
              </div>
            );
          })}

          {linking?.sectionId === section.id ? (
            <div className="space-y-2">
              <label className="block text-sm font-medium text-sf-body">
                {t('course.linkTranslation')}
                <select autoFocus className={`${FIELD} mt-1`} value={linking.lessonId} onChange={e => setLinking({ sectionId: section.id, lessonId: e.target.value })}>
                  <option value="">{t('course.noTranslation')}</option>
                  {choices.map(lesson => <option key={lesson.id} value={lesson.id}>{lesson.title || t('course.untitled')}</option>)}
                </select>
              </label>
              <div className="flex gap-2">
                <button type="button" className={BUTTON} onClick={() => addLesson(section, linking.lessonId || newId('l'))}>{t('course.addLesson')}</button>
                <button type="button" className={BUTTON} onClick={() => setLinking(null)}>{t('cancel')}</button>
              </div>
            </div>
          ) : (
            <button type="button" className={BUTTON} onClick={() => (choices.length ? setLinking({ sectionId: section.id, lessonId: '' }) : addLesson(section, newId('l')))}>
              {t('course.addLesson')}
            </button>
          )}
        </div>
      ))}

      <button type="button" className={BUTTON} onClick={() => {
        const id = newId('s');
        if (apply({ op: 'add_section', id, lang, title: t('course.newSection'), before_id: null })) setFocusTarget({ id: `course-section-${id}-up` });
      }}>
        {t('course.addSection')}
      </button>
    </div>
  );
}
