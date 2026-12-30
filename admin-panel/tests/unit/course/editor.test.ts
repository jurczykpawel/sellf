/** Seller's course editor: the changes it makes to `content_config` and how errors find their field. */
import { describe, expect, it } from 'vitest';
import { applyCourseOps } from '@/lib/course/apply';
import { fieldErrors, lessonNumber, moveOp, organizeOp, serverCourseErrors, translationChoices } from '@/lib/course/editor';
import { validateCourse } from '@/lib/course/schema';
import { course, flat } from './fixture';
import type { ProductContentConfig } from '@/types';

type Course = Required<Pick<ProductContentConfig, 'sections' | 'content_items'>>;
const edit = (config: unknown, ...ops: unknown[]) => {
  const result = applyCourseOps(config, ops, { draft: true });
  if (!result.success) throw new Error(JSON.stringify(result.errors));
  return result.config as Course;
};
const lessons = (config: Course, lang: string) => config.sections.filter(s => s.lang === lang).flatMap(s => s.lessons);

describe('arranging a plain list and going back', () => {
  it('proposes one section and one lesson per material, leaving materials as they were', () => {
    const before = flat() as Course;
    const after = edit(before, organizeOp(before, 'pl', 'Kurs'));
    expect(after.sections).toHaveLength(1);
    expect(after.sections[0]).toMatchObject({ lang: 'pl', title: 'Kurs' });
    expect(after.sections[0].lessons.map(l => l.title)).toEqual(before.content_items.map(i => i.title));
    expect(after.content_items).toEqual(before.content_items);
    expect(after.sections[0].lessons.every(l => /^[a-zA-Z0-9_-]{1,80}$/.test(l.id))).toBe(true);
    expect(validateCourse(after)).toEqual({});
  });

  it('keeps unfinished and temp- materials, which the save then points at', () => {
    const config = { content_items: [{ id: 'temp-1', type: 'video_embed', title: '', config: { embed_url: '' }, order: 1, is_active: true }] };
    const after = edit(config, organizeOp(config as never, 'en', 'Course'));
    expect(after.content_items[0].id).toBe('temp-1');
    expect(Object.keys(validateCourse(after))).toContain('content_items.0.title');
  });

  it('flatten keeps the course order and drops the layout', () => {
    const before = course() as Course;
    const after = edit(before, { op: 'flatten' });
    expect(after).not.toHaveProperty('sections');
    expect(after.content_items.map(i => i.id)).toEqual(before.content_items.map(i => i.id));
  });
});

describe('moving', () => {
  const start = course() as Course;
  it('moves a lesson up and down inside its section and stops at the ends', () => {
    const down = edit(start, moveOp(start, { lang: 'pl', lessonId: 'l1' }, 1));
    expect(lessons(down, 'pl').map(l => l.id).slice(0, 3)).toEqual(['l2', 'l1', 'l3']);
    const up = edit(down, moveOp(down, { lang: 'pl', lessonId: 'l1' }, -1));
    expect(up.sections).toEqual(start.sections);
    expect(moveOp(start, { lang: 'pl', lessonId: 'l1' }, -1)).toBeNull();
    expect(moveOp(start, { lang: 'pl', lessonId: 'l3' }, 1)).toBeNull();
  });

  it('moves a section among the sections of its language only', () => {
    const after = edit(start, moveOp(start, { sectionId: 'pl-start' }, 1));
    expect(after.sections.map(s => s.id)).toEqual(['pl-main', 'pl-start', 'en-start', 'en-main']);
    expect(moveOp(start, { sectionId: 'pl-main' }, 1)).toBeNull();
  });

  it('moves a material inside its lesson', () => {
    const two = edit(start, { op: 'move_item', id: 'pl2', lang: 'pl', lesson_id: 'l1', before_id: null });
    const after = edit(two, moveOp(two, { lang: 'pl', lessonId: 'l1', itemId: 'pl2' }, -1));
    expect(after.sections[0].lessons[0].item_ids).toEqual(['pl2', 'pl1']);
  });

  it('numbers lessons of one language continuously', () => {
    expect(lessonNumber(start, 'pl', 'l4')).toEqual({ n: 4, total: 9 });
    const moved = edit(start, { op: 'move_lesson', lang: 'pl', id: 'l1', section_id: 'pl-main', before_id: null });
    expect(lessonNumber(moved, 'pl', 'l1')).toEqual({ n: 9, total: 9 });
  });
});

describe('translations', () => {
  it('offers lessons of the other language that have no translation yet', () => {
    const config = edit(course(), { op: 'move_item', id: 'en9', lang: 'en', lesson_id: 'l8', before_id: null }, { op: 'remove_lesson', lang: 'en', id: 'l9' });
    expect(translationChoices(config, 'en').map(l => l.id)).toEqual(['l9']);
    expect(translationChoices(config, 'pl')).toEqual([]);
    const linked = edit(config, {
      op: 'add_lesson', section_id: 'en-main', before_id: null, lesson: { id: 'l9', title: 'Nine', item_ids: ['n1'] },
      items: [{ id: 'n1', type: 'markdown_text', title: 'T', is_active: true, config: { markdown: 'x' } }],
    });
    expect(validateCourse(linked)).toEqual({});
  });
});

describe('errors at their fields', () => {
  const config = course() as Course;
  it('keys errors by stable identifiers and says where the field is', () => {
    const found = fieldErrors(config, {
      'sections.1.lessons.2.title': ['title_length'], 'sections.0.title': ['title_length'],
      'content_items.3.config.embed_url': ['invalid_url'], '': ['too_large'],
    });
    expect(found).toEqual([
      { field: 'lesson:pl:l6:title', code: 'title_length', lang: 'pl', sectionId: 'pl-main', lessonId: 'l6' },
      { field: 'section:pl-start:title', code: 'title_length', lang: 'pl', sectionId: 'pl-start' },
      { field: 'item:pl4:url', code: 'invalid_url', lang: 'pl', sectionId: 'pl-main', lessonId: 'l4' },
      { field: 'course', code: 'too_large' },
    ]);
  });

  it('reads the paths of a refused save', () => {
    expect(serverCourseErrors({ _errors: ['content_config.sections.0.lessons.2.title: title_length', 'name is required'], 'content_config.sections': ['required'] }))
      .toEqual({ 'sections.0.lessons.2.title': ['title_length'], sections: ['required'] });
    expect(serverCourseErrors({ name: ['x'] })).toEqual({});
  });
});
