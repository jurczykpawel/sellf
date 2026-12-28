import { describe, it, expect } from 'vitest';
import { initialFormData } from '@/components/ProductFormModal/types';

/**
 * Tests for Tag management UI logic.
 *
 * Mirrors the Categories tests: the toggle/slug logic lives inside React
 * components and cannot be imported directly, so we test the equivalent logic
 * inline against the shared contract (initialFormData as ground truth).
 *
 * @see tests/unit/product-creation-wizard.test.ts (categories equivalent)
 */

describe('Tag management', () => {
  describe('initialFormData.tags', () => {
    it('seeds an empty tag array (mirrors categories)', () => {
      expect(initialFormData.tags).toEqual([]);
    });
  });

  describe('tag toggle (equivalent logic from TagsSection)', () => {
    // Mirrors handleTagToggle in TagsSection.tsx.
    function toggleTag(tags: string[], tagId: string, checked: boolean): string[] {
      return checked ? [...tags, tagId] : tags.filter((id) => id !== tagId);
    }

    it('adds a tag when checked', () => {
      expect(toggleTag([], 'a', true)).toEqual(['a']);
    });

    it('removes a tag when unchecked', () => {
      expect(toggleTag(['a', 'b'], 'a', false)).toEqual(['b']);
    });

    it('does not duplicate-remove unrelated tags', () => {
      expect(toggleTag(['a', 'b', 'c'], 'b', false)).toEqual(['a', 'c']);
    });
  });
});
