import { describe, expect, it } from 'vitest';
import { applyCourseOps } from '@/lib/course/apply';
import type { ProductContentConfig } from '@/types';
import { course, flat } from './fixture';

function ok(ops: unknown[], config: ProductContentConfig = course()) {
  const result = applyCourseOps(config, ops);
  if (!result.success) throw new Error(JSON.stringify(result.errors));
  return result.config;
}
function errors(ops: unknown[], config: ProductContentConfig = course()) {
  const before = structuredClone(config);
  const result = applyCourseOps(config, ops);
  expect(config).toEqual(before);
  if (result.success) throw new Error('expected errors');
  return result.errors;
}
const ids = (c: ProductContentConfig) => c.content_items!.map(i => i.id);
const orders = (c: ProductContentConfig) => c.content_items!.map(i => i.order);
const section = (c: ProductContentConfig, id: string) => c.sections!.find(s => s.id === id)!;
const lessonIds = (c: ProductContentConfig, id: string) => section(c, id).lessons.map(l => l.id);
const sequence = Array.from({ length: 18 }, (_, i) => i + 1);
const note = (id: string) => ({ id, type: 'markdown_text', title: 'Prompt', is_active: true, config: { markdown: 'Text' } });

describe('course operations', () => {
  it('organize assigns the flat materials, renames them and keeps config and localized', () => {
    const source = flat();
    source.content_items!.reverse();
    const next = ok([{ op: 'organize', sections: course().sections, item_titles: [{ id: 'en1', title: 'Installing' }] }], source);
    expect(ids(next)).toEqual(ids(course()));
    expect(orders(next)).toEqual(sequence);
    expect(next.content_items![9].title).toBe('Installing');
    expect(next.content_items![0].config).toEqual(course().content_items![0].config);
    expect((next as Record<string, unknown>).localized).toEqual({ pl: { note: 'kept' } });
  });

  it('add_section and rename_section', () => {
    const next = ok([
      { op: 'add_section', id: 'pl-extra', lang: 'pl', title: 'Extra', before_id: 'pl-main' },
      { op: 'rename_section', id: 'pl-start', title: 'Start' },
    ]);
    expect(next.sections!.map(s => s.id)).toEqual(['pl-start', 'pl-extra', 'pl-main', 'en-start', 'en-main']);
    expect(section(next, 'pl-start').title).toBe('Start');
  });

  it('add_lesson with new materials and rename_lesson', () => {
    const next = ok([
      { op: 'add_lesson', section_id: 'pl-start', before_id: 'l1', lesson: { id: 'palette', title: 'Palette', item_ids: ['p10'] }, items: [note('p10')] },
      { op: 'rename_lesson', lang: 'en', id: 'l1', title: 'First steps' },
    ]);
    expect(lessonIds(next, 'pl-start')).toEqual(['palette', 'l1', 'l2', 'l3']);
    expect(ids(next)[0]).toBe('p10');
    expect(orders(next)).toEqual([...sequence, 19]);
    expect(section(next, 'en-start').lessons[0].title).toBe('First steps');
    expect(section(next, 'pl-start').lessons[1].title).toBe('Lesson 1');
  });

  it('add_lesson moves listed existing materials; the emptied lesson is removed in the same batch', () => {
    const next = ok([
      { op: 'add_lesson', section_id: 'pl-main', before_id: null, lesson: { id: 'joined', title: 'Joined', item_ids: ['pl1'] }, items: [] },
      { op: 'remove_lesson', lang: 'pl', id: 'l1' },
    ]);
    expect(section(next, 'pl-main').lessons.at(-1)!.item_ids).toEqual(['pl1']);
    expect(next.content_items).toHaveLength(18);
  });

  it('add_item and edit_item merge config, keep extensions and drop fields of the old type', () => {
    const next = ok([
      { op: 'add_item', lang: 'pl', lesson_id: 'l1', before_id: 'pl1', item: { ...note('p10'), description: 'Old' } },
      { op: 'edit_item', id: 'pl3', changes: { title: 'Video', config: { loop: true, autoplay: null } } },
      { op: 'edit_item', id: 'p10', changes: { description: null } },
      { op: 'edit_item', id: 'en3', changes: { type: 'external_link', config: { url: 'https://example.com/a' } } },
    ]);
    const item = (id: string) => next.content_items!.find(i => i.id === id)!;
    expect(section(next, 'pl-start').lessons[0].item_ids).toEqual(['p10', 'pl1']);
    expect(item('pl3').config).toEqual({ embed_url: 'https://youtu.be/AbC123xYz_0', legacy_flag: 'kept', loop: true });
    expect(item('p10')).not.toHaveProperty('description');
    expect(item('en3').config).toEqual({ url: 'https://example.com/a', legacy_flag: 'kept' });
  });

  it('move_section, move_lesson and move_item keep localized and item config', () => {
    const next = ok([
      { op: 'move_section', id: 'pl-main', before_id: 'pl-start' },
      { op: 'move_lesson', lang: 'pl', id: 'l2', section_id: 'pl-main', before_id: null },
      { op: 'move_item', id: 'pl3', lang: 'pl', lesson_id: 'l1', before_id: null },
      { op: 'remove_lesson', lang: 'pl', id: 'l3' },
    ]);
    expect(ids(next).slice(0, 9)).toEqual(['pl4', 'pl5', 'pl6', 'pl7', 'pl8', 'pl9', 'pl2', 'pl1', 'pl3']);
    expect(orders(next)).toEqual(sequence);
    expect(next.content_items![6].config).toEqual(course().content_items![1].config);
    expect((next as Record<string, unknown>).localized).toEqual({ pl: { note: 'kept' } });
    expect(lessonIds(next, 'en-start')).toEqual(['l1', 'l2', 'l3']);
  });

  it('remove_item, remove_lesson and remove_section', () => {
    const next = ok([
      ...[1, 2, 3].flatMap(n => [{ op: 'remove_item', id: `en${n}` }, { op: 'remove_lesson', lang: 'en', id: `l${n}` }]),
      { op: 'remove_section', id: 'en-start' },
    ]);
    expect(next.sections!.map(s => s.id)).toEqual(['pl-start', 'pl-main', 'en-main']);
    expect(next.content_items).toHaveLength(15);
    expect(orders(next)).toEqual(sequence.slice(0, 15));
  });

  it('flatten removes the layout and keeps materials in course order', () => {
    const source = course();
    source.content_items!.reverse();
    const next = ok([{ op: 'flatten' }], source);
    expect(next).not.toHaveProperty('sections');
    expect(ids(next)).toEqual(ids(course()));
    expect(orders(next)).toEqual(sequence);
    expect((next as Record<string, unknown>).localized).toEqual({ pl: { note: 'kept' } });
  });

  it.each([
    [[{ op: 'add_lesson', section_id: 'pl-start', before_id: null, lesson: { id: 'x', title: 'X', item_ids: ['pl1', 'ghost'] }, items: [] }], 'ops.0.lesson.item_ids.1', 'unknown_item'],
    [[{ op: 'add_item', lang: 'pl', lesson_id: 'l1', before_id: null, item: note('pl2') }], 'ops.0.item.id', 'duplicate_id'],
    [[{ op: 'add_section', id: 'pl-start', lang: 'pl', title: 'Again', before_id: null }], 'ops.0.id', 'duplicate_id'],
    [[{ op: 'add_lesson', section_id: 'pl-start', before_id: null, lesson: { id: 'l9', title: 'X', item_ids: [] }, items: [] }], 'ops.0.lesson.id', 'duplicate_id'],
    [[{ op: 'move_lesson', lang: 'pl', id: 'l1', section_id: 'en-start', before_id: null }], 'ops.0.section_id', 'unknown_section'],
    [[{ op: 'move_lesson', lang: 'pl', id: 'l1', section_id: 'pl-start', before_id: 'l1' }], 'ops.0.before_id', 'unknown_before'],
    [[{ op: 'move_section', id: 'pl-main', before_id: 'en-start' }], 'ops.0.before_id', 'unknown_before'],
    [[{ op: 'remove_lesson', lang: 'pl', id: 'l1' }], 'ops.0.id', 'not_empty'],
    [[{ op: 'remove_section', id: 'pl-start' }], 'ops.0.id', 'not_empty'],
    [[{ op: 'flatten' }, { op: 'rename_section', id: 'pl-start', title: 'X' }], 'ops.0.op', 'not_alone'],
    [[{ op: 'organize', sections: course().sections, item_titles: [] }], 'ops.0.op', 'already_a_course'],
    [[{ op: 'remove_item', id: 'pl1' }], 'sections.0.lessons.0.item_ids', 'lesson_items_count'],
    [[{ op: 'rename_section', id: 'pl-start', title: '   ' }], 'ops.0.title', 'title_length'],
    [[{ op: 'add_section', id: 'bad id', lang: 'pl', title: 'X', before_id: null }], 'ops.0.id', 'invalid_id'],
    [[{ op: 'edit_item', id: 'pl3', changes: { config: { markdown: 'foreign' } } }], 'ops.0.changes.config.markdown', 'unknown_key'],
    [[{ op: 'add_item', lang: 'pl', lesson_id: 'l1', before_id: null, item: { ...note('p10'), config: { markdown: 'x', extra: 1 } } }], 'ops.0.item.config.extra', 'unknown_key'],
  ] as const)('rejects %j at %s', (ops, path, code) => {
    expect(errors([...ops])[path]).toContain(code);
  });

  it('refuses the whole batch when a later operation fails', () => {
    expect(errors([{ op: 'rename_section', id: 'pl-start', title: 'New' }, { op: 'remove_item', id: 'ghost' }])).toEqual({ 'ops.1.id': ['unknown_item'] });
  });

  it('a flat product accepts only organize', () => {
    expect(errors([{ op: 'flatten' }], flat())['ops.0.op']).toEqual(['not_a_course']);
  });

  it('keeps the last section until flatten', () => {
    const one: ProductContentConfig = { sections: [{ id: 's', lang: 'pl', title: 'S', lessons: [] }], content_items: [] };
    expect(errors([{ op: 'remove_section', id: 's' }], one)['ops.0.id']).toEqual(['last_section']);
  });

  it('refuses unknown operations, extra fields and empty or oversized batches', () => {
    expect(errors([{ op: 'destroy' }])).toHaveProperty(['ops.0.op']);
    expect(errors([{ op: 'flatten', force: true }])['ops.0']).toEqual(['unknown_key']);
    expect(errors([])).toHaveProperty('ops');
    expect(errors(Array(101).fill({ op: 'flatten' }))).toHaveProperty('ops');
  });
});
