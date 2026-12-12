/**
 * Lumina Translate v2.1 — Smart Two-Column Academic PDF Layout & Reflow Analyzer
 * - Filters top/bottom 6% running headers, footers, and standalone page numbers
 * - Detects two-column academic paper gutters via horizontal projection histogram (>45% height)
 * - Separates full-width spanning titles/abstracts from left/right columns
 * - Orders reading flow strictly: Spanning Band -> Left Column (top-to-bottom) -> Right Column (top-to-bottom)
 */

export interface PdfRawTextItem {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfPageInput {
  pageNumber: number;
  width: number;
  height: number;
  items: PdfRawTextItem[];
}

export interface PdfLine {
  y: number;
  x: number;
  xEnd: number;
  height: number;
  text: string;
  column: 'span' | 'left' | 'right';
}

export interface PdfLineRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfColumnBox {
  x: number;
  y: number;
  w: number;
  h: number;
  pageWidth: number;
  pageHeight: number;
  fontSize: number;
  column: 'span' | 'left' | 'right';
  charWeight: number;
  lineRects: PdfLineRect[];
}

export interface PdfStructuredBlock {
  text: string;
  kind: 'heading' | 'paragraph';
  pageNumber: number;
  pdfBoxes?: PdfColumnBox[];
}

function normalizeHeaderFooterKey(text: string): string {
  return text
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function isStandalonePageNumber(text: string): boolean {
  const clean = text.trim();
  return (
    /^\d{1,4}$/.test(clean) ||
    /^[-–—]\s*\d{1,4}\s*[-–—]$/.test(clean) ||
    /^(page|p\.?)\s*\d{1,4}(\s*(of|\/)\s*\d{1,4})?$/i.test(clean) ||
    /^第\s*\d{1,4}\s*页$/.test(clean)
  );
}

/**
 * Group raw text items within a column/band into horizontal reading lines.
 */
function groupItemsIntoLines(
  items: PdfRawTextItem[],
  column: 'span' | 'left' | 'right',
): PdfLine[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(b.y - a.y) > Math.min(a.h, b.h) * 0.45) {
      return b.y - a.y;
    }
    return a.x - b.x;
  });

  const lines: PdfLine[] = [];
  for (const item of sorted) {
    const last = lines[lines.length - 1];
    const itemWidth = item.w > 0 ? item.w : item.str.length * item.h * 0.52;
    const itemEnd = item.x + itemWidth;

    if (last && Math.abs(last.y - item.y) <= Math.max(last.height, item.h) * 0.48) {
      const gap = item.x - last.xEnd;
      const needsSpace =
        !/[\u4e00-\u9fff]$/.test(last.text) &&
        !/^[\u4e00-\u9fff.,;:!?)\]]/.test(item.str) &&
        !last.text.endsWith(' ') &&
        !item.str.startsWith(' ') &&
        gap > -item.h * 0.1;
      last.text += (needsSpace ? ' ' : '') + item.str;
      last.height = Math.max(last.height, item.h);
      last.x = Math.min(last.x, item.x);
      last.xEnd = Math.max(last.xEnd, itemEnd);
    } else {
      lines.push({
        y: item.y,
        x: item.x,
        xEnd: itemEnd,
        height: item.h,
        text: item.str.trim(),
        column,
      });
    }
  }
  return lines;
}

function buildColumnBoxesFromLines(
  lines: PdfLine[],
  pageWidth: number,
  pageHeight: number,
): PdfColumnBox[] {
  if (lines.length === 0) return [];
  const groups: PdfLine[][] = [];
  for (const line of lines) {
    const lastGroup = groups[groups.length - 1];
    if (lastGroup && lastGroup[0].column === line.column) {
      lastGroup.push(line);
    } else {
      groups.push([line]);
    }
  }

  return groups.map((group) => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let heightSum = 0;
    let charWeight = 0;
    const lineRects: PdfLineRect[] = [];

    for (const ln of group) {
      const h = Math.max(6, ln.height || 11);
      // PDF baseline y sits near the bottom of glyphs; add slight descender allowance below and ascender above
      const descender = h * 0.24;
      const ascender = h * 1.02;
      const lx = Math.max(0, ln.x);
      const lxEnd = Math.min(pageWidth, Math.max(ln.xEnd, lx + h * 0.6));
      const ly = Math.max(0, ln.y - descender);
      const lyTop = Math.min(pageHeight, ln.y + ascender);
      const lh = Math.max(h * 1.15, lyTop - ly);
      const lw = Math.max(4, lxEnd - lx);

      if (lx < minX) minX = lx;
      if (lx + lw > maxX) maxX = lx + lw;
      if (ly < minY) minY = ly;
      if (ly + lh > maxY) maxY = ly + lh;
      heightSum += h;
      charWeight += Math.max(1, ln.text.trim().length);
      lineRects.push({
        x: Math.round(lx * 100) / 100,
        y: Math.round(ly * 100) / 100,
        w: Math.round(lw * 100) / 100,
        h: Math.round(lh * 100) / 100,
      });
    }

    return {
      x: Math.round(minX * 100) / 100,
      y: Math.round(minY * 100) / 100,
      w: Math.round(Math.max(8, maxX - minX) * 100) / 100,
      h: Math.round(Math.max(8, maxY - minY) * 100) / 100,
      pageWidth: Math.round(pageWidth * 100) / 100,
      pageHeight: Math.round(pageHeight * 100) / 100,
      fontSize: Math.round((heightSum / Math.max(1, group.length)) * 100) / 100,
      column: group[0].column,
      charWeight,
      lineRects,
    };
  });
}

/**
 * Detect whether a page has a two-column layout using a horizontal projection histogram.
 * Returns the X coordinate of the column gutter center if found, or null for single-column pages.
 */
export function detectTwoColumnGutter(
  items: PdfRawTextItem[],
  pageWidth: number,
  pageHeight: number,
): number | null {
  if (items.length < 12 || pageWidth <= 0 || pageHeight <= 0) return null;

  // Estimate content bounding box in the main body area (skip extreme 6% top/bottom margins)
  const marginY = pageHeight * 0.06;
  const bodyItems = items.filter((it) => it.y > marginY && it.y < pageHeight - marginY);
  if (bodyItems.length < 10) return null;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const it of bodyItems) {
    const w = it.w > 0 ? it.w : it.str.length * it.h * 0.52;
    if (it.x < minX) minX = it.x;
    if (it.x + w > maxX) maxX = it.x + w;
    if (it.y < minY) minY = it.y;
    if (it.y > maxY) maxY = it.y;
  }

  const contentW = maxX - minX;
  const contentH = maxY - minY;
  if (contentW < pageWidth * 0.45 || contentH < pageHeight * 0.2) return null;

  // Exclude wide spanning items (e.g. full-width title or abstract line wider than 58% of contentW)
  const narrowItems = bodyItems.filter((it) => {
    const w = it.w > 0 ? it.w : it.str.length * it.h * 0.52;
    return w <= contentW * 0.54;
  });
  if (narrowItems.length < 10) return null;

  // Quantize X into 100 bins across [minX, maxX] and Y into 20 vertical bands
  const NUM_BINS = 100;
  const NUM_BANDS = 20;
  const binBandMask: number[] = new Array(NUM_BINS).fill(0);

  for (const it of narrowItems) {
    const w = it.w > 0 ? it.w : it.str.length * it.h * 0.52;
    const x0 = Math.max(0, Math.floor(((it.x - minX) / contentW) * NUM_BINS));
    const x1 = Math.min(NUM_BINS - 1, Math.floor(((it.x + w - minX) / contentW) * NUM_BINS));
    const band = Math.min(NUM_BANDS - 1, Math.max(0, Math.floor(((it.y - minY) / contentH) * NUM_BANDS)));
    const bit = 1 << band;
    for (let b = x0; b <= x1; b++) {
      binBandMask[b] |= bit;
    }
  }

  // Count how many vertical bands have text at all
  let activeBandsMask = 0;
  for (const it of narrowItems) {
    const band = Math.min(NUM_BANDS - 1, Math.max(0, Math.floor(((it.y - minY) / contentH) * NUM_BANDS)));
    activeBandsMask |= 1 << band;
  }
  const popcount = (n: number) => {
    let c = 0;
    let v = n;
    while (v) {
      c += v & 1;
      v >>>= 1;
    }
    return c;
  };
  const totalActiveBands = Math.max(1, popcount(activeBandsMask));

  // Search central window [38% .. 62%] for a gutter where vertical clear ratio > 45%
  // (i.e. empty across most bands) and substantial text exists on both left and right
  const searchStart = 38;
  const searchEnd = 62;
  let bestScore = -1;
  let bestGutterBin = -1;

  for (let b = searchStart; b <= searchEnd; b++) {
    // Allow minor overlap in at most 15% of active bands
    const occupiedBands = popcount(binBandMask[b]);
    const clearRatio = 1 - occupiedBands / totalActiveBands;
    if (clearRatio < 0.72) continue;

    // Check left and right column vertical coverage
    let leftBands = 0;
    let rightBands = 0;
    for (let lb = 8; lb < b - 2; lb++) leftBands |= binBandMask[lb];
    for (let rb = b + 3; rb < 92; rb++) rightBands |= binBandMask[rb];

    const leftCoverage = popcount(leftBands) / NUM_BANDS;
    const rightCoverage = popcount(rightBands) / NUM_BANDS;
    const bothCoverage = popcount(leftBands & rightBands) / NUM_BANDS;

    // Gutter must span > 45% of page height with content in both columns
    if (bothCoverage >= 0.35 || (leftCoverage >= 0.45 && rightCoverage >= 0.45)) {
      const centerBonus = 1 - Math.abs(b - 50) / 25;
      const score = clearRatio * 2 + bothCoverage + centerBonus * 0.4;
      if (score > bestScore) {
        bestScore = score;
        bestGutterBin = b;
      }
    }
  }

  if (bestGutterBin === -1) return null;

  // Expand to the full width of the clear gutter channel and return its midpoint
  let gLeft = bestGutterBin;
  let gRight = bestGutterBin;
  while (gLeft > 30 && 1 - popcount(binBandMask[gLeft - 1]) / totalActiveBands >= 0.72) gLeft--;
  while (gRight < 70 && 1 - popcount(binBandMask[gRight + 1]) / totalActiveBands >= 0.72) gRight++;

  const gutterCenterBin = (gLeft + gRight + 1) / 2;
  const gutterX = minX + (gutterCenterBin / NUM_BINS) * contentW;

  // Sanity check: confirm meaningful item counts on both sides
  let leftCount = 0;
  let rightCount = 0;
  for (const it of narrowItems) {
    const w = it.w > 0 ? it.w : it.str.length * it.h * 0.52;
    const mid = it.x + w / 2;
    if (it.x + w <= gutterX + 12) leftCount++;
    else if (it.x >= gutterX - 12) rightCount++;
    else if (mid < gutterX) leftCount++;
    else rightCount++;
  }
  if (leftCount < 4 || rightCount < 4) return null;

  return gutterX;
}

/**
 * Analyze all pages of a PDF, filter running headers/footers, detect two-column layouts,
 * and return cleanly ordered paragraphs/headings with exact per-column bounding boxes.
 */
export function layoutPdfPagesToBlocks(pages: PdfPageInput[]): PdfStructuredBlock[] {
  if (pages.length === 0) return [];

  // Step 1: Collect top/bottom 6% margin candidates across pages to detect repeating headers/footers
  const edgeFreq = new Map<string, number>();
  const pageEdgeKeys: Array<Set<string>> = [];

  for (const page of pages) {
    const pageH = page.height || Math.max(792, ...page.items.map((i) => i.y + i.h));
    const topCutoff = pageH * 0.94;
    const bottomCutoff = pageH * 0.06;
    const edgeItems = page.items.filter((it) => it.y >= topCutoff || it.y <= bottomCutoff);
    const edgeLines = groupItemsIntoLines(edgeItems, 'span');
    const seenOnPage = new Set<string>();
    for (const line of edgeLines) {
      const key = normalizeHeaderFooterKey(line.text);
      if (!key) continue;
      seenOnPage.add(key);
    }
    pageEdgeKeys.push(seenOnPage);
    for (const key of seenOnPage) {
      edgeFreq.set(key, (edgeFreq.get(key) || 0) + 1);
    }
  }

  const repeatThreshold = pages.length >= 3 ? Math.max(2, Math.floor(pages.length * 0.4)) : 2;
  const repeatedEdgeKeys = new Set<string>();
  for (const [key, count] of edgeFreq.entries()) {
    if (count >= repeatThreshold) {
      repeatedEdgeKeys.add(key);
    }
  }

  // Gather median font height globally
  const allHeights: number[] = [];
  for (const page of pages) {
    for (const it of page.items) {
      allHeights.push(it.h);
    }
  }
  allHeights.sort((a, b) => a - b);
  const medianH = allHeights.length > 0 ? allHeights[Math.floor(allHeights.length * 0.5)] : 11;

  const blocks: PdfStructuredBlock[] = [];

  for (const page of pages) {
    if (page.items.length === 0) continue;
    const pageW = page.width || Math.max(612, ...page.items.map((i) => i.x + (i.w || 40)));
    const pageH = page.height || Math.max(792, ...page.items.map((i) => i.y + i.h));
    const topCutoff = pageH * 0.94;
    const bottomCutoff = pageH * 0.06;

    // Filter out header/footer items that are standalone page numbers or repeat across pages
    const edgeItems = page.items.filter((it) => it.y >= topCutoff || it.y <= bottomCutoff);
    const bodyOnlyItems = page.items.filter((it) => it.y < topCutoff && it.y > bottomCutoff);

    const keptEdgeItems: PdfRawTextItem[] = [];
    if (edgeItems.length > 0) {
      const edgeLines = groupItemsIntoLines(edgeItems, 'span');
      const blockedLineYs: number[] = [];
      for (const line of edgeLines) {
        const key = normalizeHeaderFooterKey(line.text);
        if (isStandalonePageNumber(line.text) || repeatedEdgeKeys.has(key)) {
          blockedLineYs.push(line.y);
        }
      }
      for (const it of edgeItems) {
        const isBlocked = blockedLineYs.some((by) => Math.abs(by - it.y) <= Math.max(it.h, medianH) * 0.6);
        if (!isBlocked) keptEdgeItems.push(it);
      }
    }

    const filteredItems = [...bodyOnlyItems, ...keptEdgeItems];
    if (filteredItems.length === 0) continue;

    // Step 2: Detect 2-column gutter
    const gutterX = detectTwoColumnGutter(filteredItems, pageW, pageH);

    let orderedLines: PdfLine[];
    if (gutterX === null) {
      orderedLines = groupItemsIntoLines(filteredItems, 'span');
    } else {
      // First group into rough horizontal rows to detect full-width spanning titles/abstracts
      const roughLines = groupItemsIntoLines(filteredItems, 'span');
      const spanningLineYs: number[] = [];
      for (const rl of roughLines) {
        const spansLeft = rl.x < gutterX - 24;
        const spansRight = rl.xEnd > gutterX + 24;
        if (!spansLeft || !spansRight) continue;

        const rowItems = filteredItems
          .filter((it) => Math.abs(it.y - rl.y) <= Math.max(rl.height, it.h) * 0.48)
          .sort((a, b) => a.x - b.x);

        let crossesGutter = false;
        let maxGapNearGutter = 0;
        for (let i = 0; i < rowItems.length; i++) {
          const it = rowItems[i];
          const w = it.w > 0 ? it.w : it.str.length * it.h * 0.52;
          if (it.x < gutterX - 4 && it.x + w > gutterX + 4) {
            crossesGutter = true;
            break;
          }
          if (i + 1 < rowItems.length) {
            const next = rowItems[i + 1];
            const gap = next.x - (it.x + w);
            if (it.x + w <= gutterX + 18 && next.x >= gutterX - 18) {
              maxGapNearGutter = Math.max(maxGapNearGutter, gap);
            }
          }
        }
        const isLargeHeading = rl.height >= medianH * 1.2;
        if (crossesGutter || (isLargeHeading && maxGapNearGutter < medianH * 2.5)) {
          spanningLineYs.push(rl.y);
        }
      }

      const spanItems: PdfRawTextItem[] = [];
      const colItems: PdfRawTextItem[] = [];
      for (const it of filteredItems) {
        const onSpan = spanningLineYs.some((sy) => Math.abs(sy - it.y) <= Math.max(it.h, medianH) * 0.5);
        if (onSpan) spanItems.push(it);
        else colItems.push(it);
      }

      const spanLines = groupItemsIntoLines(spanItems, 'span').sort((a, b) => b.y - a.y);

      const splitBand = (bandItems: PdfRawTextItem[]): PdfLine[] => {
        const left: PdfRawTextItem[] = [];
        const right: PdfRawTextItem[] = [];
        for (const it of bandItems) {
          const w = it.w > 0 ? it.w : it.str.length * it.h * 0.52;
          const center = it.x + w / 2;
          if (center < gutterX) left.push(it);
          else right.push(it);
        }
        return [
          ...groupItemsIntoLines(left, 'left'),
          ...groupItemsIntoLines(right, 'right'),
        ];
      };

      orderedLines = [];
      let upperBound = Infinity;
      for (const sp of spanLines) {
        const bandAbove = colItems.filter((it) => it.y < upperBound && it.y > sp.y);
        if (bandAbove.length > 0) {
          orderedLines.push(...splitBand(bandAbove));
        }
        orderedLines.push(sp);
        upperBound = sp.y;
      }
      const bandBelow = colItems.filter((it) => it.y < upperBound);
      if (bandBelow.length > 0) {
        orderedLines.push(...splitBand(bandBelow));
      }
    }

    // Step 3: Merge ordered lines into paragraphs & headings while collecting exact line geometry
    let curText = '';
    let curIsHeading = false;
    let curLines: PdfLine[] = [];
    let prevLine: PdfLine | null = null;

    const flush = () => {
      const cleaned = curText.replace(/\s+/g, ' ').trim();
      if (cleaned && !isStandalonePageNumber(cleaned)) {
        blocks.push({
          text: cleaned,
          kind: curIsHeading && cleaned.length <= 140 ? 'heading' : 'paragraph',
          pageNumber: page.pageNumber,
          pdfBoxes: buildColumnBoxesFromLines(curLines, pageW, pageH),
        });
      }
      curText = '';
      curIsHeading = false;
      curLines = [];
    };

    for (const line of orderedLines) {
      const text = line.text.trim();
      if (!text) continue;
      const lineIsHeading = line.height >= medianH * 1.24 && text.length <= 120;

      if (!prevLine) {
        curText = text;
        curIsHeading = lineIsHeading;
        curLines = [line];
        prevLine = line;
        continue;
      }

      const columnSwitched = line.column !== prevLine.column;
      const verticalGap = Math.abs(prevLine.y - line.y);
      const lineStep = Math.max(prevLine.height, line.height, medianH);
      const largeGap = !columnSwitched && verticalGap > lineStep * 1.55;
      const styleChanged = lineIsHeading !== curIsHeading;
      const startsList = /^([-*•▪◦]|\d+[.)、])\s+/.test(text);
      const prevEndedCleanly = /[.!?。！？:：]$/.test(prevLine.text.trim());
      const indentShift = !columnSwitched && line.x - prevLine.x > medianH * 1.6 && prevEndedCleanly;

      const breakOnColumnSwitch =
        columnSwitched && (line.column === 'span' || prevLine.column === 'span' || prevEndedCleanly || styleChanged);

      if (breakOnColumnSwitch || largeGap || styleChanged || startsList || indentShift) {
        flush();
        curText = text;
        curIsHeading = lineIsHeading;
        curLines = [line];
      } else {
        if (curText.endsWith('-') && /^[a-z]/.test(text)) {
          curText = curText.slice(0, -1) + text;
        } else if (/[\u4e00-\u9fff]$/.test(curText) && /^[\u4e00-\u9fff]/.test(text)) {
          curText += text;
        } else {
          curText += ` ${text}`;
        }
        curLines.push(line);
      }
      prevLine = line;
    }
    flush();
  }

  return blocks;
}
