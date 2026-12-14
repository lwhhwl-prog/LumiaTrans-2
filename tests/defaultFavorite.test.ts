import { describe, it, expect } from 'vitest';
import {
  PERSONAL_BOOK_ID,
  PRESET_WORDBOOK_CATALOG,
  applyPresetBookOverride,
  getNextDefaultBookIdOnDelete,
  isWordInPresetBook,
  resolveDefaultFavoriteBookMeta,
  resolveEffectiveDefaultBookId,
  toggleWordInPresetBookOverride,
} from '../src/shared/defaultFavorite';

describe('defaultFavorite shared helpers', () => {
  it('resolves personal, custom, and all 11 built-in preset exam wordbooks as valid default favorites', () => {
    const customBooks = [{ id: 'custom-ai', name: 'AI 论文词本', isCustom: true }];

    expect(resolveEffectiveDefaultBookId('my-favorites', customBooks)).toBe('my-favorites');
    expect(resolveEffectiveDefaultBookId('custom-ai', customBooks)).toBe('custom-ai');
    for (const preset of PRESET_WORDBOOK_CATALOG) {
      expect(resolveEffectiveDefaultBookId(preset.id, customBooks)).toBe(preset.id);
      const meta = resolveDefaultFavoriteBookMeta(preset.id, customBooks);
      expect(meta).toEqual({ id: preset.id, name: preset.name, kind: 'preset' });
    }
    expect(resolveEffectiveDefaultBookId('deleted-custom-99', customBooks)).toBe(PERSONAL_BOOK_ID);
  });

  it('toggles a new word into and out of a preset exam wordbook cleanly', () => {
    const first = toggleWordInPresetBookOverride({
      word: 'ubiquitous',
      chapter: 'The Economist',
      baseHasWord: false,
      override: null,
    });
    expect(first.saved).toBe(true);
    expect(first.nextOverride?.added).toEqual([['ubiquitous', 'The Economist']]);
    expect(first.nextOverride?.removed).toEqual([]);
    expect(
      isWordInPresetBook({ word: 'Ubiquitous', baseHasWord: false, override: first.nextOverride }),
    ).toBe(true);

    const second = toggleWordInPresetBookOverride({
      word: 'ubiquitous',
      chapter: 'The Economist',
      baseHasWord: false,
      override: first.nextOverride,
    });
    expect(second.saved).toBe(false);
    expect(second.nextOverride).toBeNull();
    expect(
      isWordInPresetBook({ word: 'ubiquitous', baseHasWord: false, override: second.nextOverride }),
    ).toBe(false);
  });

  it('removes and restores an existing base word inside a preset exam wordbook cleanly', () => {
    const removed = toggleWordInPresetBookOverride({
      word: 'abandon',
      baseHasWord: true,
      override: null,
    });
    expect(removed.saved).toBe(false);
    expect(removed.nextOverride?.removed).toEqual(['abandon']);
    expect(
      isWordInPresetBook({ word: 'abandon', baseHasWord: true, override: removed.nextOverride }),
    ).toBe(false);

    const restored = toggleWordInPresetBookOverride({
      word: 'abandon',
      baseHasWord: true,
      override: removed.nextOverride,
    });
    expect(restored.saved).toBe(true);
    expect(restored.nextOverride).toBeNull();
    expect(
      isWordInPresetBook({ word: 'abandon', baseHasWord: true, override: restored.nextOverride }),
    ).toBe(true);
  });

  it('merges preset overrides without mutating base words and puts newly bookmarked words first', () => {
    const base: Array<string | [string, string]> = ['abandon', ['ability', 'Unit 1'], 'able'];
    const merged = applyPresetBookOverride(base, {
      added: [['amortize', 'Financial Times']],
      removed: ['ability'],
    });
    expect(base).toHaveLength(3);
    expect(merged).toEqual([['amortize', 'Financial Times'], 'abandon', 'able']);
  });

  it('falls back to my-favorites when the deleted custom wordbook was the default favorite', () => {
    expect(getNextDefaultBookIdOnDelete('custom-1', 'custom-1')).toBe('my-favorites');
    expect(getNextDefaultBookIdOnDelete('preset-ielts', 'custom-1')).toBe('preset-ielts');
  });
});
