/**
 * Lumina Translate — Shared Default-Favorite Wordbook & Preset Override Logic
 *
 * Pure, dependency-free helpers shared by the Chrome Extension (background SW,
 * offline wordbook workbench, content script, bilingual reader) and unit tests
 * so EVERY wordbook — personal ("my-favorites"), custom user wordbooks, AND all
 * 11 built-in exam wordbooks — can act as the default favorite wordbook with
 * deterministic add/remove overrides and instant fallback on deletion.
 */

export interface PresetWordbookMeta {
  id: string;
  name: string;
  category: string;
}

export type WordbookWordItem = string | [string, string];

export interface PresetBookOverride {
  added: Array<[string, string]>;
  removed: string[];
}

export type PresetBookOverridesMap = Record<string, PresetBookOverride>;

export interface MinimalBookRef {
  id: string;
  name?: string;
  isPersonal?: boolean;
  isCustom?: boolean;
  isPreset?: boolean;
}

export type DefaultFavoriteKind = 'personal' | 'custom' | 'preset';

export interface ResolvedFavoriteBookMeta {
  id: string;
  name: string;
  kind: DefaultFavoriteKind;
}

export const PERSONAL_BOOK_ID = 'my-favorites';
export const PERSONAL_BOOK_NAME = '我的生词本';

/**
 * Canonical catalog of the 11 bundled offline exam wordbooks so background SW,
 * content script, and reader always know preset book names even before
 * `data/wordbooks.json` is fetched.
 */
export const PRESET_WORDBOOK_CATALOG: readonly PresetWordbookMeta[] = Object.freeze([
  { id: 'preset-primary', name: '小学核心词汇', category: 'k12' },
  { id: 'preset-junior', name: '初中中考核心词', category: 'k12' },
  { id: 'preset-senior', name: '高中高考核心词', category: 'k12' },
  { id: 'preset-cet4', name: '大学英语四级 (CET-4)', category: 'university' },
  { id: 'preset-cet6', name: '大学英语六级 (CET-6)', category: 'university' },
  { id: 'preset-kaoyan', name: '考研英语核心词', category: 'university' },
  { id: 'preset-toefl', name: '托福核心词汇 (TOEFL)', category: 'abroad' },
  { id: 'preset-toefl-xdf', name: '新东方托福核心 · 词以类记', category: 'abroad' },
  { id: 'preset-ielts', name: '雅思核心词汇 (IELTS)', category: 'abroad' },
  { id: 'preset-gre', name: 'GRE 红宝书精选', category: 'abroad' },
  { id: 'preset-toeic', name: '托业商务全量词 (TOEIC)', category: 'career' },
]);

export function normalizeFavoriteWordKey(text: unknown): string {
  return String(text || '')
    .trim()
    .replace(/^[\s"'`“”‘’.,!?;:()[\]{}<>]+|[\s"'`“”‘’.,!?;:()[\]{}<>]+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function getPresetWordbookMeta(
  bookId: string,
  extraPresetBooks?: readonly MinimalBookRef[],
): PresetWordbookMeta | null {
  const clean = String(bookId || '').trim();
  if (!clean) return null;
  if (Array.isArray(extraPresetBooks)) {
    const found = extraPresetBooks.find((b) => b && b.id === clean);
    if (found) {
      return {
        id: found.id,
        name: String(found.name || clean),
        category: 'preset',
      };
    }
  }
  const hit = PRESET_WORDBOOK_CATALOG.find((b) => b.id === clean);
  return hit ? { ...hit } : null;
}

export function isPresetWordbookId(
  bookId: string,
  extraPresetBooks?: readonly MinimalBookRef[],
): boolean {
  return getPresetWordbookMeta(bookId, extraPresetBooks) !== null;
}

/**
 * Resolves the effective default favorite wordbook ID across personal, custom,
 * and preset wordbooks. Falls back to `my-favorites` if the stored ID no longer
 * exists (e.g., deleted custom wordbook).
 */
export function resolveEffectiveDefaultBookId(
  wantedId: unknown,
  customBooks: readonly MinimalBookRef[] = [],
  presetBooks: readonly MinimalBookRef[] = PRESET_WORDBOOK_CATALOG,
): string {
  const clean = String(wantedId || '').trim();
  if (!clean || clean === PERSONAL_BOOK_ID) return PERSONAL_BOOK_ID;
  if (Array.isArray(customBooks) && customBooks.some((b) => b && b.id === clean)) {
    return clean;
  }
  if (Array.isArray(presetBooks) && presetBooks.some((b) => b && b.id === clean)) {
    return clean;
  }
  if (PRESET_WORDBOOK_CATALOG.some((b) => b.id === clean)) {
    return clean;
  }
  return PERSONAL_BOOK_ID;
}

export function resolveDefaultFavoriteBookMeta(
  wantedId: unknown,
  customBooks: readonly MinimalBookRef[] = [],
  presetBooks: readonly MinimalBookRef[] = PRESET_WORDBOOK_CATALOG,
): ResolvedFavoriteBookMeta {
  const clean = String(wantedId || '').trim();
  if (!clean || clean === PERSONAL_BOOK_ID) {
    return { id: PERSONAL_BOOK_ID, name: PERSONAL_BOOK_NAME, kind: 'personal' };
  }
  const custom = Array.isArray(customBooks)
    ? customBooks.find((b) => b && b.id === clean)
    : undefined;
  if (custom) {
    return {
      id: custom.id,
      name: String(custom.name || '自定义单词本'),
      kind: 'custom',
    };
  }
  const preset = getPresetWordbookMeta(clean, presetBooks);
  if (preset) {
    return {
      id: preset.id,
      name: preset.name,
      kind: 'preset',
    };
  }
  return { id: PERSONAL_BOOK_ID, name: PERSONAL_BOOK_NAME, kind: 'personal' };
}

export function sanitizePresetOverride(raw: unknown): PresetBookOverride {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const added: Array<[string, string]> = [];
  const addedSeen = new Set<string>();
  if (Array.isArray(obj.added)) {
    for (const item of obj.added) {
      const w = Array.isArray(item) ? String(item[0] || '').trim() : String(item || '').trim();
      const ch = Array.isArray(item) ? String(item[1] || '划词收藏').trim() : '划词收藏';
      const key = normalizeFavoriteWordKey(w);
      if (!key || addedSeen.has(key)) continue;
      addedSeen.add(key);
      added.push([w, ch || '划词收藏']);
    }
  }
  const removed: string[] = [];
  const removedSeen = new Set<string>();
  if (Array.isArray(obj.removed)) {
    for (const item of obj.removed) {
      const key = normalizeFavoriteWordKey(item);
      if (!key || removedSeen.has(key)) continue;
      removedSeen.add(key);
      removed.push(key);
    }
  }
  return { added, removed };
}

/**
 * Applies user add/remove overrides onto a preset exam wordbook's base words
 * without mutating the original array. Newly added words appear first so the
 * user immediately sees words they just bookmarked from webpages/reader.
 */
export function applyPresetBookOverride(
  baseWords: readonly WordbookWordItem[],
  override?: PresetBookOverride | null,
): WordbookWordItem[] {
  const clean = sanitizePresetOverride(override);
  if (clean.added.length === 0 && clean.removed.length === 0) {
    return Array.isArray(baseWords) ? baseWords.slice() : [];
  }
  const removedSet = new Set(clean.removed);
  const seen = new Set<string>();
  const out: WordbookWordItem[] = [];

  for (const [w, ch] of clean.added) {
    const key = normalizeFavoriteWordKey(w);
    if (!key || removedSet.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push([w, ch || '划词收藏']);
  }

  for (const item of baseWords || []) {
    const w = Array.isArray(item) ? item[0] : item;
    const key = normalizeFavoriteWordKey(w);
    if (!key || removedSet.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }

  return out;
}

export function isWordInPresetBook(params: {
  word: string;
  baseHasWord: boolean;
  override?: PresetBookOverride | null;
}): boolean {
  const key = normalizeFavoriteWordKey(params.word);
  if (!key) return false;
  const clean = sanitizePresetOverride(params.override);
  if (clean.removed.includes(key)) return false;
  if (clean.added.some(([w]) => normalizeFavoriteWordKey(w) === key)) return true;
  return Boolean(params.baseHasWord);
}

/**
 * Toggles a word inside a preset exam wordbook via overlay diff:
 * - Removing a base word records its key in `removed`.
 * - Adding a non-base word prepends `[word, chapter]` in `added`.
 * - Re-adding a previously removed base word clears it from `removed`.
 * - Returns `nextOverride: null` when both lists are empty so storage stays compact.
 */
export function toggleWordInPresetBookOverride(params: {
  word: string;
  chapter?: string;
  baseHasWord: boolean;
  override?: PresetBookOverride | null;
}): {
  saved: boolean;
  nextOverride: PresetBookOverride | null;
} {
  const cleanWord = String(params.word || '').trim();
  const key = normalizeFavoriteWordKey(cleanWord);
  const current = sanitizePresetOverride(params.override);
  if (!key) {
    return {
      saved: false,
      nextOverride:
        current.added.length > 0 || current.removed.length > 0 ? current : null,
    };
  }

  const currentlyPresent = isWordInPresetBook({
    word: cleanWord,
    baseHasWord: params.baseHasWord,
    override: current,
  });

  let nextAdded = current.added.filter(([w]) => normalizeFavoriteWordKey(w) !== key);
  let nextRemoved = current.removed.filter((k) => k !== key);
  let saved: boolean;

  if (currentlyPresent) {
    saved = false;
    if (params.baseHasWord) {
      nextRemoved = [...nextRemoved, key];
    }
  } else {
    saved = true;
    if (!params.baseHasWord) {
      const ch = String(params.chapter || '划词收藏').trim().slice(0, 28) || '划词收藏';
      nextAdded = [[cleanWord, ch], ...nextAdded];
    }
  }

  const isEmpty = nextAdded.length === 0 && nextRemoved.length === 0;
  return {
    saved,
    nextOverride: isEmpty ? null : { added: nextAdded, removed: nextRemoved },
  };
}

export function getNextDefaultBookIdOnDelete(
  currentDefaultId: unknown,
  deletedBookId: string,
): string {
  const cur = String(currentDefaultId || '').trim() || PERSONAL_BOOK_ID;
  if (cur === deletedBookId) return PERSONAL_BOOK_ID;
  return cur;
}
