/**
 * Lumina Translate v2.1 — Unified IndexedDB Storage Layer (`lumina_db_v2`)
 * Shared natively across Service Worker, Vocab Workbench, Document Reader, Popup, and Options.
 *
 * Object Stores:
 *  - meta            (keyPath: 'key')
 *  - dict_words        (keyPath: 'word', index 'sw')
 *  - dict_lemmas       (keyPath: 'inflected', index 'canonical')
 *  - dict_user_overlay (keyPath: 'word', indexes 'updatedAt', 'kind') — isolated user writeback layer
 *  - wordbook_items    (keyPath: ['bookId', 'seq'], indexes 'by_book', 'by_word', 'by_book_chapter')
 *  - wordbooks_meta    (keyPath: 'id', indexes 'category', 'sortOrder')
 *  - word_memory       (keyPath: 'word', indexes 'by_status', 'by_due', 'by_Saved')
 *  - study_logs        (keyPath: 'id', autoIncrement: true, indexes 'by_date', 'by_word')
 *  - documents         (keyPath: 'docId', index 'updatedAt')
 *  - tts_audio_cache   (keyPath: 'cacheKey', index 'lastAccessedAt')
 */

import {
  mergeMemorySnapshots,
  normalizeFsrsCard,
  type FsrsState,
  type MemoryStatus,
} from '../fsrs/index';
import { generateLemmaCandidates } from '../lemma/index';

export const LUMINA_DB_NAME = 'lumina_db_v2';
export const LUMINA_DB_VERSION = 2;

export const STORE_META = 'meta';
export const STORE_DICT_WORDS = 'dict_words';
export const STORE_DICT_LEMMAS = 'dict_lemmas';
export const STORE_DICT_USER_OVERLAY = 'dict_user_overlay';
export const STORE_WORDBOOK_ITEMS = 'wordbook_items';
export const STORE_WORDBOOKS_META = 'wordbooks_meta';
export const STORE_WORD_MEMORY = 'word_memory';
export const STORE_STUDY_LOGS = 'study_logs';
export const STORE_DOCUMENTS = 'documents';
export const STORE_TTS_AUDIO_CACHE = 'tts_audio_cache';

export const MAX_TTS_CACHE_ENTRIES = 400;
export const MAX_TTS_CACHE_BYTES = 35 * 1024 * 1024; // 35 MB

export interface MetaRecord {
  key: string;
  value: unknown;
  updatedAt: number;
}

export interface DictWordRecord {
  word: string;
  sw: string;
  p_uk?: string;
  p_us?: string;
  t?: string;
  d?: string;
  pos?: string;
  collins?: number;
  oxford?: number;
  tag?: string;
  bnc?: number;
  frq?: number;
  ex?: string;
  etym?: unknown;
  eg?: string;
  eg_zh?: string;
  [key: string]: unknown;
}

export interface DictLemmaRecord {
  inflected: string;
  canonical: string;
}

export type TrustedOverlaySource = 'youdao' | 'deepseek' | 'gemini' | 'qwen' | 'custom-openai';
export type DictOverlayKind = 'new' | 'enrich';

export const TRUSTED_OVERLAY_SOURCES = new Set<string>([
  'youdao',
  'deepseek',
  'gemini',
  'qwen',
  'custom-openai',
]);

export interface DictOverlayEtymology {
  summary?: string;
  mnemonic?: string;
  parts?: Array<{ text: string; kind: 'prefix' | 'root' | 'suffix'; gloss: string }>;
  cognates?: Array<{ word: string; gloss: string }>;
}

export interface DictUserOverlayRecord {
  word: string;
  sw: string;
  kind: DictOverlayKind;
  source: TrustedOverlaySource;
  model?: string;
  t?: string;
  d?: string;
  pos?: string;
  p_us?: string;
  p_uk?: string;
  etym?: DictOverlayEtymology;
  eg?: string;
  eg_zh?: string;
  createdAt: number;
  updatedAt: number;
}

export interface DictOverlayCandidateInput {
  word: string;
  source: string;
  model?: string;
  translation?: string;
  definition?: string;
  pos?: string;
  phoneticUs?: string;
  phoneticUk?: string;
  etymology?: {
    summary?: string;
    mnemonic?: string;
    parts?: Array<{ text?: string; part?: string; kind?: string; gloss?: string; meaning?: string }>;
    cognates?: Array<{ word?: string; gloss?: string }>;
  } | null;
  exampleEn?: string;
  exampleZh?: string;
}

export interface OverlayValidationResult {
  ok: boolean;
  reason?: string;
  normalizedWord?: string;
  source?: TrustedOverlaySource;
  cleaned?: {
    t?: string;
    d?: string;
    pos?: string;
    p_us?: string;
    p_uk?: string;
    etym?: DictOverlayEtymology;
    eg?: string;
    eg_zh?: string;
  };
}

export interface WordbookItemRecord {
  bookId: string;
  seq: number;
  word: string;
  chapter: string;
  tag?: string;
  note?: string;
}

export interface WordbookMetaRecord {
  id: string;
  name: string;
  category: string;
  sortOrder: number;
  wordCount: number;
  description?: string;
  isCustom?: boolean;
  chapters?: string[];
  createdAt: number;
  updatedAt: number;
}

export interface WordMemoryRecord {
  word: string;              // canonical lowercase English headword
  displayWord?: string;
  translation?: string;
  phoneticUs?: string;
  phoneticUk?: string;
  contextSentence?: string;
  contextSentenceZh?: string;
  sourceTitle?: string;
  sourceUrl?: string;
  sourceDomain?: string;
  etymologySummary?: string;
  etymologyMnemonic?: string;
  tags?: string[];
  // Unified FSRS memory state (shared across ALL wordbooks + personal vocab)
  status: MemoryStatus;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  state: FsrsState;
  lastReviewAt: number;
  nextReviewAt: number;
  reviewCount: number;
  lookupCount: number;
  isFavorited: 0 | 1;        // numeric 0|1 for valid IndexedDB compound index ['isFavorited', 'updatedAt']
  createdAt: number;
  updatedAt: number;
}

export interface StudyLogRecord {
  id?: number;
  dateKey: string;           // YYYY-MM-DD
  word: string;
  bookId?: string;
  grade: string;
  mode?: string;
  elapsedMs?: number;
  timestamp: number;
}

export interface SavedDocumentRecord {
  docId: string;
  fileName: string;
  format: 'pdf' | 'docx' | 'txt' | 'md';
  fileSize: number;
  pageCount: number;
  charCount: number;
  sentenceCount: number;
  detectedLang: 'zh-CN' | 'en-US';
  richMarkdown?: boolean;
  paragraphs: Array<{
    id: string;
    index: number;
    kind: 'heading' | 'paragraph' | 'math' | 'code' | 'blockquote' | 'list-item' | 'table' | 'hr';
    pageNumber?: number;
    text: string;
    headingLevel?: number;
    mathLatex?: string;
    mathTemplate?: string;
    mathLabels?: string[];
    codeLang?: string;
    listMarker?: string;
    listDepth?: number;
    tableRows?: string[][];
    tableAligns?: Array<'left' | 'center' | 'right'>;
    tableHasHeader?: boolean;
    tableRowCount?: number;
    tableColCount?: number;
    skipTranslation?: boolean;
    isMarkdown?: boolean;
    docxTarget?: {
      partPath: string;
      pIndex: number;
      zone: 'body' | 'table' | 'textbox' | 'header' | 'footer' | 'footnote' | 'endnote';
    };
    pdfBoxes?: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      pageWidth: number;
      pageHeight: number;
      fontSize: number;
      column: 'span' | 'left' | 'right';
      charWeight: number;
      lineRects: Array<{ x: number; y: number; w: number; h: number }>;
    }>;
    sentences: Array<{
      id: string;
      paragraphId: string;
      index: number;
      text: string;
      cellRow?: number;
      cellCol?: number;
      tableRow?: number;
      tableCol?: number;
      mathLabelIndex?: number;
    }>;
  }>;
  translations: Record<string, string>;
  scrollPosition: number;
  targetLang?: string;
  provider?: string;
  createdAt: number;
  updatedAt: number;
}

export interface TtsAudioCacheRecord {
  cacheKey: string;
  audioData: ArrayBuffer | Blob;
  mimeType: string;
  engine: string;
  voice: string;
  byteSize: number;
  createdAt: number;
  lastAccessedAt: number;
}

export interface StorageAdapter {
  get(keys: string[] | string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

let sharedDbPromise: Promise<IDBDatabase> | null = null;
let openedDbName = LUMINA_DB_NAME;

export function resetLuminaDbConnection(): void {
  if (sharedDbPromise) {
    sharedDbPromise.then((db) => {
      try {
        db.close();
      } catch {
        // ignore
      }
    }).catch(() => {});
  }
  sharedDbPromise = null;
}

export function openLuminaDb(dbName = LUMINA_DB_NAME): Promise<IDBDatabase> {
  if (sharedDbPromise && openedDbName === dbName) {
    return sharedDbPromise;
  }
  openedDbName = dbName;
  sharedDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment'));
      return;
    }
    const req = indexedDB.open(dbName, LUMINA_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;

      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_DICT_WORDS)) {
        const s = db.createObjectStore(STORE_DICT_WORDS, { keyPath: 'word' });
        s.createIndex('sw', 'sw', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_DICT_LEMMAS)) {
        const s = db.createObjectStore(STORE_DICT_LEMMAS, { keyPath: 'inflected' });
        s.createIndex('canonical', 'canonical', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_DICT_USER_OVERLAY)) {
        const s = db.createObjectStore(STORE_DICT_USER_OVERLAY, { keyPath: 'word' });
        s.createIndex('updatedAt', 'updatedAt', { unique: false });
        s.createIndex('kind', 'kind', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_WORDBOOK_ITEMS)) {
        const s = db.createObjectStore(STORE_WORDBOOK_ITEMS, { keyPath: ['bookId', 'seq'] });
        s.createIndex('by_book', 'bookId', { unique: false });
        s.createIndex('by_word', 'word', { unique: false });
        s.createIndex('by_book_chapter', ['bookId', 'chapter'], { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_WORDBOOKS_META)) {
        const s = db.createObjectStore(STORE_WORDBOOKS_META, { keyPath: 'id' });
        s.createIndex('category', 'category', { unique: false });
        s.createIndex('sortOrder', 'sortOrder', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_WORD_MEMORY)) {
        const s = db.createObjectStore(STORE_WORD_MEMORY, { keyPath: 'word' });
        s.createIndex('by_status', 'status', { unique: false });
        s.createIndex('by_due', ['status', 'nextReviewAt'], { unique: false });
        s.createIndex('by_Saved', ['isFavorited', 'updatedAt'], { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_STUDY_LOGS)) {
        const s = db.createObjectStore(STORE_STUDY_LOGS, { keyPath: 'id', autoIncrement: true });
        s.createIndex('by_date', 'dateKey', { unique: false });
        s.createIndex('by_word', 'word', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_DOCUMENTS)) {
        const s = db.createObjectStore(STORE_DOCUMENTS, { keyPath: 'docId' });
        s.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_TTS_AUDIO_CACHE)) {
        const s = db.createObjectStore(STORE_TTS_AUDIO_CACHE, { keyPath: 'cacheKey' });
        s.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        sharedDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      sharedDbPromise = null;
      reject(req.error || new Error('Failed to open lumina_db_v2'));
    };
  });
  return sharedDbPromise;
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function waitTx(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export function stripWordKey(w: string): string {
  return String(w || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

// ---------------------------------------------------------------------------
// Meta DAO
// ---------------------------------------------------------------------------
export async function getMeta<T = unknown>(key: string, dbName = LUMINA_DB_NAME): Promise<T | null> {
  const db = await openLuminaDb(dbName);
  const tx = db.transaction(STORE_META, 'readonly');
  const rec = (await idbReq(tx.objectStore(STORE_META).get(key))) as MetaRecord | undefined;
  return rec ? (rec.value as T) : null;
}

export async function setMeta(key: string, value: unknown, dbName = LUMINA_DB_NAME): Promise<void> {
  const db = await openLuminaDb(dbName);
  const tx = db.transaction(STORE_META, 'readwrite');
  tx.objectStore(STORE_META).put({ key, value, updatedAt: Date.now() } satisfies MetaRecord);
  await waitTx(tx);
}

// ---------------------------------------------------------------------------
// Batched Dictionary & Wordbook Hydration (3,000 rows/tx, zero main-thread block)
// ---------------------------------------------------------------------------
const HYDRATE_BATCH_SIZE = 3000;

async function putRecordsInBatches<T>(
  db: IDBDatabase,
  storeName: string,
  records: T[],
  batchSize = HYDRATE_BATCH_SIZE,
  onBatch?: (done: number, total: number) => void,
): Promise<void> {
  const total = records.length;
  for (let i = 0; i < total; i += batchSize) {
    const slice = records.slice(i, i + batchSize);
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (const rec of slice) {
      store.put(rec);
    }
    await waitTx(tx);
    onBatch?.(Math.min(total, i + slice.length), total);
    // Yield to event loop so SW / UI stays responsive
    await new Promise((r) => setTimeout(r, 0));
  }
}

export interface CoreDictPayload {
  version?: string;
  schemaVersion?: string;
  dict?: Record<string, unknown>;
  words?: Record<string, unknown>;
  lemmas?: Record<string, string>;
}

export interface WordbookSourceEntry {
  id: string;
  name: string;
  category?: string;
  sortOrder?: number;
  description?: string;
  chapters?: string[];
  /** Compact v2 unit lookup table (paired with either `unitIdx` or `groups`) */
  units?: string[];
  /** Compact v2 per-word unit index array (100% order-preserving, parallel to `words: string[]`) */
  unitIdx?: number[];
  /** Compact v2 grouped word lists (parallel to `units`) */
  groups?: string[][];
  /** v1 array of strings/[word,chapter]/objects, or v2 string[] paired with `unitIdx` */
  words?: Array<
    | string
    | [string, string?]
    | { word?: string; w?: string; chapter?: string; c?: string; tag?: string; note?: string }
  >;
}

export interface WordbooksPayload {
  version?: string;
  schemaVersion?: string;
  bookCount?: number;
  mappingCount?: number;
  books: WordbookSourceEntry[];
}

export interface NormalizedWordbookEntry {
  word: string;
  chapter: string;
  tag?: string;
  note?: string;
}

export interface NormalizedCognate {
  word: string;
  gloss: string;
}

export interface NormalizedExample {
  en: string;
  zh: string;
}

const EXCHANGE_INFLECT_CODES = new Set(['p', 'd', 'i', '3', 'r', 't', 's']);

/**
 * Losslessly expand a wordbook entry into ordered `{ word, chapter, tag?, note? }` records.
 * Supports:
 *  - v2 order-preserving indexed format (`units` + `words: string[]` + `unitIdx: number[]`)
 *  - v2 grouped format (`units` + `groups: string[][]`)
 *  - v1 legacy format (`words: Array<string | [string, string?] | object>`)
 */
export function expandWordbookWords(book: WordbookSourceEntry): NormalizedWordbookEntry[] {
  const out: NormalizedWordbookEntry[] = [];
  if (!book) return out;

  // Format A: v2 order-preserving indexed (`units` + `words` + `unitIdx`)
  if (Array.isArray(book.units) && Array.isArray(book.unitIdx) && Array.isArray(book.words)) {
    const units = book.units;
    const unitIdx = book.unitIdx;
    const words = book.words;
    for (let i = 0; i < words.length; i++) {
      const raw = words[i];
      const word = (typeof raw === 'string' ? raw : Array.isArray(raw) ? String(raw[0] || '') : String(raw?.word || raw?.w || ''))
        .toLowerCase()
        .trim();
      if (!word) continue;
      const uIdx = unitIdx[i];
      const chapter = typeof uIdx === 'number' && uIdx >= 0 && uIdx < units.length ? String(units[uIdx] || '').trim() : '';
      out.push({ word, chapter });
    }
    return out;
  }

  // Format B: v2 grouped (`units` + `groups`)
  if (Array.isArray(book.units) && Array.isArray(book.groups)) {
    for (let gi = 0; gi < book.groups.length; gi++) {
      const chapter = String(book.units[gi] || '').trim();
      const group = Array.isArray(book.groups[gi]) ? book.groups[gi] : [];
      for (const raw of group) {
        const word = String(raw || '').toLowerCase().trim();
        if (!word) continue;
        out.push({ word, chapter });
      }
    }
    return out;
  }

  // Format C: v1 legacy (`words` array of strings, tuples, or objects)
  const rawWords = Array.isArray(book.words) ? book.words : [];
  for (const rawItem of rawWords) {
    let word = '';
    let chapter = '';
    let tag: string | undefined;
    let note: string | undefined;
    if (typeof rawItem === 'string') {
      word = rawItem.toLowerCase().trim();
    } else if (Array.isArray(rawItem)) {
      word = String(rawItem[0] || '').toLowerCase().trim();
      chapter = String(rawItem[1] || '').trim();
    } else if (rawItem && typeof rawItem === 'object') {
      word = String(rawItem.word || rawItem.w || '').toLowerCase().trim();
      chapter = String(rawItem.chapter || rawItem.c || '').trim();
      tag = rawItem.tag;
      note = rawItem.note;
    }
    if (!word) continue;
    out.push({ word, chapter, tag, note });
  }
  return out;
}

/**
 * Normalize cognates from either compact tuple `[[word, gloss]]` or legacy `[{ word, gloss }]`.
 */
export function normalizeCompactCognates(raw: unknown): NormalizedCognate[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedCognate[] = [];
  for (const item of raw) {
    if (Array.isArray(item)) {
      const word = String(item[0] || '').trim();
      const gloss = String(item[1] || '').trim();
      if (word) out.push({ word, gloss });
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const word = String(obj.word || '').trim();
      const gloss = String(obj.gloss || '').trim();
      if (word) out.push({ word, gloss });
    }
  }
  return out;
}

/**
 * Normalize example sentences from either compact tuple `[[en, zh]]` or legacy `[{ en, zh }]`.
 */
export function normalizeCompactExamples(raw: unknown): NormalizedExample[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedExample[] = [];
  for (const item of raw) {
    if (Array.isArray(item)) {
      const en = String(item[0] || '').trim();
      const zh = String(item[1] || '').trim();
      if (en || zh) out.push({ en, zh });
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const en = String(obj.en || '').trim();
      const zh = String(obj.zh || '').trim();
      if (en || zh) out.push({ en, zh });
    }
  }
  return out;
}

/**
 * Reconstruct 100% of inflection->canonical lemmas from `exchange` fields (`row[9]`)
 * overlaid with any residual/override lemmas stored in the shard.
 */
export function expandExchangeLemmas(
  wordsMap: Record<string, unknown>,
  residualLemmas?: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (wordsMap && typeof wordsMap === 'object') {
    for (const [rawKey, rawVal] of Object.entries(wordsMap)) {
      const word = rawKey.trim().toLowerCase();
      if (!word) continue;
      let ex = '';
      if (Array.isArray(rawVal)) {
        ex = typeof rawVal[9] === 'string' ? rawVal[9] : '';
      } else if (rawVal && typeof rawVal === 'object') {
        const obj = rawVal as Record<string, unknown>;
        ex = typeof obj.ex === 'string' ? obj.ex : typeof obj.exchange === 'string' ? obj.exchange : '';
      }
      if (!ex) continue;
      const wordShard = getShardKeyForWord(word);
      const parts = ex.split('/');
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const colon = part.indexOf(':');
        if (colon <= 0) continue;
        const code = part.slice(0, colon);
        const val = part.slice(colon + 1);
        if (code === '0') {
          const can = val.trim().toLowerCase();
          if (can && can !== word && !out[word]) {
            out[word] = can;
          }
        } else if (EXCHANGE_INFLECT_CODES.has(code)) {
          const forms = val.split(',');
          for (let j = 0; j < forms.length; j++) {
            const f = forms[j].trim().toLowerCase();
            if (f && f !== word && getShardKeyForWord(f) === wordShard && !out[f]) {
              out[f] = word;
            }
          }
        }
      }
    }
  }
  if (residualLemmas && typeof residualLemmas === 'object') {
    for (const [rawInf, rawCan] of Object.entries(residualLemmas)) {
      const inf = rawInf.trim().toLowerCase();
      const can = String(rawCan || '').trim().toLowerCase();
      if (inf && can) {
        out[inf] = can;
      }
    }
  }
  return out;
}

/**
 * Decode a `fetch()` Response containing either gzip-compressed JSON (`.json.gz`)
 * or plain JSON (`.json`), automatically detecting the gzip magic header `0x1f 0x8b`.
 */
export async function decompressGzipJson<T = unknown>(response: Response): Promise<T> {
  const buf = await response.arrayBuffer();
  const bytes = new Uint8Array(buf);
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('DecompressionStream is unavailable for gzip shard decoding');
    }
    const ds = new DecompressionStream('gzip');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const text = await new Response(stream).text();
    return JSON.parse(text) as T;
  }
  const text = new TextDecoder('utf-8').decode(bytes);
  return JSON.parse(text) as T;
}

export function normalizeDictTupleOrObject(word: string, rawVal: unknown): DictWordRecord {
  const sw = stripWordKey(word);
  if (Array.isArray(rawVal)) {
    return {
      word,
      sw,
      tuple: rawVal,
      p_us: typeof rawVal[0] === 'string' ? rawVal[0] : '',
      t: typeof rawVal[1] === 'string' ? rawVal[1] : '',
      d: typeof rawVal[2] === 'string' ? rawVal[2] : '',
      pos: typeof rawVal[3] === 'string' ? rawVal[3] : '',
      tag: typeof rawVal[4] === 'string' ? rawVal[4] : '',
      collins: typeof rawVal[5] === 'number' ? rawVal[5] : 0,
      oxford: typeof rawVal[6] === 'number' ? rawVal[6] : 0,
      bnc: typeof rawVal[7] === 'number' ? rawVal[7] : 0,
      frq: typeof rawVal[8] === 'number' ? rawVal[8] : 0,
      ex: typeof rawVal[9] === 'string' ? rawVal[9] : '',
    };
  }
  if (rawVal && typeof rawVal === 'object') {
    return {
      ...(rawVal as Record<string, unknown>),
      word,
      sw,
    };
  }
  return { word, sw };
}

async function clearDictStoresOnly(db: IDBDatabase): Promise<void> {
  const tx = db.transaction([STORE_DICT_WORDS, STORE_DICT_LEMMAS], 'readwrite');
  tx.objectStore(STORE_DICT_WORDS).clear();
  tx.objectStore(STORE_DICT_LEMMAS).clear();
  await waitTx(tx);
}

async function clearPresetWordbookItems(db: IDBDatabase, presetBookIds: string[]): Promise<void> {
  if (presetBookIds.length === 0) return;
  const tx = db.transaction(STORE_WORDBOOK_ITEMS, 'readwrite');
  const store = tx.objectStore(STORE_WORDBOOK_ITEMS);
  for (const bookId of presetBookIds) {
    const range = IDBKeyRange.bound([bookId, 0], [bookId, Number.MAX_SAFE_INTEGER]);
    store.delete(range);
  }
  await waitTx(tx);
}

async function hydrateWordbooksToIdb(
  db: IDBDatabase,
  wordbooks: WordbooksPayload | null,
  batchSize: number,
  onProgress?: (stage: string, done: number, total: number) => void,
): Promise<number> {
  if (!wordbooks || !Array.isArray(wordbooks.books)) return 0;
  await clearPresetWordbookItems(
    db,
    wordbooks.books.map((b) => b.id).filter(Boolean),
  );
  const now = Date.now();
  const metaRecords: WordbookMetaRecord[] = [];
  const itemRecords: WordbookItemRecord[] = [];

  for (let idx = 0; idx < wordbooks.books.length; idx++) {
    const book = wordbooks.books[idx];
    const expanded = expandWordbookWords(book);
    const chapterSet = new Set<string>(Array.isArray(book.chapters) ? book.chapters : []);
    const bookItemsStart = itemRecords.length;

    for (let seq = 0; seq < expanded.length; seq++) {
      const entry = expanded[seq];
      if (!entry.word) continue;
      if (entry.chapter) chapterSet.add(entry.chapter);
      itemRecords.push({
        bookId: book.id,
        seq,
        word: entry.word,
        chapter: entry.chapter,
        tag: entry.tag,
        note: entry.note,
      });
    }

    metaRecords.push({
      id: book.id,
      name: book.name,
      category: book.category || 'exam',
      sortOrder: book.sortOrder ?? idx,
      wordCount: itemRecords.length - bookItemsStart,
      description: book.description || '',
      isCustom: false,
      chapters: Array.from(chapterSet),
      createdAt: now,
      updatedAt: now,
    });
  }

  await putRecordsInBatches(db, STORE_WORDBOOKS_META, metaRecords, 500);
  await putRecordsInBatches(db, STORE_WORDBOOK_ITEMS, itemRecords, batchSize, (done, total) => {
    onProgress?.('wordbook_items', done, total);
  });
  return itemRecords.length;
}

export async function hydrateDictionaryAndWordbooks(
  coreDict: CoreDictPayload,
  wordbooks: WordbooksPayload | null,
  dictHash: string,
  options?: {
    dbName?: string;
    batchSize?: number;
    onProgress?: (stage: string, done: number, total: number) => void;
  },
): Promise<{ wordCount: number; lemmaCount: number; bookItemCount: number }> {
  const dbName = options?.dbName || LUMINA_DB_NAME;
  const batchSize = options?.batchSize || HYDRATE_BATCH_SIZE;
  const db = await openLuminaDb(dbName);

  const currentHash = await getMeta<string>('dict_version_hash', dbName);
  const currentStatus = await getMeta<string>('dict_hydration_status', dbName);
  if (currentHash === dictHash && currentStatus === 'ready') {
    const wordCount = await idbReq(db.transaction(STORE_DICT_WORDS, 'readonly').objectStore(STORE_DICT_WORDS).count());
    const lemmaCount = await idbReq(db.transaction(STORE_DICT_LEMMAS, 'readonly').objectStore(STORE_DICT_LEMMAS).count());
    const bookItemCount = await idbReq(db.transaction(STORE_WORDBOOK_ITEMS, 'readonly').objectStore(STORE_WORDBOOK_ITEMS).count());
    if (wordCount > 0) {
      return { wordCount, lemmaCount, bookItemCount };
    }
  }

  await setMeta('dict_hydration_status', 'hydrating', dbName);
  await clearDictStoresOnly(db);

  const rawDictMap = coreDict.dict || coreDict.words || {};
  const wordRecords: DictWordRecord[] = [];
  for (const [rawKey, val] of Object.entries(rawDictMap)) {
    const word = rawKey.toLowerCase().trim();
    if (!word) continue;
    wordRecords.push(normalizeDictTupleOrObject(word, val));
  }

  await putRecordsInBatches(db, STORE_DICT_WORDS, wordRecords, batchSize, (done, total) => {
    options?.onProgress?.('dict_words', done, total);
  });

  const expandedLemmas = expandExchangeLemmas(rawDictMap, coreDict.lemmas);
  const lemmaRecords: DictLemmaRecord[] = [];
  for (const [inflected, canonical] of Object.entries(expandedLemmas)) {
    if (inflected && canonical) {
      lemmaRecords.push({ inflected, canonical });
    }
  }

  await putRecordsInBatches(db, STORE_DICT_LEMMAS, lemmaRecords, batchSize, (done, total) => {
    options?.onProgress?.('dict_lemmas', done, total);
  });

  const bookItemCount = await hydrateWordbooksToIdb(db, wordbooks, batchSize, options?.onProgress);

  await setMeta('dict_version_hash', dictHash, dbName);
  await setMeta('dict_hydration_status', 'ready', dbName);
  return {
    wordCount: wordRecords.length,
    lemmaCount: lemmaRecords.length,
    bookItemCount,
  };
}

/**
 * Low-memory shard-streaming hydration: hydrates `dict_words`, `dict_lemmas`, and `wordbook_items`
 * one shard at a time directly from `data/shards/*.json.gz` without ever loading a monolithic JSON file.
 */
export async function hydrateDictionaryFromShards(
  shardKeys: string[],
  loadShard: (shardKey: string) => Promise<ShardData | null>,
  wordbooks: WordbooksPayload | null,
  dictHash: string,
  options?: {
    dbName?: string;
    batchSize?: number;
    onProgress?: (stage: string, done: number, total: number) => void;
  },
): Promise<{ wordCount: number; lemmaCount: number; bookItemCount: number }> {
  const dbName = options?.dbName || LUMINA_DB_NAME;
  const batchSize = options?.batchSize || HYDRATE_BATCH_SIZE;
  const db = await openLuminaDb(dbName);

  const currentHash = await getMeta<string>('dict_version_hash', dbName);
  const currentStatus = await getMeta<string>('dict_hydration_status', dbName);
  if (currentHash === dictHash && currentStatus === 'ready') {
    const wordCount = await idbReq(db.transaction(STORE_DICT_WORDS, 'readonly').objectStore(STORE_DICT_WORDS).count());
    const lemmaCount = await idbReq(db.transaction(STORE_DICT_LEMMAS, 'readonly').objectStore(STORE_DICT_LEMMAS).count());
    const bookItemCount = await idbReq(db.transaction(STORE_WORDBOOK_ITEMS, 'readonly').objectStore(STORE_WORDBOOK_ITEMS).count());
    if (wordCount > 0) {
      return { wordCount, lemmaCount, bookItemCount };
    }
  }

  await setMeta('dict_hydration_status', 'hydrating', dbName);
  await clearDictStoresOnly(db);

  let totalWords = 0;
  let totalLemmas = 0;

  for (let i = 0; i < shardKeys.length; i++) {
    const sk = shardKeys[i];
    const shard = await loadShard(sk);
    if (!shard || !shard.words) continue;

    const wordRecords: DictWordRecord[] = [];
    for (const [rawKey, val] of Object.entries(shard.words)) {
      const word = rawKey.toLowerCase().trim();
      if (!word) continue;
      wordRecords.push(normalizeDictTupleOrObject(word, val));
    }
    await putRecordsInBatches(db, STORE_DICT_WORDS, wordRecords, batchSize);
    totalWords += wordRecords.length;

    const expandedLemmas = expandExchangeLemmas(shard.words, shard.lemmas);
    const lemmaRecords: DictLemmaRecord[] = [];
    for (const [inflected, canonical] of Object.entries(expandedLemmas)) {
      if (inflected && canonical) {
        lemmaRecords.push({ inflected, canonical });
      }
    }
    await putRecordsInBatches(db, STORE_DICT_LEMMAS, lemmaRecords, batchSize);
    totalLemmas += lemmaRecords.length;

    options?.onProgress?.('shards', i + 1, shardKeys.length);
  }

  const bookItemCount = await hydrateWordbooksToIdb(db, wordbooks, batchSize, options?.onProgress);

  await setMeta('dict_version_hash', dictHash, dbName);
  await setMeta('dict_hydration_status', 'ready', dbName);

  return {
    wordCount: totalWords,
    lemmaCount: totalLemmas,
    bookItemCount,
  };
}

/**
 * Fast snapshot loader for full-dictionary UI pages (e.g. `vocab.html` / `offline-library.js`)
 * when IndexedDB is already hydrated: returns `{ dict, lemmas }` without re-decompressing 27 shards.
 */
export async function loadAllDictFromIdb(
  dbName = LUMINA_DB_NAME,
): Promise<{ dict: Record<string, unknown[]>; lemmas: Record<string, string> } | null> {
  try {
    const status = await getMeta<string>('dict_hydration_status', dbName);
    if (status !== 'ready') return null;
    const db = await openLuminaDb(dbName);
    const tx = db.transaction([STORE_DICT_WORDS, STORE_DICT_LEMMAS], 'readonly');
    const [wordRows, lemmaRows] = await Promise.all([
      idbReq(tx.objectStore(STORE_DICT_WORDS).getAll()) as Promise<DictWordRecord[]>,
      idbReq(tx.objectStore(STORE_DICT_LEMMAS).getAll()) as Promise<DictLemmaRecord[]>,
    ]);
    if (!wordRows || wordRows.length < 1000) return null;
    const dict: Record<string, unknown[]> = {};
    for (let i = 0; i < wordRows.length; i++) {
      const r = wordRows[i];
      if (!r?.word) continue;
      if (Array.isArray(r.tuple)) {
        dict[r.word] = r.tuple;
      } else {
        dict[r.word] = [
          r.p_us || '',
          r.t || '',
          r.d || '',
          r.pos || '',
          r.tag || '',
          r.collins || 0,
          r.oxford || 0,
          r.bnc || 0,
          r.frq || 0,
          r.ex || '',
        ];
      }
    }
    const lemmas: Record<string, string> = {};
    for (let i = 0; i < lemmaRows.length; i++) {
      const l = lemmaRows[i];
      if (l?.inflected && l?.canonical) {
        lemmas[l.inflected] = l.canonical;
      }
    }
    return { dict, lemmas };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Fast Dictionary Lookup + First-Letter Shard Fallback (0-blocking cold start)
// ---------------------------------------------------------------------------
export interface ShardData {
  words: Record<string, DictWordRecord | unknown[]>;
  lemmas?: Record<string, string>;
  /** Internal runtime cache of exchange-expanded lemmas (never serialized) */
  _expandedLemmas?: Record<string, string>;
}

const shardMemoryCache = new Map<string, ShardData>();

export function clearShardMemoryCache(): void {
  shardMemoryCache.clear();
}

export function getShardKeyForWord(word: string): string {
  const clean = String(word || '').trim().toLowerCase();
  const first = clean.charAt(0);
  return first >= 'a' && first <= 'z' ? first : 'other';
}

function getExpandedShardLemmas(shard: ShardData): Record<string, string> {
  if (!shard._expandedLemmas) {
    shard._expandedLemmas = expandExchangeLemmas(shard.words, shard.lemmas);
  }
  return shard._expandedLemmas;
}

// ---------------------------------------------------------------------------
// Isolated User Dictionary Overlay (`dict_user_overlay`) — Smart Fill-Only + 5-Gate Quality Filter
// Authoritative `dict_words` (38,626 ECDICT base) is strictly read-only and never overwritten.
// ---------------------------------------------------------------------------
const OVERLAY_WORD_RE = /^[a-zA-Z][a-zA-Z'-]{1,38}[a-zA-Z]$/;
const OVERLAY_REFUSAL_RE =
  /(?:抱歉|无法翻译|不能翻译|无法提供|作为\s*AI|作为一个人工智能|请提供需要翻译|翻译失败|请求失败|密钥无效|配置大模型密钥|配置\s*DeepSeek|sorry,?\s+i\s+can(?:not|'t)|i\s+cannot\s+translate|as\s+an\s+ai|unable\s+to\s+translate|api\s*key\s*missing)/i;
const OVERLAY_CJK_RE = /[\u4e00-\u9fff]/;

function sanitizeOverlayString(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLen);
}

function sanitizeOverlayPhonetic(raw: unknown): string {
  const s = sanitizeOverlayString(raw, 64).replace(/^\/+|\/+$/g, '').trim();
  if (!s) return '';
  if (/https?:\/\/|www\.|@/i.test(s) || OVERLAY_REFUSAL_RE.test(s)) return '';
  return s;
}

function sanitizeOverlayEtymology(raw: DictOverlayCandidateInput['etymology']): DictOverlayEtymology | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  let summary = sanitizeOverlayString(raw.summary, 160);
  let mnemonic = sanitizeOverlayString(raw.mnemonic, 240);
  if (summary && OVERLAY_REFUSAL_RE.test(summary)) summary = '';
  if (mnemonic && OVERLAY_REFUSAL_RE.test(mnemonic)) mnemonic = '';

  const parts: Array<{ text: string; kind: 'prefix' | 'root' | 'suffix'; gloss: string }> = [];
  if (Array.isArray(raw.parts)) {
    for (const p of raw.parts.slice(0, 6)) {
      const text = sanitizeOverlayString(p?.text ?? p?.part, 32);
      const gloss = sanitizeOverlayString(p?.gloss ?? p?.meaning, 40);
      const kind = p?.kind === 'prefix' || p?.kind === 'suffix' ? p.kind : 'root';
      if (text && !OVERLAY_REFUSAL_RE.test(gloss)) {
        parts.push({ text, kind, gloss });
      }
    }
  }

  const cognates: Array<{ word: string; gloss: string }> = [];
  if (Array.isArray(raw.cognates)) {
    const seen = new Set<string>();
    for (const c of raw.cognates.slice(0, 4)) {
      const w = sanitizeOverlayString(c?.word, 40).toLowerCase();
      if (!w || !OVERLAY_WORD_RE.test(w) || seen.has(w)) continue;
      seen.add(w);
      const gloss = sanitizeOverlayString(c?.gloss, 32);
      cognates.push({ word: w, gloss: OVERLAY_REFUSAL_RE.test(gloss) ? '' : gloss });
    }
  }

  if (!summary && !mnemonic && parts.length === 0) return undefined;
  return {
    ...(summary ? { summary } : {}),
    ...(mnemonic ? { mnemonic } : {}),
    ...(parts.length > 0 ? { parts } : {}),
    ...(cognates.length > 0 ? { cognates } : {}),
  };
}

/**
 * Pure 5-Gate Quality Filter (Gates 1, 2, 4 — Gate 3 is lemma/base dedup in upsert, Gate 5 is opt-in toggle).
 */
export function validateOverlayCandidate(input: DictOverlayCandidateInput): OverlayValidationResult {
  const rawWord = String(input?.word || '').trim();
  // Gate 1: strict English word morphology whitelist (rejects sentences, numbers, URLs, snake_case, camelCase code tokens)
  if (!rawWord || !OVERLAY_WORD_RE.test(rawWord)) {
    return { ok: false, reason: 'invalid_word_morphology' };
  }
  if (/['-]{2,}/.test(rawWord)) {
    return { ok: false, reason: 'invalid_word_morphology' };
  }
  if (/^[a-z].*[A-Z]/.test(rawWord)) {
    return { ok: false, reason: 'camel_case_code_token' };
  }
  const normalizedWord = rawWord.toLowerCase();

  // Gate 2: trusted provider whitelist (explicitly rejects bing & google machine translation)
  const src = String(input?.source || '').trim().toLowerCase();
  if (!TRUSTED_OVERLAY_SOURCES.has(src)) {
    return { ok: false, reason: 'untrusted_source' };
  }

  // Gate 4: content validity, refusal filtering, HTML stripping & length bounding
  const rawTrans = sanitizeOverlayString(input.translation, 240);
  let t: string | undefined;
  if (rawTrans) {
    const lowerTrans = rawTrans.toLowerCase();
    if (
      !OVERLAY_REFUSAL_RE.test(rawTrans) &&
      lowerTrans !== normalizedWord &&
      OVERLAY_CJK_RE.test(rawTrans) &&
      !/^https?:\/\//i.test(rawTrans)
    ) {
      t = rawTrans;
    }
  }

  const rawDef = sanitizeOverlayString(input.definition, 360);
  const d = rawDef && !OVERLAY_REFUSAL_RE.test(rawDef) && rawDef.toLowerCase() !== normalizedWord ? rawDef : undefined;

  const rawPos = sanitizeOverlayString(input.pos, 60);
  const pos = rawPos && !OVERLAY_REFUSAL_RE.test(rawPos) ? rawPos : undefined;

  const p_us = sanitizeOverlayPhonetic(input.phoneticUs) || undefined;
  const p_uk = sanitizeOverlayPhonetic(input.phoneticUk) || undefined;
  const etym = sanitizeOverlayEtymology(input.etymology);

  const rawEg = sanitizeOverlayString(input.exampleEn, 280);
  const eg = rawEg && !OVERLAY_REFUSAL_RE.test(rawEg) && /[a-zA-Z]{2,}/.test(rawEg) ? rawEg : undefined;

  const rawEgZh = sanitizeOverlayString(input.exampleZh, 280);
  const eg_zh = rawEgZh && !OVERLAY_REFUSAL_RE.test(rawEgZh) && OVERLAY_CJK_RE.test(rawEgZh) ? rawEgZh : undefined;

  if (!t && !d && !p_us && !p_uk && !etym && !eg && !eg_zh) {
    return { ok: false, reason: 'no_valid_content' };
  }

  return {
    ok: true,
    normalizedWord,
    source: src as TrustedOverlaySource,
    cleaned: { t, d, pos, p_us, p_uk, etym, eg, eg_zh },
  };
}

function hasBaseField(entry: DictWordRecord, field: 'p_us' | 'p_uk' | 't' | 'd' | 'pos' | 'etym' | 'eg' | 'eg_zh'): boolean {
  const tuple = Array.isArray(entry.tuple) ? (entry.tuple as unknown[]) : null;
  if (field === 'p_us') {
    return Boolean((typeof entry.p_us === 'string' && entry.p_us.trim()) || (tuple && typeof tuple[0] === 'string' && tuple[0].trim()));
  }
  if (field === 'p_uk') {
    return Boolean(typeof entry.p_uk === 'string' && entry.p_uk.trim());
  }
  if (field === 't') {
    return Boolean((typeof entry.t === 'string' && entry.t.trim()) || (tuple && typeof tuple[1] === 'string' && tuple[1].trim()));
  }
  if (field === 'd') {
    return Boolean((typeof entry.d === 'string' && entry.d.trim()) || (tuple && typeof tuple[2] === 'string' && tuple[2].trim()));
  }
  if (field === 'pos') {
    return Boolean((typeof entry.pos === 'string' && entry.pos.trim()) || (tuple && typeof tuple[3] === 'string' && tuple[3].trim()));
  }
  if (field === 'etym') {
    if (entry.etym && typeof entry.etym === 'object') {
      const e = entry.etym as DictOverlayEtymology;
      if (e.summary || e.mnemonic || (Array.isArray(e.parts) && e.parts.length > 0)) return true;
    }
    return Boolean(tuple && ((typeof tuple[10] === 'string' && tuple[10].trim()) || (typeof tuple[11] === 'string' && tuple[11].trim())));
  }
  if (field === 'eg') {
    if (typeof entry.eg === 'string' && entry.eg.trim()) return true;
    if (tuple && Array.isArray(tuple[13]) && tuple[13].length > 0) {
      const first = tuple[13][0];
      if (Array.isArray(first) && typeof first[0] === 'string' && first[0].trim()) return true;
      if (first && typeof first === 'object' && typeof (first as { en?: string }).en === 'string' && (first as { en?: string }).en!.trim()) {
        return true;
      }
    }
    return false;
  }
  if (field === 'eg_zh') {
    if (typeof entry.eg_zh === 'string' && entry.eg_zh.trim()) return true;
    if (tuple && Array.isArray(tuple[13]) && tuple[13].length > 0) {
      const first = tuple[13][0];
      if (Array.isArray(first) && typeof first[1] === 'string' && first[1].trim()) return true;
      if (first && typeof first === 'object' && typeof (first as { zh?: string }).zh === 'string' && (first as { zh?: string }).zh!.trim()) {
        return true;
      }
    }
    return false;
  }
  return false;
}

function mergeBaseEntryWithOverlay(baseEntry: DictWordRecord, overlay: DictUserOverlayRecord): { entry: DictWordRecord; merged: boolean } {
  let merged = false;
  const next: DictWordRecord = { ...baseEntry };
  const nextTuple = Array.isArray(baseEntry.tuple) ? [...(baseEntry.tuple as unknown[])] : null;
  const ensureTupleLen = (len: number) => {
    if (!nextTuple) return;
    while (nextTuple.length < len) nextTuple.push('');
  };

  // Fill-only invariant: NEVER overwrite existing authoritative base fields
  if (!hasBaseField(baseEntry, 'p_us') && overlay.p_us) {
    next.p_us = overlay.p_us;
    if (nextTuple) {
      ensureTupleLen(1);
      if (!nextTuple[0]) nextTuple[0] = overlay.p_us;
    }
    merged = true;
  }
  if (!hasBaseField(baseEntry, 'p_uk') && overlay.p_uk) {
    next.p_uk = overlay.p_uk;
    merged = true;
  }
  if (!hasBaseField(baseEntry, 't') && overlay.t) {
    next.t = overlay.t;
    if (nextTuple) {
      ensureTupleLen(2);
      if (!nextTuple[1]) nextTuple[1] = overlay.t;
    }
    merged = true;
  }
  if (!hasBaseField(baseEntry, 'd') && overlay.d) {
    next.d = overlay.d;
    if (nextTuple) {
      ensureTupleLen(3);
      if (!nextTuple[2]) nextTuple[2] = overlay.d;
    }
    merged = true;
  }
  if (!hasBaseField(baseEntry, 'pos') && overlay.pos) {
    next.pos = overlay.pos;
    if (nextTuple) {
      ensureTupleLen(4);
      if (!nextTuple[3]) nextTuple[3] = overlay.pos;
    }
    merged = true;
  }
  if (!hasBaseField(baseEntry, 'etym') && overlay.etym) {
    next.etym = overlay.etym;
    if (nextTuple) {
      ensureTupleLen(13);
      const summary =
        overlay.etym.summary ||
        (Array.isArray(overlay.etym.parts) ? overlay.etym.parts.map((p) => p.text).join(' + ') : '');
      if (summary && !nextTuple[10]) nextTuple[10] = summary;
      if (overlay.etym.mnemonic && !nextTuple[11]) nextTuple[11] = overlay.etym.mnemonic;
      if (Array.isArray(overlay.etym.cognates) && overlay.etym.cognates.length > 0 && (!Array.isArray(nextTuple[12]) || nextTuple[12].length === 0)) {
        nextTuple[12] = overlay.etym.cognates.map((c) => [c.word, c.gloss || '']);
      }
    }
    merged = true;
  }
  if (!hasBaseField(baseEntry, 'eg') && overlay.eg) {
    next.eg = overlay.eg;
    if (overlay.eg_zh) next.eg_zh = overlay.eg_zh;
    if (nextTuple) {
      ensureTupleLen(14);
      if (!Array.isArray(nextTuple[13]) || nextTuple[13].length === 0) {
        nextTuple[13] = [[overlay.eg, overlay.eg_zh || '']];
      }
    }
    merged = true;
  } else if (!hasBaseField(baseEntry, 'eg_zh') && overlay.eg_zh) {
    next.eg_zh = overlay.eg_zh;
    if (nextTuple && Array.isArray(nextTuple[13]) && nextTuple[13].length > 0) {
      const first = nextTuple[13][0];
      if (Array.isArray(first) && !first[1]) {
        nextTuple[13] = [[first[0], overlay.eg_zh], ...nextTuple[13].slice(1)];
      }
    }
    merged = true;
  }

  if (nextTuple && merged) {
    next.tuple = nextTuple;
  }
  return { entry: merged ? next : baseEntry, merged };
}

function overlayRecordToDictWordRecord(overlay: DictUserOverlayRecord): DictWordRecord {
  const etymSummary =
    overlay.etym?.summary ||
    (Array.isArray(overlay.etym?.parts) ? overlay.etym.parts.map((p) => p.text).join(' + ') : '');
  const etymMnemonic = overlay.etym?.mnemonic || '';
  const cognates = Array.isArray(overlay.etym?.cognates)
    ? overlay.etym.cognates.map((c) => [c.word, c.gloss || ''])
    : [];
  const examples = overlay.eg ? [[overlay.eg, overlay.eg_zh || '']] : [];
  return {
    word: overlay.word,
    sw: overlay.sw || stripWordKey(overlay.word),
    p_us: overlay.p_us || overlay.p_uk || '',
    p_uk: overlay.p_uk || overlay.p_us || '',
    t: overlay.t || '',
    d: overlay.d || '',
    pos: overlay.pos || '',
    collins: 0,
    oxford: 0,
    tag: '',
    bnc: 0,
    frq: 0,
    ex: '',
    ...(overlay.etym ? { etym: overlay.etym } : {}),
    ...(overlay.eg ? { eg: overlay.eg } : {}),
    ...(overlay.eg_zh ? { eg_zh: overlay.eg_zh } : {}),
    tuple: [
      overlay.p_us || overlay.p_uk || '',
      overlay.t || '',
      overlay.d || '',
      overlay.pos || '',
      '',
      0,
      0,
      0,
      0,
      '',
      etymSummary,
      etymMnemonic,
      cognates,
      examples,
    ],
  };
}

export async function getDictUserOverlay(
  word: string,
  dbName = LUMINA_DB_NAME,
): Promise<DictUserOverlayRecord | null> {
  const key = String(word || '').trim().toLowerCase();
  if (!key) return null;
  try {
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_DICT_USER_OVERLAY, 'readonly');
    const rec = (await idbReq(tx.objectStore(STORE_DICT_USER_OVERLAY).get(key))) as DictUserOverlayRecord | undefined;
    return rec || null;
  } catch {
    return null;
  }
}

export async function listDictUserOverlays(
  options?: { dbName?: string; limit?: number },
): Promise<DictUserOverlayRecord[]> {
  const dbName = options?.dbName || LUMINA_DB_NAME;
  const db = await openLuminaDb(dbName);
  const tx = db.transaction(STORE_DICT_USER_OVERLAY, 'readonly');
  const rows = (await idbReq(tx.objectStore(STORE_DICT_USER_OVERLAY).getAll())) as DictUserOverlayRecord[];
  rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (options?.limit && options.limit > 0) {
    return rows.slice(0, options.limit);
  }
  return rows;
}

export async function countDictUserOverlays(dbName = LUMINA_DB_NAME): Promise<number> {
  try {
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_DICT_USER_OVERLAY, 'readonly');
    return await idbReq(tx.objectStore(STORE_DICT_USER_OVERLAY).count());
  } catch {
    return 0;
  }
}

export async function deleteDictUserOverlay(word: string, dbName = LUMINA_DB_NAME): Promise<void> {
  const key = String(word || '').trim().toLowerCase();
  if (!key) return;
  const db = await openLuminaDb(dbName);
  const tx = db.transaction(STORE_DICT_USER_OVERLAY, 'readwrite');
  tx.objectStore(STORE_DICT_USER_OVERLAY).delete(key);
  await waitTx(tx);
}

export async function clearDictUserOverlay(dbName = LUMINA_DB_NAME): Promise<void> {
  const db = await openLuminaDb(dbName);
  const tx = db.transaction(STORE_DICT_USER_OVERLAY, 'readwrite');
  tx.objectStore(STORE_DICT_USER_OVERLAY).clear();
  await waitTx(tx);
}

/**
 * Smart Fill-Only Online Write-back (`智能补缺模式`):
 * - Passes all 5 quality gates before touching `dict_user_overlay`.
 * - Authoritative `dict_words` is NEVER modified or overwritten.
 * - Base hit -> `kind: 'enrich'`, filling ONLY missing fields (p_us, p_uk, etym, eg, eg_zh, or empty t/d/pos).
 * - Base miss -> `kind: 'new'`, requiring a valid Chinese gloss (`t`) to avoid stub pollution.
 */
export async function upsertDictUserOverlay(
  candidate: DictOverlayCandidateInput,
  options?: {
    enabled?: boolean;
    dbName?: string;
    loadShard?: (shardKey: string) => Promise<ShardData | null>;
  },
): Promise<{
  written: boolean;
  reason?: string;
  canonicalWord?: string;
  kind?: DictOverlayKind;
  record?: DictUserOverlayRecord;
}> {
  // Gate 5: explicit opt-in toggle (default OFF at caller level)
  if (options?.enabled === false) {
    return { written: false, reason: 'disabled' };
  }

  // Gates 1, 2, 4: morphology, trusted source whitelist, content sanitization
  const validated = validateOverlayCandidate(candidate);
  if (!validated.ok || !validated.normalizedWord || !validated.source || !validated.cleaned) {
    return { written: false, reason: validated.reason || 'invalid' };
  }

  const dbName = options?.dbName || LUMINA_DB_NAME;
  const { normalizedWord, source, cleaned } = validated;

  // Gate 3: check authoritative base dictionary (with lemma reduction, WITHOUT overlay)
  const baseHit = await lookupDictWord(normalizedWord, {
    dbName,
    loadShard: options?.loadShard,
    includeOverlay: false,
  });

  const now = Date.now();
  const modelStr = sanitizeOverlayString(candidate.model, 64) || undefined;

  if (baseHit) {
    const canonicalWord = baseHit.canonicalWord;
    const existing = await getDictUserOverlay(canonicalWord, dbName);
    const base = baseHit.entry;

    const patch: Partial<DictUserOverlayRecord> = {};
    // Strictly fill-only: never overwrite authoritative base fields or already-filled overlay fields
    if (!hasBaseField(base, 'p_us') && !existing?.p_us && cleaned.p_us) patch.p_us = cleaned.p_us;
    if (!hasBaseField(base, 'p_uk') && !existing?.p_uk && cleaned.p_uk) patch.p_uk = cleaned.p_uk;
    if (!hasBaseField(base, 'etym') && !existing?.etym && cleaned.etym) patch.etym = cleaned.etym;
    if (!hasBaseField(base, 'eg') && !existing?.eg && cleaned.eg) patch.eg = cleaned.eg;
    if (!hasBaseField(base, 'eg_zh') && !existing?.eg_zh && cleaned.eg_zh) patch.eg_zh = cleaned.eg_zh;
    if (!hasBaseField(base, 't') && !existing?.t && cleaned.t) patch.t = cleaned.t;
    if (!hasBaseField(base, 'd') && !existing?.d && cleaned.d) patch.d = cleaned.d;
    if (!hasBaseField(base, 'pos') && !existing?.pos && cleaned.pos) patch.pos = cleaned.pos;

    if (Object.keys(patch).length === 0) {
      return { written: false, reason: 'already_complete', canonicalWord, kind: 'enrich' };
    }

    const nextRecord: DictUserOverlayRecord = {
      ...(existing || {
        word: canonicalWord,
        sw: stripWordKey(canonicalWord),
        kind: 'enrich' as const,
        source,
        createdAt: now,
      }),
      ...patch,
      word: canonicalWord,
      sw: stripWordKey(canonicalWord),
      kind: 'enrich',
      source: existing?.source || source,
      model: existing?.model || modelStr,
      updatedAt: now,
    };

    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_DICT_USER_OVERLAY, 'readwrite');
    tx.objectStore(STORE_DICT_USER_OVERLAY).put(nextRecord);
    await waitTx(tx);
    return { written: true, canonicalWord, kind: 'enrich', record: nextRecord };
  }

  // Word is not in base dictionary -> check if overlay already has this word or its lemma candidate
  let targetWord = normalizedWord;
  let existing = await getDictUserOverlay(normalizedWord, dbName);
  if (!existing) {
    const candidates = generateLemmaCandidates(normalizedWord);
    for (let i = 1; i < candidates.length; i++) {
      const candRec = await getDictUserOverlay(candidates[i], dbName);
      if (candRec) {
        targetWord = candRec.word;
        existing = candRec;
        break;
      }
    }
  }

  if (!existing) {
    // New word MUST have a valid Chinese gloss (`t`) so we never create translation-less stubs
    if (!cleaned.t) {
      return { written: false, reason: 'missing_translation_for_new_word', canonicalWord: targetWord };
    }
    const newRecord: DictUserOverlayRecord = {
      word: targetWord,
      sw: stripWordKey(targetWord),
      kind: 'new',
      source,
      ...(modelStr ? { model: modelStr } : {}),
      t: cleaned.t,
      ...(cleaned.d ? { d: cleaned.d } : {}),
      ...(cleaned.pos ? { pos: cleaned.pos } : {}),
      ...(cleaned.p_us ? { p_us: cleaned.p_us } : {}),
      ...(cleaned.p_uk ? { p_uk: cleaned.p_uk } : {}),
      ...(cleaned.etym ? { etym: cleaned.etym } : {}),
      ...(cleaned.eg ? { eg: cleaned.eg } : {}),
      ...(cleaned.eg_zh ? { eg_zh: cleaned.eg_zh } : {}),
      createdAt: now,
      updatedAt: now,
    };
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_DICT_USER_OVERLAY, 'readwrite');
    tx.objectStore(STORE_DICT_USER_OVERLAY).put(newRecord);
    await waitTx(tx);
    return { written: true, canonicalWord: targetWord, kind: 'new', record: newRecord };
  }

  // Existing 'new' overlay record -> fill only missing fields
  const patch: Partial<DictUserOverlayRecord> = {};
  if (!existing.t && cleaned.t) patch.t = cleaned.t;
  if (!existing.d && cleaned.d) patch.d = cleaned.d;
  if (!existing.pos && cleaned.pos) patch.pos = cleaned.pos;
  if (!existing.p_us && cleaned.p_us) patch.p_us = cleaned.p_us;
  if (!existing.p_uk && cleaned.p_uk) patch.p_uk = cleaned.p_uk;
  if (!existing.etym && cleaned.etym) patch.etym = cleaned.etym;
  if (!existing.eg && cleaned.eg) patch.eg = cleaned.eg;
  if (!existing.eg_zh && cleaned.eg_zh) patch.eg_zh = cleaned.eg_zh;

  if (Object.keys(patch).length === 0) {
    return { written: false, reason: 'already_complete', canonicalWord: targetWord, kind: existing.kind };
  }

  const updatedRecord: DictUserOverlayRecord = {
    ...existing,
    ...patch,
    updatedAt: now,
  };
  const db = await openLuminaDb(dbName);
  const tx = db.transaction(STORE_DICT_USER_OVERLAY, 'readwrite');
  tx.objectStore(STORE_DICT_USER_OVERLAY).put(updatedRecord);
  await waitTx(tx);
  return { written: true, canonicalWord: targetWord, kind: existing.kind, record: updatedRecord };
}

export interface LookupDictWordResult {
  entry: DictWordRecord;
  canonicalWord: string;
  matchedViaLemma: boolean;
  source: 'idb' | 'shard' | 'overlay';
  fromOverlay?: boolean;
  overlayKind?: DictOverlayKind;
  overlaySource?: TrustedOverlaySource;
}

async function applyOverlayToBaseHit(
  baseHit: LookupDictWordResult,
  dbName: string,
): Promise<LookupDictWordResult> {
  const overlay = await getDictUserOverlay(baseHit.canonicalWord, dbName);
  if (!overlay) return baseHit;
  const { entry, merged } = mergeBaseEntryWithOverlay(baseHit.entry, overlay);
  if (!merged) return baseHit;
  return {
    ...baseHit,
    entry,
    fromOverlay: true,
    overlayKind: overlay.kind,
    overlaySource: overlay.source,
  };
}

export async function lookupDictWord(
  rawWord: string,
  options?: {
    dbName?: string;
    loadShard?: (shardKey: string) => Promise<ShardData | null>;
    includeOverlay?: boolean;
  },
): Promise<LookupDictWordResult | null> {
  const lower = String(rawWord || '').trim().toLowerCase();
  if (!lower) return null;
  const dbName = options?.dbName || LUMINA_DB_NAME;
  const includeOverlay = options?.includeOverlay === true;

  let baseHit: LookupDictWordResult | null = null;
  let idbCheckedReady = false;

  try {
    const db = await openLuminaDb(dbName);
    const hydrationStatus = await getMeta<string>('dict_hydration_status', dbName);

    if (hydrationStatus === 'ready') {
      idbCheckedReady = true;
      // 1. Direct exact hit in dict_words
      const directTx = db.transaction([STORE_DICT_WORDS, STORE_DICT_LEMMAS], 'readonly');
      const wordStore = directTx.objectStore(STORE_DICT_WORDS);
      const lemmaStore = directTx.objectStore(STORE_DICT_LEMMAS);

      const exact = (await idbReq(wordStore.get(lower))) as DictWordRecord | undefined;
      if (exact) {
        baseHit = { entry: exact, canonicalWord: exact.word, matchedViaLemma: false, source: 'idb' };
      }

      // 2. Lemma table hit
      if (!baseHit) {
        const lemmaRow = (await idbReq(lemmaStore.get(lower))) as DictLemmaRecord | undefined;
        if (lemmaRow?.canonical) {
          const canonicalRec = (await idbReq(wordStore.get(lemmaRow.canonical))) as DictWordRecord | undefined;
          if (canonicalRec) {
            baseHit = { entry: canonicalRec, canonicalWord: canonicalRec.word, matchedViaLemma: true, source: 'idb' };
          }
        }
      }

      // 3. Morphological fallback candidates
      if (!baseHit) {
        const candidates = generateLemmaCandidates(lower);
        for (let i = 1; i < candidates.length; i++) {
          const cand = candidates[i];
          const rec = (await idbReq(wordStore.get(cand))) as DictWordRecord | undefined;
          if (rec) {
            baseHit = { entry: rec, canonicalWord: rec.word, matchedViaLemma: true, source: 'idb' };
            break;
          }
        }
      }

      // 4. Stripped-symbol index lookup (e.g., well-being -> wellbeing)
      if (!baseHit) {
        const sw = stripWordKey(lower);
        if (sw && sw !== lower) {
          const swRec = (await idbReq(wordStore.index('sw').get(sw))) as DictWordRecord | undefined;
          if (swRec) {
            baseHit = { entry: swRec, canonicalWord: swRec.word, matchedViaLemma: swRec.word !== lower, source: 'idb' };
          }
        }
      }
    }
  } catch {
    // Fall through to shard fallback
  }

  // Cold-start fallback before IndexedDB hydration completes: read tiny gzipped first-letter shard (~50-250KB)
  if (!baseHit && !idbCheckedReady && options?.loadShard) {
    const shardKey = getShardKeyForWord(lower);
    let shard = shardMemoryCache.get(shardKey) || null;
    if (!shard) {
      shard = await options.loadShard(shardKey);
      if (shard) {
        shardMemoryCache.set(shardKey, shard);
      }
    }
    if (shard) {
      if (shard.words[lower]) {
        baseHit = {
          entry: normalizeDictTupleOrObject(lower, shard.words[lower]),
          canonicalWord: lower,
          matchedViaLemma: false,
          source: 'shard',
        };
      }
      if (!baseHit) {
        const expandedLemmas = getExpandedShardLemmas(shard);
        const lemmaTarget = expandedLemmas[lower];
        if (lemmaTarget) {
          const targetShardKey = getShardKeyForWord(lemmaTarget);
          let targetShard = shard;
          if (targetShardKey !== shardKey) {
            targetShard = shardMemoryCache.get(targetShardKey) || (await options.loadShard(targetShardKey)) || shard;
            if (targetShard) shardMemoryCache.set(targetShardKey, targetShard);
          }
          if (targetShard?.words[lemmaTarget]) {
            baseHit = {
              entry: normalizeDictTupleOrObject(lemmaTarget, targetShard.words[lemmaTarget]),
              canonicalWord: lemmaTarget,
              matchedViaLemma: true,
              source: 'shard',
            };
          }
        }
      }
      if (!baseHit) {
        const candidates = generateLemmaCandidates(lower);
        for (let i = 1; i < candidates.length; i++) {
          const cand = candidates[i];
          if (shard.words[cand]) {
            baseHit = {
              entry: normalizeDictTupleOrObject(cand, shard.words[cand]),
              canonicalWord: cand,
              matchedViaLemma: true,
              source: 'shard',
            };
            break;
          }
        }
      }
    }
  }

  if (baseHit) {
    return includeOverlay ? applyOverlayToBaseHit(baseHit, dbName) : baseHit;
  }

  // 5. Fallback to isolated user overlay layer (`dict_user_overlay`) ONLY when opt-in toggle is ON
  if (includeOverlay) {
    const directOverlay = await getDictUserOverlay(lower, dbName);
    if (directOverlay && directOverlay.kind === 'new') {
      return {
        entry: overlayRecordToDictWordRecord(directOverlay),
        canonicalWord: directOverlay.word,
        matchedViaLemma: false,
        source: 'overlay',
        fromOverlay: true,
        overlayKind: directOverlay.kind,
        overlaySource: directOverlay.source,
      };
    }
    const candidates = generateLemmaCandidates(lower);
    for (let i = 1; i < candidates.length; i++) {
      const candOverlay = await getDictUserOverlay(candidates[i], dbName);
      if (candOverlay && candOverlay.kind === 'new') {
        return {
          entry: overlayRecordToDictWordRecord(candOverlay),
          canonicalWord: candOverlay.word,
          matchedViaLemma: true,
          source: 'overlay',
          fromOverlay: true,
          overlayKind: candOverlay.kind,
          overlaySource: candOverlay.source,
        };
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Unified Word Memory DAO (Single Source of Truth Across All Wordbooks & Vocab)
// ---------------------------------------------------------------------------
export async function getWordMemory(word: string, dbName = LUMINA_DB_NAME): Promise<WordMemoryRecord | null> {
  const key = String(word || '').trim().toLowerCase();
  if (!key) return null;
  const db = await openLuminaDb(dbName);
  const tx = db.transaction(STORE_WORD_MEMORY, 'readonly');
  const rec = (await idbReq(tx.objectStore(STORE_WORD_MEMORY).get(key))) as WordMemoryRecord | undefined;
  return rec || null;
}

export async function upsertWordMemory(record: WordMemoryRecord, dbName = LUMINA_DB_NAME): Promise<WordMemoryRecord> {
  const key = String(record.word || '').trim().toLowerCase();
  const normalized: WordMemoryRecord = {
    ...record,
    word: key,
    isFavorited: record.isFavorited ? 1 : 0,
    updatedAt: record.updatedAt || Date.now(),
  };
  const db = await openLuminaDb(dbName);
  const tx = db.transaction(STORE_WORD_MEMORY, 'readwrite');
  tx.objectStore(STORE_WORD_MEMORY).put(normalized);
  await waitTx(tx);
  return normalized;
}

export async function getAllWordMemory(dbName = LUMINA_DB_NAME): Promise<WordMemoryRecord[]> {
  const db = await openLuminaDb(dbName);
  const tx = db.transaction(STORE_WORD_MEMORY, 'readonly');
  return (await idbReq(tx.objectStore(STORE_WORD_MEMORY).getAll())) as WordMemoryRecord[];
}

export async function getUnmasteredHighlightWords(dbName = LUMINA_DB_NAME): Promise<string[]> {
  const all = await getAllWordMemory(dbName);
  const words: string[] = [];
  for (const item of all) {
    if (item.status !== 'mastered' && (item.isFavorited === 1 || item.lookupCount > 0 || item.reps > 0)) {
      words.push(item.word);
    }
  }
  return words;
}

export async function appendStudyLog(log: Omit<StudyLogRecord, 'id'>, dbName = LUMINA_DB_NAME): Promise<void> {
  const db = await openLuminaDb(dbName);
  const tx = db.transaction(STORE_STUDY_LOGS, 'readwrite');
  tx.objectStore(STORE_STUDY_LOGS).add(log);
  await waitTx(tx);
}

// ---------------------------------------------------------------------------
// v1.7.x Lossless Migration Engine (chrome.storage.local -> lumina_db_v2)
// Preserves legacy storage keys untouched as rollback backup; syncs compact luminaHighlightSet.
// ---------------------------------------------------------------------------
export interface V1MigrationResult {
  migrated: boolean;
  alreadyDone: boolean;
  mergedWordCount: number;
  highlightCount: number;
  customBookCount: number;
}

export async function migrateV1StorageToIdb(
  storage: StorageAdapter,
  dbName = LUMINA_DB_NAME,
): Promise<V1MigrationResult> {
  const alreadyMigrated = await getMeta<boolean>('v1_migrated', dbName);
  if (alreadyMigrated) {
    const words = await getUnmasteredHighlightWords(dbName);
    return {
      migrated: false,
      alreadyDone: true,
      mergedWordCount: 0,
      highlightCount: words.length,
      customBookCount: 0,
    };
  }

  const raw = await storage.get([
    'luminaVocab',
    'luminaExtBookProgress',
    'luminaExtCustomBooks',
    'luminaExtVocabPrefs',
    'luminaExtStudyStats',
  ]);

  const now = Date.now();
  const mergedMap = new Map<string, WordMemoryRecord>();

  // 1. Load existing IDB word_memory records if any
  const existing = await getAllWordMemory(dbName);
  for (const rec of existing) {
    mergedMap.set(rec.word, rec);
  }

  // 2. Merge personal vocabulary book (`luminaVocab`)
  const rawVocab = Array.isArray(raw.luminaVocab) ? (raw.luminaVocab as Array<Record<string, unknown>>) : [];
  for (const entry of rawVocab) {
    const word = String(entry?.word || '').trim().toLowerCase();
    if (!word) continue;
    const status: MemoryStatus =
      entry.status === 'mastered' || entry.status === 'learning' ? entry.status : 'new';
    const card = normalizeFsrsCard(
      {
        status,
        reviewCount: Number(entry.reviewCount || 0),
        nextReviewAt: Number(entry.nextReviewAt || now),
        updatedAt: Number(entry.updatedAt || now),
      },
      now,
    );
    const candidate: WordMemoryRecord = {
      word,
      displayWord: String(entry.word || word).trim(),
      translation: typeof entry.translation === 'string' ? entry.translation : '',
      phoneticUs: typeof entry.phoneticUs === 'string' ? entry.phoneticUs : '',
      phoneticUk: typeof entry.phoneticUk === 'string' ? entry.phoneticUk : '',
      contextSentence: typeof entry.contextSentence === 'string' ? entry.contextSentence : '',
      contextSentenceZh: typeof entry.contextSentenceZh === 'string' ? entry.contextSentenceZh : '',
      sourceTitle: typeof entry.sourceTitle === 'string' ? entry.sourceTitle : '',
      sourceUrl: typeof entry.sourceUrl === 'string' ? entry.sourceUrl : '',
      sourceDomain: typeof entry.sourceDomain === 'string' ? entry.sourceDomain : '',
      etymologySummary: typeof entry.etymologySummary === 'string' ? entry.etymologySummary : '',
      etymologyMnemonic: typeof entry.etymologyMnemonic === 'string' ? entry.etymologyMnemonic : '',
      tags: Array.isArray(entry.tags) ? entry.tags.map(String) : [],
      status,
      stability: card.stability,
      difficulty: card.difficulty,
      reps: card.reps,
      lapses: card.lapses,
      state: card.state,
      lastReviewAt: card.lastReviewAt,
      nextReviewAt: card.nextReviewAt,
      reviewCount: card.reps,
      lookupCount: Math.max(1, Number(entry.lookupCount || 1)),
      isFavorited: 1,
      createdAt: Number(entry.createdAt || now),
      updatedAt: Number(entry.updatedAt || now),
    };

    const prev = mergedMap.get(word);
    mergedMap.set(word, prev ? mergeMemorySnapshots(prev, candidate) : candidate);
  }

  // 3. Merge exam wordbook progress (`luminaExtBookProgress`: { [bookId]: { [word]: progress } } or flat { [word]: progress })
  const rawProgress = (raw.luminaExtBookProgress && typeof raw.luminaExtBookProgress === 'object'
    ? raw.luminaExtBookProgress
    : {}) as Record<string, Record<string, unknown>>;

  const ingestBookProgressRecord = (wordKey: string, prog: Record<string, unknown>) => {
    const word = String(wordKey || '').trim().toLowerCase();
    if (!word) return;
    const status: MemoryStatus =
      prog.status === 'mastered' || prog.status === 'learning' ? prog.status : 'new';
    const card = normalizeFsrsCard(
      {
        status,
        stability: typeof prog.stability === 'number' ? prog.stability : undefined,
        difficulty: typeof prog.difficulty === 'number' ? prog.difficulty : undefined,
        reps: typeof prog.reps === 'number' ? prog.reps : Number(prog.reviewCount || 0),
        lapses: typeof prog.lapses === 'number' ? prog.lapses : 0,
        nextReviewAt: Number(prog.nextReviewAt || now),
        updatedAt: Number(prog.updatedAt || now),
      },
      now,
    );
    const candidate: WordMemoryRecord = {
      word,
      status,
      stability: card.stability,
      difficulty: card.difficulty,
      reps: card.reps,
      lapses: card.lapses,
      state: card.state,
      lastReviewAt: card.lastReviewAt,
      nextReviewAt: card.nextReviewAt,
      reviewCount: card.reps,
      lookupCount: Number(prog.lookupCount || 0),
      isFavorited: 0,
      createdAt: Number(prog.createdAt || now),
      updatedAt: Number(prog.updatedAt || now),
    };
    const prev = mergedMap.get(word);
    if (prev) {
      const merged = mergeMemorySnapshots(prev, candidate);
      // Preserve text metadata from personal vocab if present
      mergedMap.set(word, {
        ...candidate,
        ...prev,
        ...merged,
        isFavorited: prev.isFavorited || candidate.isFavorited ? 1 : 0,
      });
    } else {
      mergedMap.set(word, candidate);
    }
  };

  for (const [k, val] of Object.entries(rawProgress)) {
    if (!val || typeof val !== 'object') continue;
    if ('status' in val || 'reviewCount' in val || 'nextReviewAt' in val) {
      ingestBookProgressRecord(k, val);
    } else {
      // Nested by bookId -> word -> progress
      for (const [wKey, wProg] of Object.entries(val as Record<string, unknown>)) {
        if (wProg && typeof wProg === 'object') {
          ingestBookProgressRecord(wKey, wProg as Record<string, unknown>);
        }
      }
    }
  }

  // Write merged memory records in batches
  const db = await openLuminaDb(dbName);
  const allMerged = Array.from(mergedMap.values());
  await putRecordsInBatches(db, STORE_WORD_MEMORY, allMerged, 2000);

  // 4. Preserve custom books into wordbooks_meta & wordbook_items
  let customBookCount = 0;
  const rawCustomBooks = Array.isArray(raw.luminaExtCustomBooks)
    ? (raw.luminaExtCustomBooks as Array<Record<string, unknown>>)
    : [];
  if (rawCustomBooks.length > 0) {
    const customMetas: WordbookMetaRecord[] = [];
    const customItems: WordbookItemRecord[] = [];
    for (let i = 0; i < rawCustomBooks.length; i++) {
      const b = rawCustomBooks[i];
      const bookId = String(b.id || `custom_${i}`);
      const words = Array.isArray(b.words) ? b.words : [];
      customMetas.push({
        id: bookId,
        name: String(b.name || '自定义词书'),
        category: 'custom',
        sortOrder: 100 + i,
        wordCount: words.length,
        description: String(b.description || ''),
        isCustom: true,
        createdAt: Number(b.createdAt || now),
        updatedAt: Number(b.updatedAt || now),
      });
      words.forEach((w, seq) => {
        const word = typeof w === 'string' ? w.trim().toLowerCase() : String((w as Record<string, unknown>)?.word || '').trim().toLowerCase();
        if (word) {
          customItems.push({
            bookId,
            seq,
            word,
            chapter: typeof w === 'object' && w ? String((w as Record<string, unknown>).chapter || '') : '',
          });
        }
      });
      customBookCount++;
    }
    await putRecordsInBatches(db, STORE_WORDBOOKS_META, customMetas, 500);
    await putRecordsInBatches(db, STORE_WORDBOOK_ITEMS, customItems, 2000);
  }

  // 5. Preserve prefs & study stats snapshot into meta
  if (raw.luminaExtVocabPrefs) {
    await setMeta('v1_vocab_prefs_backup', raw.luminaExtVocabPrefs, dbName);
  }
  if (raw.luminaExtStudyStats) {
    await setMeta('v1_study_stats_backup', raw.luminaExtStudyStats, dbName);
  }

  // 6. Sync compact highlight set (ONLY unmastered word strings) to chrome.storage.local
  //    Legacy keys are intentionally left intact as rollback backup!
  const highlightWords = allMerged
    .filter((m) => m.status !== 'mastered' && (m.isFavorited === 1 || m.lookupCount > 0 || m.reps > 0))
    .map((m) => m.word);

  await storage.set({
    luminaHighlightSet: highlightWords,
    luminaV2MigrationBackupKept: true,
  });

  await setMeta('v1_migrated', true, dbName);
  await setMeta('v1_migrated_at', now, dbName);

  return {
    migrated: true,
    alreadyDone: false,
    mergedWordCount: allMerged.length,
    highlightCount: highlightWords.length,
    customBookCount,
  };
}

// ---------------------------------------------------------------------------
// Local Reader Documents Bookshelf DAO (`documents`)
// ---------------------------------------------------------------------------
export async function saveReaderDocument(doc: SavedDocumentRecord, dbName = LUMINA_DB_NAME): Promise<void> {
  const db = await openLuminaDb(dbName);
  const tx = db.transaction(STORE_DOCUMENTS, 'readwrite');
  tx.objectStore(STORE_DOCUMENTS).put({
    ...doc,
    updatedAt: doc.updatedAt || Date.now(),
  });
  await waitTx(tx);
}

export async function getReaderDocument(docId: string, dbName = LUMINA_DB_NAME): Promise<SavedDocumentRecord | null> {
  const db = await openLuminaDb(dbName);
  const tx = db.transaction(STORE_DOCUMENTS, 'readonly');
  const rec = (await idbReq(tx.objectStore(STORE_DOCUMENTS).get(docId))) as SavedDocumentRecord | undefined;
  return rec || null;
}

export async function listReaderDocuments(limit = 20, dbName = LUMINA_DB_NAME): Promise<SavedDocumentRecord[]> {
  const db = await openLuminaDb(dbName);
  const tx = db.transaction(STORE_DOCUMENTS, 'readonly');
  const all = (await idbReq(tx.objectStore(STORE_DOCUMENTS).getAll())) as SavedDocumentRecord[];
  return all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, limit);
}

export async function deleteReaderDocument(docId: string, dbName = LUMINA_DB_NAME): Promise<void> {
  const db = await openLuminaDb(dbName);
  const tx = db.transaction(STORE_DOCUMENTS, 'readwrite');
  tx.objectStore(STORE_DOCUMENTS).delete(docId);
  await waitTx(tx);
}

// ---------------------------------------------------------------------------
// Persistent TTS Audio LRU Cache DAO (`tts_audio_cache`, max 400 entries / 35 MB)
// ---------------------------------------------------------------------------
export async function getCachedTtsAudio(
  cacheKey: string,
  dbName = LUMINA_DB_NAME,
): Promise<TtsAudioCacheRecord | null> {
  try {
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_TTS_AUDIO_CACHE, 'readwrite');
    const store = tx.objectStore(STORE_TTS_AUDIO_CACHE);
    const rec = (await idbReq(store.get(cacheKey))) as TtsAudioCacheRecord | undefined;
    if (!rec) return null;
    const updated: TtsAudioCacheRecord = { ...rec, lastAccessedAt: Date.now() };
    store.put(updated);
    await waitTx(tx);
    return updated;
  } catch {
    return null;
  }
}

export async function putCachedTtsAudio(
  record: Omit<TtsAudioCacheRecord, 'createdAt' | 'lastAccessedAt'>,
  options?: {
    dbName?: string;
    maxEntries?: number;
    maxBytes?: number;
  },
): Promise<{ evictedCount: number; totalEntries: number; totalBytes: number }> {
  const dbName = options?.dbName || LUMINA_DB_NAME;
  const maxEntries = options?.maxEntries ?? MAX_TTS_CACHE_ENTRIES;
  const maxBytes = options?.maxBytes ?? MAX_TTS_CACHE_BYTES;

  const now = Date.now();
  const db = await openLuminaDb(dbName);

  const tx = db.transaction(STORE_TTS_AUDIO_CACHE, 'readwrite');
  const store = tx.objectStore(STORE_TTS_AUDIO_CACHE);
  store.put({
    ...record,
    createdAt: now,
    lastAccessedAt: now,
  } satisfies TtsAudioCacheRecord);

  // Read lightweight index metadata to enforce LRU eviction by lastAccessedAt
  const all = (await idbReq(store.getAll())) as TtsAudioCacheRecord[];
  all.sort((a, b) => (a.lastAccessedAt || 0) - (b.lastAccessedAt || 0)); // oldest first

  let totalBytes = all.reduce((sum, item) => sum + (item.byteSize || 0), 0);
  let totalEntries = all.length;
  let evictedCount = 0;

  for (const item of all) {
    if (totalEntries <= maxEntries && totalBytes <= maxBytes) break;
    if (item.cacheKey === record.cacheKey) continue;
    store.delete(item.cacheKey);
    totalEntries -= 1;
    totalBytes -= item.byteSize || 0;
    evictedCount += 1;
  }

  await waitTx(tx);
  return { evictedCount, totalEntries, totalBytes };
}

export async function getStorageOverview(dbName = LUMINA_DB_NAME): Promise<{
  dictWords: number;
  dictLemmas: number;
  dictOverlayCount: number;
  wordbookItems: number;
  wordMemory: number;
  documents: number;
  ttsCacheEntries: number;
  ttsCacheBytes: number;
}> {
  const db = await openLuminaDb(dbName);
  const tx = db.transaction(
    [
      STORE_DICT_WORDS,
      STORE_DICT_LEMMAS,
      STORE_DICT_USER_OVERLAY,
      STORE_WORDBOOK_ITEMS,
      STORE_WORD_MEMORY,
      STORE_DOCUMENTS,
      STORE_TTS_AUDIO_CACHE,
    ],
    'readonly',
  );
  const [dictWords, dictLemmas, dictOverlayCount, wordbookItems, wordMemory, documents, ttsAll] = await Promise.all([
    idbReq(tx.objectStore(STORE_DICT_WORDS).count()),
    idbReq(tx.objectStore(STORE_DICT_LEMMAS).count()),
    idbReq(tx.objectStore(STORE_DICT_USER_OVERLAY).count()),
    idbReq(tx.objectStore(STORE_WORDBOOK_ITEMS).count()),
    idbReq(tx.objectStore(STORE_WORD_MEMORY).count()),
    idbReq(tx.objectStore(STORE_DOCUMENTS).count()),
    idbReq(tx.objectStore(STORE_TTS_AUDIO_CACHE).getAll()) as Promise<TtsAudioCacheRecord[]>,
  ]);
  const ttsCacheBytes = ttsAll.reduce((s, r) => s + (r.byteSize || 0), 0);
  return {
    dictWords,
    dictLemmas,
    dictOverlayCount,
    wordbookItems,
    wordMemory,
    documents,
    ttsCacheEntries: ttsAll.length,
    ttsCacheBytes,
  };
}
