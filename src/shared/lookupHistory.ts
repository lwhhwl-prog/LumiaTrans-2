/**
 * Lumina Translate — Browser-style Back / Forward Lookup History Stack
 *
 * Shared across Web Studio selection popover, Chrome Extension in-page popover,
 * and Chrome Extension toolbar popup.
 *
 * Semantics:
 * - Session-persistent bounded stack (default 25 entries).
 * - Consecutive duplicate queries (case/whitespace-normalized) update in place
 *   without pushing redundant entries.
 * - Navigating mid-stack and issuing a new query truncates the forward branch,
 *   matching standard browser Back/Forward history.
 * - Stores rich result snapshots so Back/Forward navigation replays in 0ms
 *   with zero extra network requests or lookup-count inflation.
 */

export const DEFAULT_LOOKUP_HISTORY_MAX = 25;

export interface LookupHistoryEntry<TSnapshot = unknown> {
  key: string;
  sourceText: string;
  snapshot: TSnapshot;
  updatedAt: number;
}

export interface LookupHistoryState<TSnapshot = unknown> {
  entries: LookupHistoryEntry<TSnapshot>[];
  index: number;
  maxSize: number;
}

export interface LookupHistoryMeta<TSnapshot = unknown> {
  canBack: boolean;
  canForward: boolean;
  prevEntry: LookupHistoryEntry<TSnapshot> | null;
  nextEntry: LookupHistoryEntry<TSnapshot> | null;
  currentEntry: LookupHistoryEntry<TSnapshot> | null;
  backPreview: string;
  forwardPreview: string;
  size: number;
  index: number;
}

export function normalizeLookupHistoryKey(sourceText: string): string {
  return String(sourceText || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function formatHistoryPreview(text: string, maxChars = 16): string {
  const compact = String(text || '').trim().replace(/\s+/g, ' ');
  if (!compact) return '';
  const chars = Array.from(compact);
  if (chars.length <= maxChars) return compact;
  return `${chars.slice(0, maxChars).join('')}…`;
}

export function createLookupHistory<TSnapshot = unknown>(
  maxSize = DEFAULT_LOOKUP_HISTORY_MAX,
): LookupHistoryState<TSnapshot> {
  return {
    entries: [],
    index: -1,
    maxSize: Math.max(2, Math.floor(maxSize) || DEFAULT_LOOKUP_HISTORY_MAX),
  };
}

export function pushLookupHistory<TSnapshot>(
  state: LookupHistoryState<TSnapshot>,
  sourceText: string,
  snapshot: TSnapshot,
  now = Date.now(),
): LookupHistoryState<TSnapshot> {
  const cleanText = String(sourceText || '').trim();
  const key = normalizeLookupHistoryKey(cleanText);
  if (!key) return state;

  const current = state.index >= 0 && state.index < state.entries.length ? state.entries[state.index] : null;
  if (current && current.key === key) {
    const nextEntries = state.entries.slice();
    nextEntries[state.index] = {
      key,
      sourceText: cleanText,
      snapshot,
      updatedAt: now,
    };
    return {
      ...state,
      entries: nextEntries,
    };
  }

  const head = state.index >= 0 ? state.entries.slice(0, Math.min(state.entries.length, state.index + 1)) : [];
  const lastInHead = head.length > 0 ? head[head.length - 1] : null;
  if (lastInHead && lastInHead.key === key) {
    head[head.length - 1] = {
      key,
      sourceText: cleanText,
      snapshot,
      updatedAt: now,
    };
    return {
      ...state,
      entries: head,
      index: head.length - 1,
    };
  }

  head.push({
    key,
    sourceText: cleanText,
    snapshot,
    updatedAt: now,
  });

  const overflow = head.length - state.maxSize;
  const trimmed = overflow > 0 ? head.slice(overflow) : head;

  return {
    ...state,
    entries: trimmed,
    index: trimmed.length - 1,
  };
}

export function enterFreshLookupSlot<TSnapshot>(
  state: LookupHistoryState<TSnapshot>,
): LookupHistoryState<TSnapshot> {
  if (state.entries.length === 0) return state;
  return {
    ...state,
    index: state.entries.length,
  };
}

export function updateLookupHistorySnapshot<TSnapshot>(
  state: LookupHistoryState<TSnapshot>,
  sourceText: string,
  updater: (prev: TSnapshot) => TSnapshot,
  now = Date.now(),
): LookupHistoryState<TSnapshot> {
  const key = normalizeLookupHistoryKey(sourceText);
  if (!key || state.index < 0 || state.index >= state.entries.length) {
    return state;
  }
  const current = state.entries[state.index];
  if (!current || current.key !== key) {
    return state;
  }
  const nextEntries = state.entries.slice();
  nextEntries[state.index] = {
    ...current,
    snapshot: updater(current.snapshot),
    updatedAt: now,
  };
  return {
    ...state,
    entries: nextEntries,
  };
}

export function stepLookupHistory<TSnapshot>(
  state: LookupHistoryState<TSnapshot>,
  delta: -1 | 1,
): { state: LookupHistoryState<TSnapshot>; entry: LookupHistoryEntry<TSnapshot> | null } {
  const targetIndex = state.index + delta;
  if (targetIndex < 0 || targetIndex >= state.entries.length) {
    return { state, entry: null };
  }
  const nextState: LookupHistoryState<TSnapshot> = {
    ...state,
    index: targetIndex,
  };
  return {
    state: nextState,
    entry: nextState.entries[targetIndex] ?? null,
  };
}

export function getLookupHistoryMeta<TSnapshot>(
  state: LookupHistoryState<TSnapshot>,
): LookupHistoryMeta<TSnapshot> {
  const size = state.entries.length;
  const index = state.index;
  const canBack = index > 0 && index <= size;
  const canForward = index >= 0 && index < size - 1;
  const prevEntry = canBack ? state.entries[index - 1] : null;
  const nextEntry = canForward ? state.entries[index + 1] : null;
  const currentEntry = index >= 0 && index < size ? state.entries[index] : null;

  return {
    canBack,
    canForward,
    prevEntry,
    nextEntry,
    currentEntry,
    backPreview: prevEntry ? formatHistoryPreview(prevEntry.sourceText) : '',
    forwardPreview: nextEntry ? formatHistoryPreview(nextEntry.sourceText) : '',
    size,
    index,
  };
}

export function restoreLookupHistory<TSnapshot>(
  raw: unknown,
  maxSize = DEFAULT_LOOKUP_HISTORY_MAX,
): LookupHistoryState<TSnapshot> {
  const base = createLookupHistory<TSnapshot>(maxSize);
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as { entries?: unknown; index?: unknown };
  if (!Array.isArray(obj.entries)) return base;

  const validEntries: LookupHistoryEntry<TSnapshot>[] = [];
  for (const item of obj.entries) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<LookupHistoryEntry<TSnapshot>>;
    const cleanText = String(rec.sourceText || '').trim();
    const key = normalizeLookupHistoryKey(cleanText);
    if (!key) continue;
    validEntries.push({
      key,
      sourceText: cleanText,
      snapshot: rec.snapshot as TSnapshot,
      updatedAt: typeof rec.updatedAt === 'number' ? rec.updatedAt : Date.now(),
    });
  }

  const trimmed =
    validEntries.length > base.maxSize
      ? validEntries.slice(validEntries.length - base.maxSize)
      : validEntries;

  if (trimmed.length === 0) return base;

  const rawIndex = typeof obj.index === 'number' ? Math.floor(obj.index) : trimmed.length - 1;
  const adjustedIndex =
    validEntries.length > base.maxSize
      ? rawIndex - (validEntries.length - base.maxSize)
      : rawIndex;
  const clampedIndex = Math.max(0, Math.min(trimmed.length - 1, adjustedIndex));

  return {
    entries: trimmed,
    index: clampedIndex,
    maxSize: base.maxSize,
  };
}
