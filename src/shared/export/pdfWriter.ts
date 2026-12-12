/**
 * Lumina Translate — 100% Offline Local Layout-Preserving PDF Writer & Coordinate Overlay Engine
 * - Pure TypeScript PDF 1.4 binary assembler (zero external dependencies, zero bundled CJK fonts)
 * - Renders original PDF pages via pdf.js at high DPI to keep 100% of illustrations, figures,
 *   charts, tables, borders, and exact 2-column geometry
 * - Samples surrounding pixel colors around each translated block's exact lineRects to surgically
 *   erase only original text without touching adjacent figures/diagrams
 * - Auto-fits translated CJK/Latin text into exact 2-column coordinates using native OS fonts
 */

import type { PdfColumnBox, PdfLineRect } from '../pdf/columnLayout';

export interface PdfJpegPageInput {
  widthPt: number;
  heightPt: number;
  pixelWidth: number;
  pixelHeight: number;
  jpegBytes: Uint8Array;
}

export interface PdfOverlayParagraph {
  id: string;
  kind: string;
  pageNumber?: number;
  text: string;
  translatedText: string;
  pdfBoxes?: PdfColumnBox[];
}

export type PdfExportLayoutMode = 'translated' | 'bilingual-stacked' | 'bilingual-side';

export interface PdfJsRenderDocLike {
  numPages: number;
  getPage(pageNumber: number): Promise<{
    getViewport(params: { scale: number }): { width: number; height: number };
    render(params: {
      canvasContext: CanvasRenderingContext2D;
      viewport: { width: number; height: number };
    }): { promise: Promise<void> };
  }>;
}

const ASCII_ENCODER = new TextEncoder();

function asciiBytes(str: string): Uint8Array {
  return ASCII_ENCODER.encode(str);
}

/**
 * Pure TypeScript standards-compliant PDF 1.4 binary generator from JPEG-encoded page frames.
 * Preserves exact original page dimensions in PDF points (MediaBox [0 0 widthPt heightPt]).
 */
export function buildPdfFromJpegPages(pages: PdfJpegPageInput[]): Uint8Array {
  if (pages.length === 0) {
    throw new Error('Cannot build PDF with zero pages.');
  }

  const chunks: Uint8Array[] = [];
  let offset = 0;

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    offset += bytes.length;
  };
  const pushAscii = (str: string) => pushBytes(asciiBytes(str));

  // Header + binary comment marker per PDF 1.4 spec
  pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // Object numbering:
  // 1: Catalog
  // 2: Pages tree
  // For each page i (0..N-1):
  //   imgObj     = 3 + i * 3
  //   contentObj = 4 + i * 3
  //   pageObj    = 5 + i * 3
  const totalObjects = 2 + pages.length * 3;
  const xrefOffsets: number[] = new Array(totalObjects + 1).fill(0);

  const beginObj = (objNum: number) => {
    xrefOffsets[objNum] = offset;
    pushAscii(`${objNum} 0 obj\n`);
  };

  // Obj 1: Catalog
  beginObj(1);
  pushAscii('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Obj 2: Pages
  const kidRefs = pages.map((_, idx) => `${5 + idx * 3} 0 R`).join(' ');
  beginObj(2);
  pushAscii(`<< /Type /Pages /Kids [${kidRefs}] /Count ${pages.length} >>\nendobj\n`);

  // Page objects
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const wPt = Number(Math.max(72, p.widthPt).toFixed(2));
    const hPt = Number(Math.max(72, p.heightPt).toFixed(2));
    const imgObj = 3 + i * 3;
    const contentObj = 4 + i * 3;
    const pageObj = 5 + i * 3;

    // Image XObject (DCTDecode = JPEG)
    beginObj(imgObj);
    pushAscii(
      `<< /Type /XObject /Subtype /Image /Width ${Math.round(p.pixelWidth)} /Height ${Math.round(p.pixelHeight)} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.length} >>\nstream\n`,
    );
    pushBytes(p.jpegBytes);
    pushAscii('\nendstream\nendobj\n');

    // Page Content Stream: draw image filling exact MediaBox
    const streamCmd = `q\n${wPt} 0 0 ${hPt} 0 0 cm\n/Im0 Do\nQ\n`;
    const streamBytes = asciiBytes(streamCmd);
    beginObj(contentObj);
    pushAscii(`<< /Length ${streamBytes.length} >>\nstream\n`);
    pushBytes(streamBytes);
    pushAscii('endstream\nendobj\n');

    // Page dictionary
    beginObj(pageObj);
    pushAscii(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] /Resources << /XObject << /Im0 ${imgObj} 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`,
    );
  }

  // Cross-reference table
  const xrefStart = offset;
  pushAscii(`xref\n0 ${totalObjects + 1}\n`);
  pushAscii('0000000000 65535 f \n');
  for (let objNum = 1; objNum <= totalObjects; objNum++) {
    const padded = String(xrefOffsets[objNum]).padStart(10, '0');
    pushAscii(`${padded} 00000 n \n`);
  }

  pushAscii(`trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

  const out = new Uint8Array(offset);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/**
 * Splits a paragraph's translated text proportionally across multi-column boxes
 * (used when a single PDF paragraph wraps from the bottom of column 1 to the top of column 2).
 */
export function splitTextAcrossColumnBoxes(text: string, boxes: PdfColumnBox[]): string[] {
  const clean = text.trim();
  if (boxes.length <= 1) return [clean];
  const totalWeight = boxes.reduce((sum, b) => sum + Math.max(1, b.charWeight || b.w * b.h), 0);
  const parts: string[] = [];
  let cursor = 0;

  for (let i = 0; i < boxes.length; i++) {
    if (i === boxes.length - 1) {
      parts.push(clean.slice(cursor).trim());
      break;
    }
    const ratio = Math.max(1, boxes[i].charWeight || boxes[i].w * boxes[i].h) / totalWeight;
    let targetEnd = Math.min(clean.length, cursor + Math.round(clean.length * ratio));
    // Prefer breaking at nearby whitespace or CJK punctuation so words don't get split mid-token
    if (targetEnd > cursor && targetEnd < clean.length) {
      const windowStart = Math.max(cursor + 1, targetEnd - 12);
      const windowEnd = Math.min(clean.length, targetEnd + 12);
      let bestBreak = targetEnd;
      let bestDist = Infinity;
      for (let k = windowStart; k < windowEnd; k++) {
        const ch = clean[k];
        if (/[\s，。；、,.;!?！？]/.test(ch)) {
          const dist = Math.abs(k - targetEnd);
          if (dist < bestDist) {
            bestDist = dist;
            bestBreak = k + 1;
          }
        }
      }
      targetEnd = bestBreak;
    }
    parts.push(clean.slice(cursor, targetEnd).trim());
    cursor = targetEnd;
  }
  return parts;
}

/**
 * Wraps mixed CJK + Latin text to fit a target pixel width on a Canvas2D context.
 */
function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;

    // Tokenize into CJK single chars + Latin words + spaces so wrapping looks natural for both languages
    const tokens = trimmed.match(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]|[A-Za-z0-9_./:-]+|\s+|[^\s]/g) || [trimmed];
    let current = '';

    for (const token of tokens) {
      if (!current && /^\s+$/.test(token)) continue;
      const candidate = current + token;
      if (ctx.measureText(candidate).width <= maxWidth || !current) {
        current = candidate;
      } else {
        lines.push(current.trimEnd());
        current = /^\s+$/.test(token) ? '' : token;
      }
    }
    if (current.trim()) {
      lines.push(current.trimEnd());
    }
  }
  return lines;
}

/**
 * Samples the median background RGB color right along the outer border of a rectangle
 * so masked text areas blend cleanly into white paper, cream paper, or shaded callout boxes.
 */
function sampleLocalBackgroundColor(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  canvasW: number,
  canvasH: number,
): { bg: string; isDarkBg: boolean } {
  const sx = Math.max(0, Math.floor(x) - 2);
  const sy = Math.max(0, Math.floor(y) - 2);
  const sw = Math.min(canvasW - sx, Math.max(4, Math.ceil(w) + 4));
  const sh = Math.min(canvasH - sy, Math.max(4, Math.ceil(h) + 4));
  if (sw <= 0 || sh <= 0) return { bg: '#ffffff', isDarkBg: false };

  try {
    const img = ctx.getImageData(sx, sy, sw, sh).data;
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];

    const samplePixel = (px: number, py: number) => {
      const idx = (py * sw + px) * 4;
      rs.push(img[idx]);
      gs.push(img[idx + 1]);
      bs.push(img[idx + 2]);
    };

    const stepX = Math.max(1, Math.floor(sw / 12));
    const stepY = Math.max(1, Math.floor(sh / 8));
    for (let px = 0; px < sw; px += stepX) {
      samplePixel(px, 0);
      samplePixel(px, sh - 1);
    }
    for (let py = 0; py < sh; py += stepY) {
      samplePixel(0, py);
      samplePixel(sw - 1, py);
    }

    if (rs.length === 0) return { bg: '#ffffff', isDarkBg: false };
    rs.sort((a, b) => a - b);
    gs.sort((a, b) => a - b);
    bs.sort((a, b) => a - b);
    // Pick 75th percentile (leans toward light paper background rather than dark glyphs touching the border)
    const pIdx = Math.min(rs.length - 1, Math.floor(rs.length * 0.78));
    const r = rs[pIdx];
    const g = gs[pIdx];
    const b = bs[pIdx];
    const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
    return {
      bg: `rgb(${r}, ${g}, ${b})`,
      isDarkBg: luminance < 115,
    };
  } catch {
    return { bg: '#ffffff', isDarkBg: false };
  }
}

function pdfRectToCanvasRect(
  rect: { x: number; y: number; w: number; h: number },
  pageHeight: number,
  scale: number,
): { x: number; y: number; w: number; h: number } {
  return {
    x: rect.x * scale,
    y: (pageHeight - (rect.y + rect.h)) * scale,
    w: rect.w * scale,
    h: rect.h * scale,
  };
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

/**
 * Renders every page of the original PDF via pdf.js, preserves 100% of illustrations/figures
 * and exact 2-column coordinates, replaces ONLY original text boxes with auto-fitted translated text,
 * and outputs a direct downloadable PDF 1.4 binary Uint8Array.
 */
export async function renderLayoutPreservedPdfBinary(params: {
  pdfDoc: PdfJsRenderDocLike;
  paragraphs: PdfOverlayParagraph[];
  mode: PdfExportLayoutMode;
  scale?: number;
  jpegQuality?: number;
  onProgress?: (page: number, total: number) => void;
}): Promise<Uint8Array> {
  const { pdfDoc, paragraphs, mode, onProgress } = params;
  const scale = params.scale ?? 2.0;
  const jpegQuality = params.jpegQuality ?? 0.9;
  const totalPages = pdfDoc.numPages;

  // Index translated paragraphs by pageNumber
  const byPage = new Map<number, PdfOverlayParagraph[]>();
  for (const para of paragraphs) {
    if (!para.pageNumber || !para.translatedText.trim() || !para.pdfBoxes || para.pdfBoxes.length === 0) {
      continue;
    }
    const list = byPage.get(para.pageNumber) || [];
    list.push(para);
    byPage.set(para.pageNumber, list);
  }

  const outputPages: PdfJpegPageInput[] = [];
  const fontStack = '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Hiragino Sans GB", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    onProgress?.(pageNum, totalPages);
    const page = await pdfDoc.getPage(pageNum);
    const viewport1x = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale });

    const origCanvas = document.createElement('canvas');
    origCanvas.width = Math.round(viewport.width);
    origCanvas.height = Math.round(viewport.height);
    const origCtx = origCanvas.getContext('2d', { willReadFrequently: true });
    if (!origCtx) throw new Error('Canvas 2D context unavailable.');

    // White paper base before rendering PDF page
    origCtx.fillStyle = '#ffffff';
    origCtx.fillRect(0, 0, origCanvas.width, origCanvas.height);
    await page.render({ canvasContext: origCtx, viewport }).promise;

    // Clone original canvas for the translated layout-preserved layer
    const transCanvas = document.createElement('canvas');
    transCanvas.width = origCanvas.width;
    transCanvas.height = origCanvas.height;
    const transCtx = transCanvas.getContext('2d', { willReadFrequently: true });
    if (!transCtx) throw new Error('Canvas 2D context unavailable.');
    transCtx.drawImage(origCanvas, 0, 0);

    const pageParas = byPage.get(pageNum) || [];

    // Pass 1: Sample background colors & surgically erase original text lineRects
    // (two-pass guarantees adjacent boxes don't smear over newly drawn text)
    interface PreparedDrawTask {
      box: PdfColumnBox;
      text: string;
      isHeading: boolean;
      bg: string;
      isDarkBg: boolean;
    }
    const drawTasks: PreparedDrawTask[] = [];

    for (const para of pageParas) {
      const boxes = para.pdfBoxes || [];
      const textParts = splitTextAcrossColumnBoxes(para.translatedText, boxes);
      for (let bi = 0; bi < boxes.length; bi++) {
        const box = boxes[bi];
        const partText = textParts[bi] || '';
        if (!partText) continue;

        const cBox = pdfRectToCanvasRect(box, viewport1x.height, scale);
        const sampled = sampleLocalBackgroundColor(
          origCtx,
          cBox.x,
          cBox.y,
          cBox.w,
          cBox.h,
          origCanvas.width,
          origCanvas.height,
        );

        // Erase each exact line rectangle with minimal 1.2pt padding so nearby figures/diagrams stay untouched
        const pad = 1.2 * scale;
        transCtx.fillStyle = sampled.bg;
        const rectsToErase: PdfLineRect[] =
          box.lineRects && box.lineRects.length > 0 ? box.lineRects : [{ x: box.x, y: box.y, w: box.w, h: box.h }];
        for (const lr of rectsToErase) {
          const cLr = pdfRectToCanvasRect(lr, viewport1x.height, scale);
          transCtx.fillRect(
            Math.max(0, cLr.x - pad),
            Math.max(0, cLr.y - pad * 0.6),
            cLr.w + pad * 2,
            cLr.h + pad * 1.2,
          );
        }

        drawTasks.push({
          box,
          text: partText,
          isHeading: para.kind === 'heading',
          bg: sampled.bg,
          isDarkBg: sampled.isDarkBg,
        });
      }
    }

    // Pass 2: Auto-fit & draw translated text cleanly inside each original column box
    for (const task of drawTasks) {
      const { box, text, isHeading, isDarkBg } = task;
      const cBox = pdfRectToCanvasRect(box, viewport1x.height, scale);
      const boxW = Math.max(16 * scale, cBox.w);
      const boxH = Math.max(10 * scale, cBox.h);

      const baseFontPx = Math.max(7.5 * scale, Math.min(28 * scale, (box.fontSize || 10.5) * scale * 0.96));
      const minFontPx = Math.max(5.5 * scale, baseFontPx * 0.56);
      const weight = isHeading ? '600 ' : '';

      // Binary search largest readable font size whose wrapped height fits within the original column box
      // (allow tiny 8% vertical slack on single-line/heading blocks for CJK glyph height)
      const allowedH = boxH * (box.lineRects && box.lineRects.length <= 1 ? 1.18 : 1.04);
      let lo = minFontPx;
      let hi = baseFontPx;
      let bestFontPx = minFontPx;
      let bestLines: string[] = [text];

      for (let iter = 0; iter < 9; iter++) {
        const mid = (lo + hi) / 2;
        transCtx.font = `${weight}${mid.toFixed(2)}px ${fontStack}`;
        const lines = wrapCanvasLines(transCtx, text, boxW);
        const lineHeight = mid * 1.24;
        const neededH = lines.length * lineHeight;
        if (neededH <= allowedH) {
          bestFontPx = mid;
          bestLines = lines;
          lo = mid;
        } else {
          hi = mid;
        }
      }

      transCtx.save();
      // Clip strictly to column box + tiny slack so text can NEVER bleed into neighboring column or figure
      transCtx.beginPath();
      transCtx.rect(cBox.x - 1 * scale, cBox.y - 1 * scale, boxW + 2 * scale, allowedH + 2 * scale);
      transCtx.clip();

      transCtx.font = `${weight}${bestFontPx.toFixed(2)}px ${fontStack}`;
      transCtx.fillStyle = isDarkBg ? '#f8fafc' : '#111827';
      transCtx.textBaseline = 'top';

      const lineHeight = bestFontPx * 1.24;
      let drawY = cBox.y;
      for (const ln of bestLines) {
        if (drawY > cBox.y + allowedH) break;
        transCtx.fillText(ln, cBox.x, drawY);
        drawY += lineHeight;
      }
      transCtx.restore();
    }

    if (mode === 'translated') {
      const jpegBytes = dataUrlToUint8Array(transCanvas.toDataURL('image/jpeg', jpegQuality));
      outputPages.push({
        widthPt: viewport1x.width,
        heightPt: viewport1x.height,
        pixelWidth: transCanvas.width,
        pixelHeight: transCanvas.height,
        jpegBytes,
      });
    } else if (mode === 'bilingual-stacked') {
      // Alternating pages: Original page followed immediately by Layout-Preserved Translated page
      const origJpeg = dataUrlToUint8Array(origCanvas.toDataURL('image/jpeg', jpegQuality));
      const transJpeg = dataUrlToUint8Array(transCanvas.toDataURL('image/jpeg', jpegQuality));
      outputPages.push({
        widthPt: viewport1x.width,
        heightPt: viewport1x.height,
        pixelWidth: origCanvas.width,
        pixelHeight: origCanvas.height,
        jpegBytes: origJpeg,
      });
      outputPages.push({
        widthPt: viewport1x.width,
        heightPt: viewport1x.height,
        pixelWidth: transCanvas.width,
        pixelHeight: transCanvas.height,
        jpegBytes: transJpeg,
      });
    } else {
      // Side-by-side 2-up spread: Left = Original Page, Right = Translated Layout-Preserved Page
      const gapPx = Math.round(14 * scale);
      const spreadCanvas = document.createElement('canvas');
      spreadCanvas.width = origCanvas.width * 2 + gapPx;
      spreadCanvas.height = origCanvas.height;
      const spreadCtx = spreadCanvas.getContext('2d');
      if (!spreadCtx) throw new Error('Canvas 2D context unavailable.');
      spreadCtx.fillStyle = '#e2e8f0';
      spreadCtx.fillRect(0, 0, spreadCanvas.width, spreadCanvas.height);
      spreadCtx.drawImage(origCanvas, 0, 0);
      spreadCtx.drawImage(transCanvas, origCanvas.width + gapPx, 0);

      const spreadJpeg = dataUrlToUint8Array(spreadCanvas.toDataURL('image/jpeg', jpegQuality));
      outputPages.push({
        widthPt: viewport1x.width * 2 + 14,
        heightPt: viewport1x.height,
        pixelWidth: spreadCanvas.width,
        pixelHeight: spreadCanvas.height,
        jpegBytes: spreadJpeg,
      });
    }
  }

  return buildPdfFromJpegPages(outputPages);
}

function escapeHtmlAttr(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates an offline Print-to-PDF HTML document with exact original PDF page backdrops
 * (original illustrations/figures preserved, original text surgically masked) and REAL selectable,
 * Ctrl+F searchable vector DOM text placed at exact 2-column absolute coordinates!
 */
export async function renderSelectablePdfOverlayPrintHtml(params: {
  pdfDoc: PdfJsRenderDocLike;
  paragraphs: PdfOverlayParagraph[];
  fileName: string;
  mode: PdfExportLayoutMode;
  scale?: number;
  onProgress?: (page: number, total: number) => void;
}): Promise<string> {
  const { pdfDoc, paragraphs, fileName, mode, onProgress } = params;
  const scale = params.scale ?? 1.8;
  const totalPages = pdfDoc.numPages;

  const byPage = new Map<number, PdfOverlayParagraph[]>();
  for (const para of paragraphs) {
    if (!para.pageNumber || !para.translatedText.trim() || !para.pdfBoxes || para.pdfBoxes.length === 0) {
      continue;
    }
    const list = byPage.get(para.pageNumber) || [];
    list.push(para);
    byPage.set(para.pageNumber, list);
  }

  const pageHtmlBlocks: string[] = [];
  let firstWidthPt = 595;
  let firstHeightPt = 842;

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    onProgress?.(pageNum, totalPages);
    const page = await pdfDoc.getPage(pageNum);
    const vp1 = page.getViewport({ scale: 1 });
    if (pageNum === 1) {
      firstWidthPt = vp1.width;
      firstHeightPt = vp1.height;
    }
    const vp = page.getViewport({ scale });

    const origCanvas = document.createElement('canvas');
    origCanvas.width = Math.round(vp.width);
    origCanvas.height = Math.round(vp.height);
    const origCtx = origCanvas.getContext('2d', { willReadFrequently: true });
    if (!origCtx) throw new Error('Canvas 2D context unavailable.');

    origCtx.fillStyle = '#ffffff';
    origCtx.fillRect(0, 0, origCanvas.width, origCanvas.height);
    await page.render({ canvasContext: origCtx, viewport: vp }).promise;

    const origDataUrl = mode !== 'translated' ? origCanvas.toDataURL('image/jpeg', 0.88) : '';

    // Create masked backdrop (illustrations/diagrams intact, only translated text lineRects erased)
    const maskedCanvas = document.createElement('canvas');
    maskedCanvas.width = origCanvas.width;
    maskedCanvas.height = origCanvas.height;
    const maskedCtx = maskedCanvas.getContext('2d', { willReadFrequently: true });
    if (!maskedCtx) throw new Error('Canvas 2D context unavailable.');
    maskedCtx.drawImage(origCanvas, 0, 0);

    const pageParas = byPage.get(pageNum) || [];
    const overlayDivs: string[] = [];

    for (const para of pageParas) {
      const boxes = para.pdfBoxes || [];
      const textParts = splitTextAcrossColumnBoxes(para.translatedText, boxes);

      for (let bi = 0; bi < boxes.length; bi++) {
        const box = boxes[bi];
        const partText = textParts[bi] || '';
        if (!partText) continue;

        const cBox = pdfRectToCanvasRect(box, vp1.height, scale);
        const sampled = sampleLocalBackgroundColor(
          origCtx,
          cBox.x,
          cBox.y,
          cBox.w,
          cBox.h,
          origCanvas.width,
          origCanvas.height,
        );

        const pad = 1.2 * scale;
        maskedCtx.fillStyle = sampled.bg;
        const rectsToErase =
          box.lineRects && box.lineRects.length > 0 ? box.lineRects : [{ x: box.x, y: box.y, w: box.w, h: box.h }];
        for (const lr of rectsToErase) {
          const cLr = pdfRectToCanvasRect(lr, vp1.height, scale);
          maskedCtx.fillRect(
            Math.max(0, cLr.x - pad),
            Math.max(0, cLr.y - pad * 0.6),
            cLr.w + pad * 2,
            cLr.h + pad * 1.2,
          );
        }

        // Compute exact percentage positioning + initial font size in pt
        const leftPct = ((box.x / vp1.width) * 100).toFixed(4);
        const topPct = (((vp1.height - (box.y + box.h)) / vp1.height) * 100).toFixed(4);
        const widthPct = ((box.w / vp1.width) * 100).toFixed(4);
        const heightPct = (((box.h * (box.lineRects && box.lineRects.length <= 1 ? 1.18 : 1.04)) / vp1.height) * 100).toFixed(4);
        const basePt = Math.max(7.2, Math.min(26, (box.fontSize || 10.5) * 0.94));
        const fw = para.kind === 'heading' ? 600 : 400;
        const fg = sampled.isDarkBg ? '#f8fafc' : '#111827';

        overlayDivs.push(
          `<div class="pdf-tx" data-base-pt="${basePt.toFixed(2)}" style="left:${leftPct}%;top:${topPct}%;width:${widthPct}%;height:${heightPct}%;font-size:${basePt.toFixed(2)}pt;font-weight:${fw};color:${fg};">${escapeHtmlAttr(partText)}</div>`,
        );
      }
    }

    const maskedDataUrl = maskedCanvas.toDataURL('image/jpeg', 0.9);
    const transPageHtml = `<div class="pdf-page" style="width:${vp1.width.toFixed(2)}pt;height:${vp1.height.toFixed(2)}pt;"><img class="pdf-bg" src="${maskedDataUrl}" alt="" />${overlayDivs.join('')}</div>`;
    const origPageHtml = origDataUrl
      ? `<div class="pdf-page" style="width:${vp1.width.toFixed(2)}pt;height:${vp1.height.toFixed(2)}pt;"><img class="pdf-bg" src="${origDataUrl}" alt="" /></div>`
      : '';

    if (mode === 'translated') {
      pageHtmlBlocks.push(`<div class="sheet">${transPageHtml}</div>`);
    } else if (mode === 'bilingual-stacked') {
      pageHtmlBlocks.push(`<div class="sheet">${origPageHtml}</div>`);
      pageHtmlBlocks.push(`<div class="sheet">${transPageHtml}</div>`);
    } else {
      pageHtmlBlocks.push(`<div class="sheet spread">${origPageHtml}${transPageHtml}</div>`);
    }
  }

  const pageSizeCss =
    mode === 'bilingual-side'
      ? `${(firstWidthPt * 2 + 14).toFixed(1)}pt ${firstHeightPt.toFixed(1)}pt`
      : `${firstWidthPt.toFixed(1)}pt ${firstHeightPt.toFixed(1)}pt`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>${escapeHtmlAttr(fileName)} — Lumina 原版面双语导出</title>
<style>
  @page { size: ${pageSizeCss}; margin: 0; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #fff;
    font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet {
    display: flex;
    justify-content: center;
    margin: 0 auto;
    page-break-after: always;
    break-after: page;
  }
  .sheet:last-child { page-break-after: auto; break-after: auto; }
  .sheet.spread { gap: 14pt; }
  .pdf-page {
    position: relative;
    background: #fff;
    overflow: hidden;
  }
  .pdf-bg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: fill;
    pointer-events: none;
    user-select: none;
  }
  .pdf-tx {
    position: absolute;
    line-height: 1.24;
    overflow: hidden;
    word-break: break-word;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
</style>
</head>
<body>
  ${pageHtmlBlocks.join('\n')}
</body>
</html>`;
}

/**
 * CSP-safe helper: binary-searches each `.pdf-tx` overlay box's font-size in an offscreen
 * print iframe so selectable translated vector text never overflows its 2-column bounding box.
 */
export function autoFitSelectableOverlayDoc(targetDoc: Document): void {
  const boxes = targetDoc.querySelectorAll('.pdf-tx');
  for (let i = 0; i < boxes.length; i++) {
    const el = boxes[i] as HTMLElement;
    const base = parseFloat(el.getAttribute('data-base-pt') || '10');
    const minPt = Math.max(5.5, base * 0.56);
    if (el.scrollHeight <= el.clientHeight + 1) continue;
    let lo = minPt;
    let hi = base;
    let best = minPt;
    for (let k = 0; k < 8; k++) {
      const mid = (lo + hi) / 2;
      el.style.fontSize = `${mid.toFixed(2)}pt`;
      if (el.scrollHeight <= el.clientHeight + 1) {
        best = mid;
        lo = mid;
      } else {
        hi = mid;
      }
    }
    el.style.fontSize = `${best.toFixed(2)}pt`;
  }
}
