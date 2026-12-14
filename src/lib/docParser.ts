import { layoutPdfPagesToBlocks, type PdfColumnBox, type PdfPageInput } from '../shared/pdf/columnLayout';
import {
  isMarkdownFileName,
  looksLikeMarkdownOrMath,
  parseMarkdownBlocks,
  splitMarkdownSentences,
  type DocBlockKind,
  type MarkdownBlock,
  type TableAlign,
} from '../shared/markdown/index';
import {
  extractDocxBlocksFromZip,
  type DocxParagraphTarget,
  type JsZipLike,
} from '../shared/export/index';

// Lazy on-demand module loaders keep ~600 KB of PDF/DOCX parsers out of the initial JS bundle.
// Use the polyfilled `legacy` build so browsers without ES2026 APIs (e.g. Map.prototype.getOrInsertComputed,
// Math.sumPrecise, Uint8Array.fromBase64 in Chrome <= 144 / Safari) never crash during PDF parsing.
type PdfJsLegacyModule = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjsLoaderPromise: Promise<PdfJsLegacyModule> | null = null;
export async function loadPdfJs(): Promise<PdfJsLegacyModule> {
  if (!pdfjsLoaderPromise) {
    pdfjsLoaderPromise = Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    ])
      .then(([pdfjsLib, workerMod]) => {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
        return pdfjsLib;
      })
      .catch((err) => {
        pdfjsLoaderPromise = null;
        throw err;
      });
  }
  return pdfjsLoaderPromise;
}

export function buildPdfDocumentOptions(
  pdfjsLib: PdfJsLegacyModule,
  buffer: ArrayBuffer,
  extra?: { disableFontFace?: boolean },
) {
  const hasHttpOrigin =
    typeof window !== 'undefined' &&
    typeof window.location?.origin === 'string' &&
    /^https?:\/\//i.test(window.location.origin);

  return {
    // Always clone into an independent ArrayBuffer because PDF.js transfers `data.buffer`
    // to its Web Worker (detaching the underlying buffer).
    data: new Uint8Array(buffer.slice(0)),
    useSystemFonts: true,
    disableFontFace: extra?.disableFontFace ?? false,
    verbosity: pdfjsLib.VerbosityLevel?.ERRORS ?? 0,
    ...(hasHttpOrigin
      ? {
          cMapUrl: '/pdfjs/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: '/pdfjs/standard_fonts/',
        }
      : {}),
  };
}

function normalizePdfParseError(err: unknown): Error {
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name || '') : '';
  const msg = err instanceof Error ? err.message : String(err || '');
  if (name === 'PasswordException' || /password/i.test(msg)) {
    return new Error('该 PDF 已加密受密码保护，请先解除密码后再导入。');
  }
  if (name === 'InvalidPDFException' || /invalid pdf/i.test(msg)) {
    return new Error('无法识别该 PDF 文件，文件可能已损坏或并非标准 PDF 格式。');
  }
  if (name === 'MissingPDFException') {
    return new Error('PDF 文件读取失败或内容为空，请重新选择文件。');
  }
  if (/[\u4e00-\u9fff]/.test(msg)) {
    return err instanceof Error ? err : new Error(msg);
  }
  return new Error(msg ? `PDF 解析失败：${msg}` : 'PDF 文档解析失败，请检查文件是否完整。');
}

type JSZipStatic = typeof import('jszip');
let jszipLoaderPromise: Promise<JSZipStatic> | null = null;
export async function loadJsZip(): Promise<JSZipStatic> {
  if (!jszipLoaderPromise) {
    jszipLoaderPromise = import('jszip').then((m) => {
      const mod = m as unknown as { default?: JSZipStatic };
      return mod.default ?? (m as unknown as JSZipStatic);
    });
  }
  return jszipLoaderPromise;
}

export type DocumentFormat = 'pdf' | 'docx' | 'txt' | 'md';

export interface DocSentence {
  id: string;
  paragraphId: string;
  index: number;
  text: string;
  /** Optional cell coordinates for Markdown table cells */
  cellRow?: number;
  cellCol?: number;
  /** Optional label index inside a display math formula \text{...} template */
  mathLabelIndex?: number;
}

export interface DocParagraph {
  id: string;
  index: number;
  kind: DocBlockKind;
  pageNumber?: number;
  text: string;
  sentences: DocSentence[];
  headingLevel?: number;
  mathLatex?: string;
  mathTemplate?: string;
  mathLabels?: string[];
  codeLang?: string;
  listMarker?: string;
  listDepth?: number;
  tableRows?: string[][];
  tableAligns?: TableAlign[];
  tableHasHeader?: boolean;
  skipTranslation?: boolean;
  docxTarget?: DocxParagraphTarget;
  pdfBoxes?: PdfColumnBox[];
}

export interface ParsedDocument {
  id: string;
  fileName: string;
  format: DocumentFormat;
  fileSize: number;
  pageCount: number;
  charCount: number;
  sentenceCount: number;
  paragraphs: DocParagraph[];
  detectedLang: 'zh-CN' | 'en-US';
  richMarkdown?: boolean;
  /** Original binary buffer kept in local memory only (never uploaded) for lossless DOCX/PDF export */
  sourceBuffer?: ArrayBuffer;
}

const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc',
  'fig', 'eq', 'al', 'no', 'vol', 'ch', 'sec', 'inc', 'ltd', 'co',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'e.g', 'i.e', 'u.s', 'u.k', 'a.m', 'p.m', 'ph.d', 'cf', 'approx', 'ref',
]);

/**
 * Compute a fast deterministic content fingerprint (FNV-1a 64-bit hex) for IndexedDB caching.
 */
export function computeDocumentHash(fileName: string, textSample: string, totalChars: number): string {
  let h1 = 0xdeadbeef ^ totalChars;
  let h2 = 0x41c6ce57 ^ fileName.length;
  const src = `${fileName}|${totalChars}|${textSample.slice(0, 8000)}|${textSample.slice(-4000)}`;
  for (let i = 0; i < src.length; i++) {
    const ch = src.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export function detectDocumentLanguage(text: string): 'zh-CN' | 'en-US' {
  const sample = text.slice(0, 4000);
  const cjk = (sample.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (sample.match(/[A-Za-z]/g) || []).length;
  return cjk * 2.2 >= latin ? 'zh-CN' : 'en-US';
}

/**
 * Bilingual sentence splitter preserving abbreviations, decimals, version numbers, and quotes.
 */
export function splitIntoSentences(paragraphText: string): string[] {
  const clean = paragraphText.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= 24) return [clean];

  const results: string[] = [];
  let start = 0;
  const len = clean.length;

  for (let i = 0; i < len; i++) {
    const ch = clean[i];
    const isCjkEnd = ch === '。' || ch === '！' || ch === '？' || ch === '；';
    const isAsciiEnd = ch === '.' || ch === '!' || ch === '?';
    if (!isCjkEnd && !isAsciiEnd) continue;

    // Consume trailing punctuation & closing quotes/brackets
    let end = i + 1;
    while (end < len && /[.!?。！？"'”’）)\]】》]/.test(clean[end])) {
      end++;
    }

    if (isAsciiEnd) {
      // Skip decimals & version strings like 3.14 or v1.5
      if (ch === '.' && i > 0 && i + 1 < len && /\d/.test(clean[i - 1]) && /\d/.test(clean[i + 1])) {
        continue;
      }
      // Require whitespace or end-of-string after ASCII sentence terminator
      if (end < len && !/\s/.test(clean[end])) {
        continue;
      }
      // Avoid breaking common abbreviations (Dr., Fig., e.g., U.S.)
      if (ch === '.') {
        const before = clean.slice(start, i);
        const tokenMatch = before.match(/([A-Za-z]+(?:\.[A-Za-z]+)*)$/);
        if (tokenMatch) {
          const token = tokenMatch[1].toLowerCase();
          if (ABBREVIATIONS.has(token) || (token.length === 1 && /^[a-z]$/.test(token))) {
            continue;
          }
        }
      }
    }

    const piece = clean.slice(start, end).trim();
    if (piece) {
      // Merge tiny orphan fragments into previous sentence
      if (piece.length < 4 && results.length > 0) {
        results[results.length - 1] = `${results[results.length - 1]} ${piece}`;
      } else {
        results.push(piece);
      }
    }
    start = end;
    while (start < len && /\s/.test(clean[start])) start++;
    i = start - 1;
  }

  if (start < len) {
    const tail = clean.slice(start).trim();
    if (tail) {
      if (tail.length < 4 && results.length > 0) {
        results[results.length - 1] = `${results[results.length - 1]} ${tail}`;
      } else {
        results.push(tail);
      }
    }
  }

  return results.length > 0 ? results : [clean];
}

function buildParagraphs(
  rawBlocks: Array<{
    text: string;
    kind: 'heading' | 'paragraph';
    pageNumber?: number;
    docxTarget?: DocxParagraphTarget;
    pdfBoxes?: PdfColumnBox[];
  }>,
): DocParagraph[] {
  const paragraphs: DocParagraph[] = [];
  for (const block of rawBlocks) {
    const trimmed = block.text.replace(/\s+/g, ' ').trim();
    if (!trimmed) continue;
    const pIdx = paragraphs.length;
    const pId = `p${pIdx}`;
    const sentenceTexts = block.kind === 'heading' ? [trimmed] : splitIntoSentences(trimmed);
    const sentences: DocSentence[] = sentenceTexts.map((sText, sIdx) => ({
      id: `${pId}-s${sIdx}`,
      paragraphId: pId,
      index: sIdx,
      text: sText,
    }));
    paragraphs.push({
      id: pId,
      index: pIdx,
      kind: block.kind,
      pageNumber: block.pageNumber,
      text: trimmed,
      sentences,
      docxTarget: block.docxTarget,
      pdfBoxes: block.pdfBoxes,
    });
  }
  return paragraphs;
}

function decodeTextBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  // UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  // UTF-16LE / UTF-16BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

function buildMarkdownParagraphs(blocks: MarkdownBlock[]): DocParagraph[] {
  const paragraphs: DocParagraph[] = [];

  for (const block of blocks) {
    const pIdx = paragraphs.length;
    const pId = `p${pIdx}`;

    if (block.kind === 'hr' || block.kind === 'code') {
      paragraphs.push({
        id: pId,
        index: pIdx,
        kind: block.kind,
        codeLang: block.codeLang,
        text: block.text,
        sentences: [],
        skipTranslation: true,
      });
      continue;
    }

    if (block.kind === 'math') {
      const labels = block.mathLabels || [];
      const sentences: DocSentence[] = labels.map((label, sIdx) => ({
        id: `${pId}-s${sIdx}`,
        paragraphId: pId,
        index: sIdx,
        text: label,
        mathLabelIndex: sIdx,
      }));
      paragraphs.push({
        id: pId,
        index: pIdx,
        kind: 'math',
        text: block.mathLatex || block.text,
        mathLatex: block.mathLatex || block.text,
        mathTemplate: block.mathTemplate,
        mathLabels: labels.length > 0 ? labels : undefined,
        sentences,
        skipTranslation: sentences.length === 0,
      });
      continue;
    }

    if (block.kind === 'table' && block.tableRows && block.tableRows.length > 0) {
      const sentences: DocSentence[] = [];
      let sIdx = 0;
      block.tableRows.forEach((row, rIdx) => {
        row.forEach((cell, cIdx) => {
          const cleanCell = cell.trim();
          if (!cleanCell) return;
          sentences.push({
            id: `${pId}-s${sIdx}`,
            paragraphId: pId,
            index: sIdx,
            text: cleanCell,
            cellRow: rIdx,
            cellCol: cIdx,
          });
          sIdx++;
        });
      });
      paragraphs.push({
        id: pId,
        index: pIdx,
        kind: 'table',
        text: block.text,
        tableRows: block.tableRows,
        tableAligns: block.tableAligns,
        tableHasHeader: block.tableHasHeader,
        sentences,
        skipTranslation: sentences.length === 0,
      });
      continue;
    }

    const trimmed = block.text.replace(/\s+/g, ' ').trim();
    if (!trimmed) continue;
    const sentenceTexts =
      block.kind === 'heading' ? [trimmed] : splitMarkdownSentences(trimmed);
    const sentences: DocSentence[] = sentenceTexts.map((sText, sIdx) => ({
      id: `${pId}-s${sIdx}`,
      paragraphId: pId,
      index: sIdx,
      text: sText,
    }));
    paragraphs.push({
      id: pId,
      index: pIdx,
      kind: block.kind,
      headingLevel: block.headingLevel,
      listMarker: block.listMarker,
      listDepth: block.listDepth,
      text: trimmed,
      sentences,
    });
  }

  return paragraphs;
}

export function parseMarkdownText(
  text: string,
  fileName: string,
  fileSize = text.length,
): ParsedDocument {
  const blocks = parseMarkdownBlocks(text);
  const paragraphs = buildMarkdownParagraphs(blocks);
  const fullText = paragraphs.map((p) => p.text).join('\n');
  const sentenceCount = paragraphs.reduce((sum, p) => sum + p.sentences.length, 0);

  return {
    id: computeDocumentHash(fileName, fullText, fullText.length),
    fileName,
    format: 'md',
    fileSize,
    pageCount: 1,
    charCount: fullText.length,
    sentenceCount,
    paragraphs,
    detectedLang: detectDocumentLanguage(fullText),
    richMarkdown: true,
  };
}

export function parsePlainText(
  text: string,
  fileName: string,
  fileSize = text.length,
): ParsedDocument {
  if (isMarkdownFileName(fileName) || looksLikeMarkdownOrMath(text)) {
    return parseMarkdownText(text, fileName, fileSize);
  }
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const rawChunks = normalized.split(/\n{2,}/).map((c) => c.trim()).filter(Boolean);

  const blocks: Array<{ text: string; kind: 'heading' | 'paragraph' }> = [];
  for (const chunk of rawChunks) {
    const lines = chunk.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 1 && (/^#{1,6}\s+/.test(lines[0]) || (lines[0].length <= 72 && !/[。.!?]$/.test(lines[0]) && blocks.length === 0))) {
      blocks.push({ text: lines[0].replace(/^#{1,6}\s+/, ''), kind: 'heading' });
      continue;
    }
    // Check if lines inside a single block start with markdown headings or list items
    let buffer: string[] = [];
    const flushBuffer = () => {
      if (buffer.length === 0) return;
      const joined = buffer.reduce((acc, line) => {
        if (!acc) return line;
        if (acc.endsWith('-') && /^[a-z]/.test(line)) return acc.slice(0, -1) + line;
        const cjkJoin = /[\u4e00-\u9fff]$/.test(acc) && /^[\u4e00-\u9fff]/.test(line);
        return cjkJoin ? `${acc}${line}` : `${acc} ${line}`;
      }, '');
      blocks.push({ text: joined, kind: 'paragraph' });
      buffer = [];
    };

    for (const line of lines) {
      if (/^#{1,6}\s+/.test(line)) {
        flushBuffer();
        blocks.push({ text: line.replace(/^#{1,6}\s+/, ''), kind: 'heading' });
      } else if (/^([-*•]|\d+[.)、])\s+/.test(line) && buffer.length > 0) {
        flushBuffer();
        buffer.push(line);
      } else {
        buffer.push(line);
      }
    }
    flushBuffer();
  }

  const paragraphs = buildParagraphs(blocks);
  const fullText = paragraphs.map((p) => p.text).join('\n');
  const sentenceCount = paragraphs.reduce((sum, p) => sum + p.sentences.length, 0);

  return {
    id: computeDocumentHash(fileName, fullText, fullText.length),
    fileName,
    format: 'txt',
    fileSize,
    pageCount: 1,
    charCount: fullText.length,
    sentenceCount,
    paragraphs,
    detectedLang: detectDocumentLanguage(fullText),
  };
}

export async function parseDocxBuffer(
  buffer: ArrayBuffer,
  fileName: string,
): Promise<ParsedDocument> {
  const JSZip = await loadJsZip();
  const zip = await JSZip.loadAsync(buffer);
  const blocks = await extractDocxBlocksFromZip(zip as unknown as JsZipLike);

  if (blocks.length === 0) {
    throw new Error('未在 Word 文档中提取到可读文本内容。');
  }

  const paragraphs = buildParagraphs(blocks);
  const fullText = paragraphs.map((p) => p.text).join('\n');
  const sentenceCount = paragraphs.reduce((sum, p) => sum + p.sentences.length, 0);

  return {
    id: computeDocumentHash(fileName, fullText, fullText.length),
    fileName,
    format: 'docx',
    fileSize: buffer.byteLength,
    pageCount: Math.max(1, Math.ceil(fullText.length / 1800)),
    charCount: fullText.length,
    sentenceCount,
    paragraphs,
    detectedLang: detectDocumentLanguage(fullText),
    sourceBuffer: buffer.slice(0),
  };
}

export async function parsePdfBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  onProgress?: (page: number, total: number) => void,
): Promise<ParsedDocument> {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength === 0) {
    throw new Error('PDF 文件内容为空或无法读取，请重新选择有效的 .pdf 文件。');
  }

  // Clone upfront BEFORE pdfjs transfers data to its Worker (which detaches the passed ArrayBuffer).
  const originalByteLength = buffer.byteLength;
  const sourceBufferCopy = buffer.slice(0);

  const pdfjsLib = await loadPdfJs();
  let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;

  try {
    loadingTask = pdfjsLib.getDocument(
      buildPdfDocumentOptions(pdfjsLib, sourceBufferCopy, { disableFontFace: true }),
    );
    const pdf = await loadingTask.promise;
    const totalPages = pdf.numPages;

    const pages: PdfPageInput[] = [];

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      onProgress?.(pageNum, totalPages);
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();

      const items: PdfPageInput['items'] = [];
      for (const raw of content.items) {
        if (!('str' in raw)) continue;
        const str = raw.str;
        if (!str || !str.trim()) continue;
        const tr = raw.transform || [1, 0, 0, 1, 0, 0];
        const h = Math.max(Math.abs(tr[3]) || Math.abs(raw.height) || 11, 6);
        items.push({
          str,
          x: tr[4] || 0,
          y: tr[5] || 0,
          w: raw.width || 0,
          h,
        });
      }

      if (items.length === 0) continue;
      pages.push({
        pageNumber: pageNum,
        width: viewport?.width || 612,
        height: viewport?.height || 792,
        items,
      });
    }

    const blocks = layoutPdfPagesToBlocks(pages);

    if (blocks.length === 0) {
      throw new Error('未在该 PDF 中检测到可提取文本（可能是纯图片扫描件 PDF）。');
    }

    const paragraphs = buildParagraphs(blocks);
    const fullText = paragraphs.map((p) => p.text).join('\n');
    const sentenceCount = paragraphs.reduce((sum, p) => sum + p.sentences.length, 0);

    return {
      id: computeDocumentHash(fileName, fullText, fullText.length),
      fileName,
      format: 'pdf',
      fileSize: originalByteLength,
      pageCount: totalPages,
      charCount: fullText.length,
      sentenceCount,
      paragraphs,
      detectedLang: detectDocumentLanguage(fullText),
      sourceBuffer: sourceBufferCopy,
    };
  } catch (err) {
    throw normalizePdfParseError(err);
  } finally {
    if (loadingTask) {
      await loadingTask.destroy().catch(() => {});
    }
  }
}

export async function parseUploadedFile(
  file: File,
  onProgress?: (page: number, total: number) => void,
): Promise<ParsedDocument> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.doc')) {
    throw new Error('暂不支持旧版二进制 .doc 格式，请在 Word/WPS 中另存为 .docx 后拖入。');
  }
  const buffer = await file.arrayBuffer();
  if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
    return parsePdfBuffer(buffer, file.name, onProgress);
  }
  if (
    lower.endsWith('.docx') ||
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return parseDocxBuffer(buffer, file.name);
  }
  if (
    lower.endsWith('.txt') ||
    lower.endsWith('.md') ||
    lower.endsWith('.markdown') ||
    lower.endsWith('.mdx') ||
    file.type.startsWith('text/')
  ) {
    const decoded = decodeTextBuffer(buffer);
    if (isMarkdownFileName(file.name) || looksLikeMarkdownOrMath(decoded)) {
      return parseMarkdownText(decoded, file.name, file.size);
    }
    return parsePlainText(decoded, file.name, file.size);
  }
  throw new Error('目前支持拖拽 PDF (.pdf)、Word (.docx)、Markdown (.md) 与纯文本 (.txt) 文件。');
}

// ---------------------------------------------------------------------------
// IndexedDB Translation Cache for Instant 0ms Reloads on Repeat Documents
// ---------------------------------------------------------------------------
const IDB_NAME = 'lumina_doc_reader_v1';
const IDB_STORE = 'doc_translations';

function openReaderDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadCachedDocTranslations(cacheKey: string): Promise<Record<string, string>> {
  try {
    const db = await openReaderDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(cacheKey);
      req.onsuccess = () => resolve((req.result as Record<string, string>) || {});
      req.onerror = () => resolve({});
    });
  } catch {
    return {};
  }
}

export async function saveCachedDocTranslations(
  cacheKey: string,
  map: Record<string, string>,
): Promise<void> {
  try {
    const db = await openReaderDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(map, cacheKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore quota errors gracefully
  }
}
