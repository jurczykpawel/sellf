import { describe, it, expect } from 'vitest';
import { duplicateProductDraft, duplicateSlug, normalizeSlugBase } from '@/lib/product-duplicate';
import { validateSlug } from '@/lib/validations/product';
import type { Product } from '@/types';

const source = {
  id: 'e3000000-0000-4000-a000-000000000001', slug: 'warsztat', name: 'Warsztat', created_at: 'x', updated_at: 'y',
  event_mode: true,
  sessions: [{
    id: 'e3000000-0000-4000-a000-0000000000a1', starts_at: '2099-01-10T09:00:00+00:00', timezone: 'Europe/Warsaw', sales_open: true, sort: 0,
    tiers: [{ id: 'e3000000-0000-4000-a000-0000000000b1', label: 'Early', price: 47, seats: 30, sort: 0 }, { id: 'e3000000-0000-4000-a000-0000000000b2', label: 'Late', price: 67, seats: null, sort: 1 }],
  }],
} as unknown as Product;

describe('duplicateProductDraft', () => {
  it('drops product identity and renames the copy', () => {
    const copy = duplicateProductDraft(source, '[COPY] ');
    expect(copy.id).toBe(''); expect(copy.slug).toBe('warsztat-kopia'); expect(copy.name).toBe('[COPY] Warsztat');
  });
  it('keeps sessions and tiers but without the source ids', () => {
    const copy = duplicateProductDraft(source, '[COPY] ');
    expect(copy.sessions).toHaveLength(1);
    expect(copy.sessions![0]).not.toHaveProperty('id');
    expect(copy.sessions![0].tiers.map(t => t.label)).toEqual(['Early', 'Late']);
    for (const t of copy.sessions![0].tiers) expect(t).not.toHaveProperty('id');
    expect(source.sessions![0].id).toBeDefined();
  });
  it('starts the copy of an archived product outside the archive', () => {
    const copy = duplicateProductDraft({ ...source, archived_at: '2026-12-01T10:00:00Z', is_active: false } as Product, '[COPY] ');
    expect(copy.archived_at ?? null).toBeNull();
  });
});

describe('duplicateSlug', () => {
  it('names the copy after the original', () => expect(duplicateSlug('kurs-ai')).toBe('kurs-ai-kopia'));
  it('adds a number while the address is taken', () => {
    expect(duplicateSlug('kurs-ai', new Set(['kurs-ai-kopia']))).toBe('kurs-ai-kopia-2');
    expect(duplicateSlug('kurs-ai', new Set(['kurs-ai-kopia', 'kurs-ai-kopia-2']))).toBe('kurs-ai-kopia-3');
  });
  it('stays a valid address of at most 80 characters', () => {
    const long = `${'a'.repeat(79)}-b`;
    for (const taken of [new Set<string>(), new Set([duplicateSlug(long)])]) {
      const slug = duplicateSlug(long, taken);
      expect(slug.length).toBeLessThanOrEqual(80);
      expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });
  it('normalizes a stored address the database allows but validateSlug refuses', () => {
    expect(duplicateSlug('Kurs_AI--Stary')).toBe('kurs-ai-stary-kopia');
    expect(normalizeSlugBase('Kurs_AI--Stary')).toBe('kurs-ai-stary');
    expect(validateSlug(duplicateSlug('Kurs_AI--Stary', new Set(['kurs-ai-stary-kopia']))).isValid).toBe(true);
  });
  it('clips a 100-character address so the suffix fits the limit', () => {
    const slug = duplicateSlug('x'.repeat(100));
    expect(slug.length).toBeLessThanOrEqual(80);
    expect(validateSlug(slug).isValid).toBe(true);
    expect(duplicateSlug('Y_'.repeat(50), new Set([duplicateSlug('Y_'.repeat(50))])).length).toBeLessThanOrEqual(80);
  });
  it('uses the suffix of the panel language', () => {
    expect(duplicateSlug('kurs-ai', new Set(), '-copy')).toBe('kurs-ai-copy');
    expect(duplicateProductDraft(source, '[COPY] ', new Set(), '-copy').slug).toBe('warsztat-copy');
  });
  it('the draft takes the free address', () => {
    expect(duplicateProductDraft(source, '[COPY] ', new Set(['warsztat-kopia'])).slug).toBe('warsztat-kopia-2');
  });
});
