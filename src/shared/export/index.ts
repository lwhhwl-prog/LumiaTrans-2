/**
 * Lumina Translate — Shared 100% Offline Local Document Export & OOXML Round-Trip Engine
 * - Full OOXML (.docx) parser & in-place patcher covering body, tables, headers, footers,
 *   text boxes (w:txbxContent), footnotes, and endnotes while preserving images & styles 100%
 * - Lightweight zero-dependency structured .docx builder (for MD / PDF / TXT -> DOCX)
 * - Lossless Markdown exporter (preserving headings, tables, lists, code, hr, KaTeX formulas)
 * - Standalone single-file offline HTML & Print-to-PDF exporter
 * - Plain text (.txt) exporter
 */

import {
  normalizeLatexForKatex,
  reassembleTranslatedMath,
  tokenizeInlineMarkdown,
  type DocBlockKind,
  type InlineToken,
  type TableAlign,
} from '../markdown/index';
import type { PdfColumnBox } from '../pdf/columnLayout';

export {
  autoFitSelectableOverlayDoc,
  buildPdfFromJpegPages,
  renderLayoutPreservedPdfBinary,
  renderSelectablePdfOverlayPrintHtml,
  splitTextAcrossColumnBoxes,
  type PdfExportLayoutMode,
  type PdfJpegPageInput,
  type PdfJsRenderDocLike,
  type PdfOverlayParagraph,
} from './pdfWriter';

export type DocxZone =
  | 'body'
  | 'table'
  | 'textbox'
  | 'header'
  | 'footer'
  | 'footnote'
  | 'endnote';

export interface DocxParagraphTarget {
  partPath: string;
  pIndex: number;
  zone: DocxZone;
}

export interface ExportableSentence {
  id: string;
  paragraphId: string;
  index: number;
  text: string;
  cellRow?: number;
  cellCol?: number;
  tableRow?: number;
  tableCol?: number;
  mathLabelIndex?: number;
}

export interface ExportableParagraph {
  id: string;
  index: number;
  kind: DocBlockKind;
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
  tableAligns?: TableAlign[];
  tableHasHeader?: boolean;
  tableRowCount?: number;
  tableColCount?: number;
  skipTranslation?: boolean;
  isMarkdown?: boolean;
  docxTarget?: DocxParagraphTarget;
  pdfBoxes?: PdfColumnBox[];
  sentences: ExportableSentence[];
}

export interface ExportableDocument {
  id: string;
  fileName: string;
  format: 'pdf' | 'docx' | 'txt' | 'md';
  pageCount: number;
  richMarkdown?: boolean;
  paragraphs: ExportableParagraph[];
}

export type ExportFormat = 'original' | 'docx' | 'md' | 'pdf' | 'pdf-print' | 'html' | 'txt';
export type ExportMode = 'translated' | 'bilingual-stacked' | 'bilingual-side';

export interface JsZipLike {
  file(name: string): { async(type: 'string' | 'uint8array'): Promise<string | Uint8Array> } | null;
  file(name: string, data: string | Uint8Array): JsZipLike;
  files: Record<string, { name: string; dir: boolean }>;
  generateAsync(options: { type: 'uint8array'; compression?: 'DEFLATE' | 'STORE' }): Promise<Uint8Array>;
}

export interface JsZipStaticLike {
  new (): JsZipLike;
  loadAsync(data: ArrayBuffer | Uint8Array): Promise<JsZipLike>;
}

export interface KatexLike {
  renderToString(
    tex: string,
    options?: {
      displayMode?: boolean;
      throwOnError?: boolean;
      strict?: 'error' | 'ignore' | 'warn' | boolean;
      trust?: boolean;
    },
  ): string;
}

export interface ExtractedDocxBlock {
  text: string;
  kind: 'heading' | 'paragraph';
  docxTarget: DocxParagraphTarget;
}

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';

function hasAncestorLocalName(node: Node | null, stopAt: Node | null, names: Set<string>): boolean {
  let cur = node?.parentNode || null;
  while (cur && cur !== stopAt) {
    if (cur.nodeType === 1 && names.has((cur as Element).localName)) {
      return true;
    }
    cur = cur.parentNode;
  }
  return false;
}

const SKIP_DESCEND_IN_P = new Set([
  'pPr',
  'rPr',
  'del',
  'txbxContent',
  'Fallback',
  'instrText',
  'fldChar',
]);

/**
 * Extracts visible text directly owned by a `<w:p>` element without descending into nested
 * `<w:txbxContent>` text boxes (which have their own `<w:p>` elements) or `mc:Fallback` duplicates.
 */
function extractDirectParagraphText(pNode: Element): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    for (let i = 0; i < node.childNodes.length; i++) {
      const child = node.childNodes[i];
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      const local = el.localName;
      if (SKIP_DESCEND_IN_P.has(local)) continue;
      if (local === 't') {
        parts.push(el.textContent || '');
      } else if (local === 'tab' || local === 'br' || local === 'cr') {
        parts.push(' ');
      } else {
        walk(el);
      }
    }
  };
  walk(pNode);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

function isSeparatorNoteParagraph(pNode: Element): boolean {
  let cur: Node | null = pNode.parentNode;
  while (cur && cur.nodeType === 1) {
    const el = cur as Element;
    if (el.localName === 'footnote' || el.localName === 'endnote') {
      const noteType = (el.getAttribute('w:type') || el.getAttribute('type') || '').toLowerCase();
      return noteType === 'separator' || noteType === 'continuationseparator' || noteType === 'continuationnotice';
    }
    cur = cur.parentNode;
  }
  return false;
}

function classifyDocxZone(partPath: string, pNode: Element): DocxZone {
  if (/^word\/header/i.test(partPath)) return 'header';
  if (/^word\/footer/i.test(partPath)) return 'footer';
  if (/^word\/footnotes\.xml$/i.test(partPath)) return 'footnote';
  if (/^word\/endnotes\.xml$/i.test(partPath)) return 'endnote';
  if (hasAncestorLocalName(pNode, null, new Set(['txbxContent']))) return 'textbox';
  if (hasAncestorLocalName(pNode, null, new Set(['tc', 'tbl']))) return 'table';
  return 'body';
}

/**
 * Lists all text-bearing OOXML parts inside a .docx archive in deterministic reading order:
 * body (`word/document.xml`) -> headers -> footers -> footnotes -> endnotes.
 */
export function listDocxTextPartPaths(zip: JsZipLike): string[] {
  const names = Object.keys(zip.files || {}).filter((n) => !zip.files[n]?.dir);
  const parts: string[] = [];
  if (names.includes('word/document.xml')) parts.push('word/document.xml');

  const sortNum = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  const headers = names.filter((n) => /^word\/header\d*\.xml$/i.test(n)).sort(sortNum);
  const footers = names.filter((n) => /^word\/footer\d*\.xml$/i.test(n)).sort(sortNum);
  parts.push(...headers, ...footers);

  if (names.includes('word/footnotes.xml')) parts.push('word/footnotes.xml');
  if (names.includes('word/endnotes.xml')) parts.push('word/endnotes.xml');
  return parts;
}

/**
 * Extracts all translatable paragraphs across body, tables, text boxes, headers, footers,
 * footnotes, and endnotes from a .docx ZIP archive, tagging every block with its exact OOXML target.
 */
export async function extractDocxBlocksFromZip(zip: JsZipLike): Promise<ExtractedDocxBlock[]> {
  const partPaths = listDocxTextPartPaths(zip);
  if (partPaths.length === 0) {
    throw new Error('无效的 Word (.docx) 文件：未找到 word/document.xml。');
  }

  const parser = new DOMParser();
  const blocks: ExtractedDocxBlock[] = [];

  for (const partPath of partPaths) {
    const fileEntry = zip.file(partPath);
    if (!fileEntry) continue;
    const xmlText = (await fileEntry.async('string')) as string;
    const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
    if (xmlDoc.getElementsByTagName('parsererror').length > 0) {
      if (partPath === 'word/document.xml') {
        throw new Error('Word XML 结构解析失败，请确认文件未损坏。');
      }
      continue;
    }

    const pNodes = Array.from(xmlDoc.getElementsByTagNameNS('*', 'p'));
    for (let pIndex = 0; pIndex < pNodes.length; pIndex++) {
      const pNode = pNodes[pIndex];
      // Skip duplicate fallback paragraphs inside mc:AlternateContent/mc:Fallback
      if (hasAncestorLocalName(pNode, xmlDoc.documentElement, new Set(['Fallback']))) {
        continue;
      }
      if ((partPath === 'word/footnotes.xml' || partPath === 'word/endnotes.xml') && isSeparatorNoteParagraph(pNode)) {
        continue;
      }

      const text = extractDirectParagraphText(pNode);
      if (!text) continue;

      let styleVal = '';
      const pPr = Array.from(pNode.childNodes).find(
        (c) => c.nodeType === 1 && (c as Element).localName === 'pPr',
      ) as Element | undefined;
      if (pPr) {
        const pStyle = pPr.getElementsByTagNameNS('*', 'pStyle')[0];
        if (pStyle) {
          styleVal = pStyle.getAttribute('w:val') || pStyle.getAttribute('val') || '';
        }
      }
      const outlineLvl = pPr?.getElementsByTagNameNS('*', 'outlineLvl')[0];
      const zone = classifyDocxZone(partPath, pNode);
      const isHeading =
        zone === 'body' &&
        (/^(Heading|Title|Subtitle|标题|TOC)/i.test(styleVal) || Boolean(outlineLvl)) &&
        text.length <= 160;

      blocks.push({
        text,
        kind: isHeading ? 'heading' : 'paragraph',
        docxTarget: { partPath, pIndex, zone },
      });
    }
  }

  return blocks;
}

/**
 * Joins all translated sentences of a paragraph cleanly (falling back to original sentence if untranslated).
 */
export function getParagraphTranslatedText(
  para: ExportableParagraph,
  translations: Record<string, string>,
  fallbackToOriginal = true,
): string {
  if (para.kind === 'math' && para.mathTemplate && para.mathLabels && para.mathLabels.length > 0) {
    const labelTrans = para.sentences.map((s) => translations[s.id]);
    return reassembleTranslatedMath(para.mathTemplate, para.mathLabels, labelTrans);
  }
  if (para.sentences.length === 0) return para.text;
  const parts = para.sentences.map((s) => {
    const tr = translations[s.id]?.trim();
    return tr || (fallbackToOriginal ? s.text : '');
  });
  const nonEmpty = parts.filter(Boolean);
  if (nonEmpty.length === 0) return '';
  return nonEmpty.reduce((acc, seg) => {
    if (!acc) return seg;
    const cjkJoin = /[\u4e00-\u9fff。！？；：、，]$/.test(acc) && /^[\u4e00-\u9fff]/.test(seg);
    return cjkJoin ? `${acc}${seg}` : `${acc} ${seg}`;
  }, '');
}

export function hasParagraphTranslation(
  para: ExportableParagraph,
  translations: Record<string, string>,
): boolean {
  return para.sentences.some((s) => Boolean(translations[s.id]?.trim()));
}

/**
 * Collects direct `<w:t>` elements belonging to `pNode` without touching nested `<w:txbxContent>`,
 * `<w:drawing>`, `<w:pict>`, `<w:del>`, `mc:Fallback`, or `<w:instrText>`.
 */
function collectDirectTextNodes(pNode: Element): Element[] {
  const out: Element[] = [];
  const walk = (node: Node) => {
    for (let i = 0; i < node.childNodes.length; i++) {
      const child = node.childNodes[i];
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      const local = el.localName;
      if (SKIP_DESCEND_IN_P.has(local) || local === 'drawing' || local === 'pict') continue;
      if (local === 't') {
        out.push(el);
      } else {
        walk(el);
      }
    }
  };
  walk(pNode);
  return out;
}

function findFirstDirectRunPr(pNode: Element): Element | null {
  for (let i = 0; i < pNode.childNodes.length; i++) {
    const child = pNode.childNodes[i];
    if (child.nodeType !== 1) continue;
    const el = child as Element;
    if (el.localName === 'r') {
      const hasT = Array.from(el.childNodes).some((c) => c.nodeType === 1 && (c as Element).localName === 't');
      if (hasT) {
        const rPr = Array.from(el.childNodes).find((c) => c.nodeType === 1 && (c as Element).localName === 'rPr') as
          | Element
          | undefined;
        if (rPr) return rPr;
      }
    }
  }
  return null;
}

function createStyledRun(
  xmlDoc: Document,
  text: string,
  templateRPr: Element | null,
  accentColorHex?: string,
): Element {
  const r = xmlDoc.createElementNS(W_NS, 'w:r');
  const rPr = templateRPr
    ? (templateRPr.cloneNode(true) as Element)
    : xmlDoc.createElementNS(W_NS, 'w:rPr');
  if (accentColorHex) {
    const oldColor = Array.from(rPr.childNodes).find(
      (c) => c.nodeType === 1 && (c as Element).localName === 'color',
    );
    if (oldColor) rPr.removeChild(oldColor);
    const colorEl = xmlDoc.createElementNS(W_NS, 'w:color');
    colorEl.setAttributeNS(W_NS, 'w:val', accentColorHex);
    rPr.appendChild(colorEl);
  }
  if (rPr.childNodes.length > 0) {
    r.appendChild(rPr);
  }
  const t = xmlDoc.createElementNS(W_NS, 'w:t');
  t.setAttributeNS(XML_NS, 'xml:space', 'preserve');
  t.textContent = text;
  r.appendChild(t);
  return r;
}

/**
 * In-place OOXML Round-Trip `.docx` Exporter:
 * Opens the original `.docx` archive via JSZip, preserves 100% of images, charts, page layout,
 * styles, themes, merged table cells, headers, footers, text boxes, footnotes, and endnotes,
 * and surgically patches ONLY the translated text nodes.
 */
export async function exportDocxInPlace(params: {
  JSZip: JsZipStaticLike;
  sourceBuffer: ArrayBuffer;
  doc: ExportableDocument;
  translations: Record<string, string>;
  mode: ExportMode;
}): Promise<Uint8Array> {
  const { JSZip, sourceBuffer, doc, translations, mode } = params;
  const zip = await JSZip.loadAsync(sourceBuffer);

  // Group translated paragraphs by XML part path
  const byPart = new Map<string, Array<{ pIndex: number; zone: DocxZone; translated: string }>>();
  for (const para of doc.paragraphs) {
    if (!para.docxTarget) continue;
    if (!hasParagraphTranslation(para, translations)) continue;
    const translated = getParagraphTranslatedText(para, translations, true).trim();
    if (!translated) continue;
    const list = byPart.get(para.docxTarget.partPath) || [];
    list.push({
      pIndex: para.docxTarget.pIndex,
      zone: para.docxTarget.zone,
      translated,
    });
    byPart.set(para.docxTarget.partPath, list);
  }

  const parser = new DOMParser();
  const serializer = new XMLSerializer();

  for (const [partPath, items] of byPart.entries()) {
    const entry = zip.file(partPath);
    if (!entry) continue;
    const xmlText = (await entry.async('string')) as string;
    const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
    if (xmlDoc.getElementsByTagName('parsererror').length > 0) continue;

    const pNodes = Array.from(xmlDoc.getElementsByTagNameNS('*', 'p'));
    // Process in reverse index order so inserting bilingual sibling paragraphs never shifts earlier indices!
    const sortedItems = [...items].sort((a, b) => b.pIndex - a.pIndex);

    for (const item of sortedItems) {
      const pNode = pNodes[item.pIndex];
      if (!pNode) continue;

      if (mode === 'translated') {
        const directTs = collectDirectTextNodes(pNode);
        if (directTs.length > 0) {
          directTs[0].setAttributeNS(XML_NS, 'xml:space', 'preserve');
          directTs[0].textContent = item.translated;
          for (let i = 1; i < directTs.length; i++) {
            directTs[i].textContent = '';
          }
        } else {
          pNode.appendChild(createStyledRun(xmlDoc, item.translated, findFirstDirectRunPr(pNode)));
        }
      } else {
        // Bilingual mode: keep original paragraph intact; append translated text right below
        const compactZone = item.zone === 'header' || item.zone === 'footer';
        if (compactZone) {
          // Headers & footers have tight height constraints: append cleanly inline with separator
          pNode.appendChild(createStyledRun(xmlDoc, `  |  ${item.translated}`, findFirstDirectRunPr(pNode), '334155'));
        } else if (pNode.parentNode) {
          const siblingP = xmlDoc.createElementNS(W_NS, 'w:p');
          const origPPr = Array.from(pNode.childNodes).find(
            (c) => c.nodeType === 1 && (c as Element).localName === 'pPr',
          ) as Element | undefined;
          if (origPPr) {
            const clonedPPr = origPPr.cloneNode(true) as Element;
            // Remove list numbering on translated sibling so numbered lists (1., 2., 3.) don't double-increment!
            const numPr = Array.from(clonedPPr.childNodes).find(
              (c) => c.nodeType === 1 && (c as Element).localName === 'numPr',
            );
            if (numPr) clonedPPr.removeChild(numPr);
            // Remove pageBreakBefore so bilingual pair stays together
            const pageBreak = Array.from(clonedPPr.childNodes).find(
              (c) => c.nodeType === 1 && (c as Element).localName === 'pageBreakBefore',
            );
            if (pageBreak) clonedPPr.removeChild(pageBreak);
            siblingP.appendChild(clonedPPr);
          }
          siblingP.appendChild(createStyledRun(xmlDoc, item.translated, findFirstDirectRunPr(pNode), '1E3A8A'));
          pNode.parentNode.insertBefore(siblingP, pNode.nextSibling);
        }
      }
    }

    const updatedXml = serializer.serializeToString(xmlDoc);
    zip.file(partPath, updatedXml);
  }

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function stripInlineMarkdownToPlain(text: string): string {
  const tokens = tokenizeInlineMarkdown(text);
  const flatten = (list: InlineToken[]): string =>
    list
      .map((tok) => {
        if (tok.type === 'text' || tok.type === 'code') return tok.text;
        if (tok.type === 'math') return tok.latex;
        return flatten(tok.children);
      })
      .join('');
  return flatten(tokens);
}

function buildDocxInlineRunsXml(text: string, isMarkdown: boolean, baseColor?: string): string {
  const colorXml = baseColor ? `<w:color w:val="${baseColor}"/>` : '';
  if (!isMarkdown) {
    return `<w:r>${colorXml ? `<w:rPr>${colorXml}</w:rPr>` : ''}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
  }

  const tokens = tokenizeInlineMarkdown(text);
  const renderTokens = (
    list: InlineToken[],
    style: { bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; link?: boolean },
  ): string => {
    let out = '';
    for (const tok of list) {
      if (tok.type === 'text') {
        const rPrParts: string[] = [];
        if (style.bold) rPrParts.push('<w:b/>');
        if (style.italic) rPrParts.push('<w:i/>');
        if (style.strike) rPrParts.push('<w:strike/>');
        if (style.code) {
          rPrParts.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>');
        }
        if (style.link) {
          rPrParts.push('<w:color w:val="2563EB"/><w:u w:val="single"/>');
        } else if (baseColor) {
          rPrParts.push(colorXml);
        }
        const rPr = rPrParts.length > 0 ? `<w:rPr>${rPrParts.join('')}</w:rPr>` : '';
        out += `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(tok.text)}</w:t></w:r>`;
      } else if (tok.type === 'code') {
        out += `<w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:color w:val="0F172A"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:rPr><w:t xml:space="preserve">${escapeXml(tok.text)}</w:t></w:r>`;
      } else if (tok.type === 'math') {
        out += `<w:r><w:rPr><w:i/><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/><w:color w:val="1E293B"/></w:rPr><w:t xml:space="preserve">${escapeXml(tok.latex)}</w:t></w:r>`;
      } else if (tok.type === 'strong') {
        out += renderTokens(tok.children, { ...style, bold: true });
      } else if (tok.type === 'em') {
        out += renderTokens(tok.children, { ...style, italic: true });
      } else if (tok.type === 'del') {
        out += renderTokens(tok.children, { ...style, strike: true });
      } else if (tok.type === 'link') {
        out += renderTokens(tok.children, { ...style, link: true });
      }
    }
    return out;
  };
  return renderTokens(tokens, {});
}

function makeDocxParagraphXml(runsXml: string, pPrInner = ''): string {
  return `<w:p>${pPrInner ? `<w:pPr>${pPrInner}</w:pPr>` : ''}${runsXml}</w:p>`;
}

function getTableDimensions(para: ExportableParagraph): { rows: number; cols: number } {
  if (para.tableRows && para.tableRows.length > 0) {
    const cols = para.tableRows.reduce((m, r) => Math.max(m, r.length), 0);
    return { rows: para.tableRows.length, cols };
  }
  return { rows: para.tableRowCount || 0, cols: para.tableColCount || 0 };
}

function getTableCellText(
  para: ExportableParagraph,
  r: number,
  c: number,
  translations: Record<string, string>,
  useTranslation: boolean,
): string {
  const cellSent = para.sentences.find(
    (s) => (s.cellRow ?? s.tableRow) === r && (s.cellCol ?? s.tableCol) === c,
  );
  const orig = cellSent?.text ?? para.tableRows?.[r]?.[c] ?? '';
  if (!useTranslation) return orig;
  return (cellSent ? translations[cellSent.id]?.trim() : '') || orig;
}

/**
 * Lightweight Zero-Dependency Structured `.docx` Builder:
 * Converts any Markdown, PDF, TXT, or DOCX document into a clean, styled Word `.docx` file
 * offline using JSZip (supports headings H1–H4, tables with borders, lists, blockquotes,
 * code blocks, formulas, and translated / stacked-bilingual / side-by-side bilingual modes).
 */
export async function exportFreshDocx(params: {
  JSZip: JsZipStaticLike;
  doc: ExportableDocument;
  translations: Record<string, string>;
  mode: ExportMode;
}): Promise<Uint8Array> {
  const { JSZip, doc, translations, mode } = params;
  const bodyXml: string[] = [];

  const renderSingleBlockXml = (para: ExportableParagraph, useTranslation: boolean, accentColor?: string): string => {
    const isMd = Boolean(para.isMarkdown || doc.richMarkdown || doc.format === 'md');
    if (para.kind === 'hr') {
      return makeDocxParagraphXml(
        '',
        '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CBD5E1"/></w:pBdr><w:spacing w:before="120" w:after="120"/>',
      );
    }
    if (para.kind === 'code') {
      const codeLines = para.text.split('\n');
      return codeLines
        .map((ln) =>
          makeDocxParagraphXml(
            `<w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="19"/><w:color w:val="1E293B"/></w:rPr><w:t xml:space="preserve">${escapeXml(ln || ' ')}</w:t></w:r>`,
            '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/><w:ind w:left="240" w:right="240"/><w:spacing w:before="20" w:after="20"/>',
          ),
        )
        .join('');
    }
    if (para.kind === 'math') {
      const formula = useTranslation
        ? getParagraphTranslatedText(para, translations, true)
        : para.mathLatex || para.text;
      return makeDocxParagraphXml(
        `<w:r><w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/><w:i/><w:color w:val="${accentColor || '0F172A'}"/></w:rPr><w:t xml:space="preserve">${escapeXml(formula)}</w:t></w:r>`,
        '<w:jc w:val="center"/><w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/><w:pBdr><w:top w:val="single" w:sz="4" w:space="6" w:color="E2E8F0"/><w:bottom w:val="single" w:sz="4" w:space="6" w:color="E2E8F0"/></w:pBdr><w:spacing w:before="120" w:after="120"/>',
      );
    }
    const { rows, cols } = getTableDimensions(para);
    if (para.kind === 'table' && rows > 0 && cols > 0) {
      const cellWidth = Math.floor(9000 / Math.max(1, cols));
      let tbl = '<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/></w:tblBorders></w:tblPr>';
      for (let r = 0; r < rows; r++) {
        const isHeader = Boolean(para.tableHasHeader) && r === 0;
        tbl += '<w:tr>';
        for (let c = 0; c < cols; c++) {
          const cellText = getTableCellText(para, r, c, translations, useTranslation);
          const shd = isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>' : '';
          const runs = isHeader
            ? `<w:r><w:rPr><w:b/>${accentColor ? `<w:color w:val="${accentColor}"/>` : ''}</w:rPr><w:t xml:space="preserve">${escapeXml(stripInlineMarkdownToPlain(cellText))}</w:t></w:r>`
            : buildDocxInlineRunsXml(cellText, isMd, accentColor);
          tbl += `<w:tc><w:tcPr><w:tcW w:w="${cellWidth}" w:type="dxa"/>${shd}</w:tcPr>${makeDocxParagraphXml(runs, '<w:spacing w:before="60" w:after="60"/>')}</w:tc>`;
        }
        tbl += '</w:tr>';
      }
      tbl += '</w:tbl>';
      return tbl;
    }

    const content = useTranslation ? getParagraphTranslatedText(para, translations, true) : para.text;
    if (para.kind === 'heading') {
      const lvl = Math.min(4, Math.max(1, para.headingLevel || 2));
      return makeDocxParagraphXml(
        buildDocxInlineRunsXml(content, isMd, accentColor),
        `<w:pStyle w:val="Heading${lvl}"/><w:spacing w:before="220" w:after="100"/>`,
      );
    }
    if (para.kind === 'blockquote') {
      return makeDocxParagraphXml(
        buildDocxInlineRunsXml(content, isMd, accentColor || '334155'),
        '<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="3B82F6"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/><w:ind w:left="360"/><w:spacing w:before="80" w:after="80"/>',
      );
    }
    if (para.kind === 'list-item') {
      const depth = para.listDepth || 0;
      const marker = `${para.listMarker || '•'} `;
      const indent = 320 + depth * 300;
      return makeDocxParagraphXml(
        `<w:r><w:rPr><w:b/><w:color w:val="2563EB"/></w:rPr><w:t xml:space="preserve">${escapeXml(marker)}</w:t></w:r>${buildDocxInlineRunsXml(content, isMd, accentColor)}`,
        `<w:ind w:left="${indent}" w:hanging="220"/><w:spacing w:before="40" w:after="60"/>`,
      );
    }
    return makeDocxParagraphXml(
      buildDocxInlineRunsXml(content, isMd, accentColor),
      '<w:spacing w:before="60" w:after="120" w:line="320" w:lineRule="auto"/>',
    );
  };

  if (mode === 'bilingual-side') {
    // 2-column side-by-side bilingual Word table (Source left, Translation right)
    let tbl = '<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/></w:tblBorders></w:tblPr>';
    tbl += '<w:tr><w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>原文 · Source</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="EFF6FF"/></w:tcPr><w:p><w:r><w:rPr><w:b/><w:color w:val="1E3A8A"/></w:rPr><w:t>译文 · Translation</w:t></w:r></w:p></w:tc></w:tr>';
    for (const para of doc.paragraphs) {
      if (para.kind === 'hr') continue;
      const leftCell = renderSingleBlockXml(para, false);
      const rightCell = para.skipTranslation ? renderSingleBlockXml(para, false) : renderSingleBlockXml(para, true, '1E3A8A');
      tbl += `<w:tr><w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/></w:tcPr>${leftCell}</w:tc><w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/></w:tcPr>${rightCell}</w:tc></w:tr>`;
    }
    tbl += '</w:tbl>';
    bodyXml.push(tbl);
  } else {
    for (const para of doc.paragraphs) {
      if (para.kind === 'hr' || para.kind === 'code' || para.skipTranslation) {
        bodyXml.push(renderSingleBlockXml(para, false));
        continue;
      }
      if (mode === 'translated') {
        bodyXml.push(renderSingleBlockXml(para, true));
      } else {
        // Bilingual stacked
        bodyXml.push(renderSingleBlockXml(para, false));
        if (hasParagraphTranslation(para, translations)) {
          bodyXml.push(renderSingleBlockXml(para, true, '1E3A8A'));
        }
      }
    }
  }

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W_NS}">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei"/>
        <w:sz w:val="22"/>
        <w:color w:val="1E293B"/>
      </w:rPr>
    </w:rPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="36"/><w:color w:val="0F172A"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="30"/><w:color w:val="0F172A"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="26"/><w:color w:val="1E293B"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="24"/><w:color w:val="334155"/></w:rPr></w:style>
</w:styles>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W_NS}">
  <w:body>
    ${bodyXml.join('\n    ')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('word/_rels/document.xml.rels', docRelsXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/document.xml', documentXml);

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/**
 * Lossless Markdown Exporter:
 * Preserves headings (H1–H6), tables (with alignment markers), lists (depth & bullets/numbers),
 * blockquotes, fenced code blocks, horizontal rules, and display/inline LaTeX formulas.
 */
export function exportMarkdownText(params: {
  doc: ExportableDocument;
  translations: Record<string, string>;
  mode: ExportMode;
  appVersion?: string;
}): string {
  const { doc, translations, mode } = params;
  const lines: string[] = [];

  if (mode !== 'translated') {
    lines.push(`# ${doc.fileName}`);
    lines.push('');
    lines.push(`> Exported offline by Lumina Translate${params.appVersion ? ` v${params.appVersion}` : ''} · ${new Date().toISOString().slice(0, 10)}`);
    lines.push('');
  }

  const formatMdTable = (para: ExportableParagraph, useTrans: boolean): string[] => {
    const { rows, cols } = getTableDimensions(para);
    const aligns = para.tableAligns || [];
    const out: string[] = [];
    for (let r = 0; r < rows; r++) {
      const cells: string[] = [];
      for (let c = 0; c < cols; c++) {
        const val = getTableCellText(para, r, c, translations, useTrans);
        cells.push(val.replace(/\|/g, '\\|'));
      }
      out.push(`| ${cells.join(' | ')} |`);
      if (r === 0 && para.tableHasHeader) {
        const sep = Array.from({ length: cols }, (_, c) => {
          const a = aligns[c] || 'left';
          if (a === 'center') return ':---:';
          if (a === 'right') return '---:';
          return ':---';
        });
        out.push(`| ${sep.join(' | ')} |`);
      }
    }
    return out;
  };

  for (const para of doc.paragraphs) {
    if (para.kind === 'hr') {
      lines.push('---', '');
      continue;
    }
    if (para.kind === 'code') {
      lines.push(`\`\`\`${para.codeLang || ''}`, para.text, '```', '');
      continue;
    }
    if (para.kind === 'math') {
      const origLatex = para.mathLatex || para.text;
      const transLatex = getParagraphTranslatedText(para, translations, true);
      if (mode === 'translated') {
        lines.push(`$$${transLatex}$$`, '');
      } else {
        lines.push(`$$${origLatex}$$`, '');
        if (!para.skipTranslation && hasParagraphTranslation(para, translations) && transLatex !== origLatex) {
          lines.push(`$$${transLatex}$$`, '');
        }
      }
      continue;
    }
    const mdTblDim = getTableDimensions(para);
    if (para.kind === 'table' && mdTblDim.rows > 0 && mdTblDim.cols > 0) {
      if (mode === 'translated') {
        lines.push(...formatMdTable(para, true), '');
      } else {
        lines.push(...formatMdTable(para, false), '');
        if (hasParagraphTranslation(para, translations)) {
          lines.push(...formatMdTable(para, true), '');
        }
      }
      continue;
    }

    const translated = getParagraphTranslatedText(para, translations, true);
    const hasTrans = hasParagraphTranslation(para, translations);

    if (para.kind === 'heading') {
      const prefix = '#'.repeat(Math.min(6, Math.max(1, para.headingLevel || 2)));
      if (mode === 'translated') {
        lines.push(`${prefix} ${translated}`, '');
      } else {
        lines.push(`${prefix} ${para.text}`);
        if (hasTrans) lines.push('', `> ${translated}`);
        lines.push('');
      }
      continue;
    }

    if (para.kind === 'list-item') {
      const indent = '  '.repeat(para.listDepth || 0);
      const rawMarker = para.listMarker || '•';
      const mdMarker =
        rawMarker === '•'
          ? '*'
          : rawMarker === '☐'
            ? '- [ ]'
            : rawMarker === '☑'
              ? '- [x]'
              : rawMarker;
      if (mode === 'translated') {
        lines.push(`${indent}${mdMarker} ${translated}`);
      } else {
        lines.push(`${indent}${mdMarker} ${para.text}`);
        if (hasTrans) lines.push(`${indent}  > ${translated}`);
      }
      lines.push('');
      continue;
    }

    if (para.kind === 'blockquote') {
      if (mode === 'translated') {
        lines.push(`> ${translated}`, '');
      } else {
        lines.push(`> ${para.text}`);
        if (hasTrans) lines.push(`>`, `> ${translated}`);
        lines.push('');
      }
      continue;
    }

    if (mode === 'translated') {
      lines.push(translated, '');
    } else {
      lines.push(para.text);
      if (hasTrans) lines.push('', `> ${translated}`);
      lines.push('');
    }
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/**
 * Clean Plain Text (.txt) Exporter
 */
export function exportPlainText(params: {
  doc: ExportableDocument;
  translations: Record<string, string>;
  mode: ExportMode;
}): string {
  const { doc, translations, mode } = params;
  const blocks: string[] = [];

  for (const para of doc.paragraphs) {
    if (para.kind === 'hr') {
      blocks.push('----------------------------------------');
      continue;
    }
    if (para.kind === 'code') {
      blocks.push(para.text);
      continue;
    }
    const txtDim = getTableDimensions(para);
    if (para.kind === 'table' && txtDim.rows > 0 && txtDim.cols > 0) {
      const renderTbl = (useTrans: boolean) => {
        const rows: string[] = [];
        for (let r = 0; r < txtDim.rows; r++) {
          const cols: string[] = [];
          for (let c = 0; c < txtDim.cols; c++) {
            const raw = getTableCellText(para, r, c, translations, useTrans);
            cols.push(stripInlineMarkdownToPlain(raw));
          }
          rows.push(cols.join('\t'));
        }
        return rows.join('\n');
      };
      if (mode === 'translated') {
        blocks.push(renderTbl(true));
      } else {
        blocks.push(renderTbl(false));
        if (hasParagraphTranslation(para, translations)) blocks.push(renderTbl(true));
      }
      continue;
    }

    const isMd = Boolean(para.isMarkdown || doc.richMarkdown || doc.format === 'md');
    const orig = isMd ? stripInlineMarkdownToPlain(para.text) : para.text;
    const trRaw = getParagraphTranslatedText(para, translations, true);
    const tr = isMd ? stripInlineMarkdownToPlain(trRaw) : trRaw;
    const prefix = para.kind === 'list-item' ? `${'  '.repeat(para.listDepth || 0)}${para.listMarker || '•'} ` : '';

    if (mode === 'translated' || para.skipTranslation) {
      blocks.push(`${prefix}${para.skipTranslation ? orig : tr}`);
    } else {
      blocks.push(`${prefix}${orig}`);
      if (hasParagraphTranslation(para, translations)) {
        blocks.push(`${prefix}${tr}`);
      }
    }
  }

  return blocks.join('\n\n').trim() + '\n';
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderInlineMarkdownToSafeHtml(text: string, isMarkdown: boolean, katex?: KatexLike): string {
  if (!isMarkdown) return escapeHtml(text);
  const tokens = tokenizeInlineMarkdown(text);
  const renderList = (list: InlineToken[]): string =>
    list
      .map((tok) => {
        if (tok.type === 'text') return escapeHtml(tok.text);
        if (tok.type === 'code') return `<code>${escapeHtml(tok.text)}</code>`;
        if (tok.type === 'math') {
          if (katex) {
            try {
              return `<span class="katex-inline">${katex.renderToString(normalizeLatexForKatex(tok.latex), {
                displayMode: false,
                throwOnError: false,
                strict: 'ignore',
                trust: false,
              })}</span>`;
            } catch {
              // fall through
            }
          }
          return `<code class="math-fallback">${escapeHtml(tok.latex)}</code>`;
        }
        if (tok.type === 'strong') return `<strong>${renderList(tok.children)}</strong>`;
        if (tok.type === 'em') return `<em>${renderList(tok.children)}</em>`;
        if (tok.type === 'del') return `<del>${renderList(tok.children)}</del>`;
        if (tok.type === 'link') {
          return `<a href="${escapeHtml(tok.href)}" target="_blank" rel="noopener noreferrer">${renderList(tok.children)}</a>`;
        }
        return '';
      })
      .join('');
  return renderList(tokens);
}

/**
 * Standalone Single-File Offline HTML & Print-to-PDF Document Builder
 * Zero external requests; renders Markdown, tables, code blocks, and KaTeX formulas cleanly.
 */
export function exportStandaloneHtml(params: {
  doc: ExportableDocument;
  translations: Record<string, string>;
  mode: ExportMode;
  katex?: KatexLike;
  katexCssText?: string;
  autoPrintToolbar?: boolean;
}): string {
  const { doc, translations, mode, katex, katexCssText, autoPrintToolbar } = params;

  const renderBlockHtml = (para: ExportableParagraph, useTrans: boolean, extraClass = ''): string => {
    const isMd = Boolean(para.isMarkdown || doc.richMarkdown || doc.format === 'md');
    if (para.kind === 'hr') return '<hr class="doc-hr" />';
    if (para.kind === 'code') {
      return `<pre class="doc-code"><code>${escapeHtml(para.text)}</code></pre>`;
    }
    if (para.kind === 'math') {
      const latex = useTrans ? getParagraphTranslatedText(para, translations, true) : para.mathLatex || para.text;
      let inner = `<code>${escapeHtml(latex)}</code>`;
      if (katex) {
        try {
          inner = katex.renderToString(normalizeLatexForKatex(latex), {
            displayMode: true,
            throwOnError: false,
            strict: 'ignore',
            trust: false,
          });
        } catch {
          // fallback
        }
      }
      return `<div class="doc-math ${extraClass}">${inner}</div>`;
    }
    const { rows, cols } = getTableDimensions(para);
    if (para.kind === 'table' && rows > 0 && cols > 0) {
      const aligns = para.tableAligns || [];
      let html = `<div class="doc-table-wrap ${extraClass}"><table class="doc-table">`;
      for (let r = 0; r < rows; r++) {
        const isHead = Boolean(para.tableHasHeader) && r === 0;
        if (r === 0 && isHead) html += '<thead>';
        if ((r === 1 && para.tableHasHeader) || (r === 0 && !para.tableHasHeader)) html += '<tbody>';
        html += '<tr>';
        for (let c = 0; c < cols; c++) {
          const text = getTableCellText(para, r, c, translations, useTrans);
          const tag = isHead ? 'th' : 'td';
          const align = aligns[c] || 'left';
          html += `<${tag} style="text-align:${align}">${renderInlineMarkdownToSafeHtml(text, isMd, katex)}</${tag}>`;
        }
        html += '</tr>';
        if (r === 0 && isHead) html += '</thead>';
      }
      html += '</tbody></table></div>';
      return html;
    }

    const content = useTrans ? getParagraphTranslatedText(para, translations, true) : para.text;
    const inlineHtml = renderInlineMarkdownToSafeHtml(content, isMd, katex);

    if (para.kind === 'heading') {
      const lvl = Math.min(4, Math.max(1, para.headingLevel || 2));
      return `<h${lvl} class="doc-h${lvl} ${extraClass}">${inlineHtml}</h${lvl}>`;
    }
    if (para.kind === 'blockquote') {
      return `<blockquote class="doc-quote ${extraClass}">${inlineHtml}</blockquote>`;
    }
    if (para.kind === 'list-item') {
      const padLeft = (para.listDepth || 0) * 20;
      return `<div class="doc-li ${extraClass}" style="padding-left:${padLeft}px"><span class="doc-li-marker">${escapeHtml(para.listMarker || '•')}</span><div class="doc-li-body">${inlineHtml}</div></div>`;
    }
    return `<p class="doc-p ${extraClass}">${inlineHtml}</p>`;
  };

  let bodyInner = '';
  if (mode === 'bilingual-side') {
    const rowsHtml = doc.paragraphs
      .map((para) => {
        if (para.kind === 'hr') return '<div class="side-full"><hr class="doc-hr" /></div>';
        if (para.kind === 'code' || para.skipTranslation) {
          return `<div class="side-full">${renderBlockHtml(para, false)}</div>`;
        }
        return `<div class="side-row"><div class="side-col src">${renderBlockHtml(para, false)}</div><div class="side-col tgt">${renderBlockHtml(para, true, 'is-trans')}</div></div>`;
      })
      .join('\n');
    bodyInner = `<div class="side-grid"><div class="side-row head"><div class="side-col">原文 · Source</div><div class="side-col">译文 · Translation</div></div>${rowsHtml}</div>`;
  } else {
    bodyInner = doc.paragraphs
      .map((para) => {
        if (para.kind === 'hr' || para.kind === 'code' || para.skipTranslation) {
          return renderBlockHtml(para, false);
        }
        if (mode === 'translated') {
          return renderBlockHtml(para, true);
        }
        const origHtml = renderBlockHtml(para, false, 'is-orig');
        const transHtml = hasParagraphTranslation(para, translations)
          ? renderBlockHtml(para, true, 'is-trans-stacked')
          : '';
        return `<section class="stacked-pair">${origHtml}${transHtml}</section>`;
      })
      .join('\n');
  }

  const toolbarHtml = autoPrintToolbar
    ? `<div class="print-toolbar"><span>Lumina 离线排版导出 · ${escapeHtml(doc.fileName)}</span><button type="button" onclick="window.print()">打印 / 另存为 PDF</button></div>`
    : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(doc.fileName)} — Lumina 离线导出</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    background: #f8fafc;
    color: #0f172a;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
    line-height: 1.75;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .print-toolbar {
    position: sticky;
    top: 0;
    z-index: 50;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 24px;
    background: rgba(15, 23, 42, 0.92);
    color: #fff;
    font-size: 13px;
  }
  .print-toolbar button {
    border: none;
    border-radius: 8px;
    padding: 7px 14px;
    background: #2563eb;
    color: #fff;
    font-weight: 600;
    cursor: pointer;
  }
  .page-wrap {
    max-width: ${mode === 'bilingual-side' ? '1120px' : '820px'};
    margin: 28px auto;
    padding: 36px 42px;
    background: #fff;
    border-radius: 14px;
    box-shadow: 0 4px 24px rgba(15, 23, 42, 0.06);
  }
  .doc-h1 { font-size: 24px; font-weight: 700; margin: 20px 0 12px; line-height: 1.35; break-after: avoid; }
  .doc-h2 { font-size: 19px; font-weight: 650; margin: 18px 0 10px; line-height: 1.4; break-after: avoid; }
  .doc-h3 { font-size: 16px; font-weight: 650; margin: 15px 0 8px; line-height: 1.45; break-after: avoid; }
  .doc-h4 { font-size: 14.5px; font-weight: 600; margin: 12px 0 6px; break-after: avoid; }
  .doc-p { margin: 8px 0 12px; font-size: 14.5px; }
  .doc-hr { border: none; border-top: 1px solid #e2e8f0; margin: 18px 0; }
  .doc-quote { margin: 10px 0; padding: 8px 14px; border-left: 3px solid #3b82f6; background: #f8fafc; border-radius: 0 8px 8px 0; color: #334155; }
  .doc-code { margin: 12px 0; padding: 14px 16px; border-radius: 10px; background: #f1f5f9; border: 1px solid #e2e8f0; overflow-x: auto; font-size: 12.5px; line-height: 1.6; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; break-inside: avoid; }
  code { padding: 1px 5px; border-radius: 5px; background: #f1f5f9; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.88em; color: #1d4ed8; }
  .doc-code code { padding: 0; background: transparent; color: #0f172a; }
  .doc-math { margin: 12px 0; padding: 14px 16px; border-radius: 10px; background: #f8fafc; border: 1px solid #e2e8f0; overflow-x: auto; text-align: center; break-inside: avoid; }
  .doc-li { display: flex; align-items: flex-start; gap: 8px; margin: 6px 0; font-size: 14.5px; }
  .doc-li-marker { color: #2563eb; font-weight: 600; flex-shrink: 0; }
  .doc-li-body { flex: 1; min-width: 0; }
  .doc-table-wrap { margin: 14px 0; overflow-x: auto; break-inside: avoid; }
  .doc-table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  .doc-table th, .doc-table td { border: 1px solid #cbd5e1; padding: 8px 11px; vertical-align: top; }
  .doc-table th { background: #f1f5f9; font-weight: 600; }
  .stacked-pair { margin-bottom: 14px; break-inside: avoid; }
  .is-trans-stacked { color: #1e3a8a; border-left: 2.5px solid #93c5fd; padding-left: 12px; margin-top: 4px; }
  .side-grid { border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; }
  .side-row { display: grid; grid-template-columns: 1fr 1fr; border-bottom: 1px solid #e2e8f0; break-inside: avoid; }
  .side-row:last-child { border-bottom: none; }
  .side-row.head { background: #f1f5f9; font-size: 12px; font-weight: 650; color: #475569; }
  .side-col { padding: 12px 16px; min-width: 0; }
  .side-col:first-child { border-right: 1px solid #e2e8f0; }
  .side-col.tgt { color: #1e3a8a; background: #fafcff; }
  .side-full { padding: 10px 16px; border-bottom: 1px solid #e2e8f0; }
  .katex .mord.text, .katex .text { font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; }
  @media print {
    body { background: #fff; }
    .print-toolbar { display: none !important; }
    .page-wrap { max-width: none; margin: 0; padding: 0; box-shadow: none; border-radius: 0; }
  }
  ${katexCssText || ''}
</style>
</head>
<body>
  ${toolbarHtml}
  <main class="page-wrap">
    ${bodyInner}
  </main>
</body>
</html>`;
}

/**
 * Helper to generate a clean output filename based on source file, export format, and mode.
 */
export function buildExportFileName(
  sourceFileName: string,
  format: ExportFormat,
  mode: ExportMode,
  sourceFormat: 'pdf' | 'docx' | 'txt' | 'md',
): string {
  const base = sourceFileName.replace(/\.[^.]+$/, '') || 'lumina-document';
  const resolvedExt =
    format === 'original'
      ? sourceFormat
      : format === 'pdf-print'
        ? 'html'
        : format;
  const modeTag =
    mode === 'translated'
      ? 'translated'
      : mode === 'bilingual-side'
        ? 'bilingual-side'
        : 'bilingual';
  return `${base}-${modeTag}.${resolvedExt}`;
}
