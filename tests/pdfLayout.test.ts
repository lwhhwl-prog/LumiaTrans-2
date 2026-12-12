import { describe, it, expect } from 'vitest';
import { layoutPdfPagesToBlocks, type PdfPageInput } from '../src/shared/pdf/columnLayout';

describe('Smart Two-Column Academic PDF Layout Analyzer', () => {
  it('reads Spanning Title -> Left Column -> Right Column without horizontal interleaving and strips 6% running headers/footers', () => {
    const makePage = (pageNumber: number): PdfPageInput => ({
      pageNumber,
      width: 600,
      height: 800,
      items: [
        // Top 6% running header (y > 752)
        { str: `IEEE Transactions on Neural Systems Vol ${pageNumber}`, x: 180, y: 780, w: 240, h: 9 },
        // Bottom 6% standalone page number (y < 48)
        { str: `${pageNumber}`, x: 295, y: 20, w: 10, h: 9 },
        // Full-width spanning title on page 1
        ...(pageNumber === 1
          ? [{ str: 'Attention Is All You Need For Bilingual Reading', x: 80, y: 710, w: 440, h: 18 }]
          : []),
        // Left column lines (x: 40..270) at same Y heights as right column
        { str: 'Left paragraph line one intro-', x: 40, y: 620, w: 220, h: 11 },
        { str: 'duces the first concept clearly.', x: 40, y: 604, w: 220, h: 11 },
        { str: 'Left paragraph line three follows.', x: 40, y: 588, w: 220, h: 11 },
        { str: 'Left paragraph line four ends here.', x: 40, y: 572, w: 220, h: 11 },
        { str: 'Left paragraph line five continues.', x: 40, y: 556, w: 220, h: 11 },
        { str: 'Left paragraph line six wraps up.', x: 40, y: 540, w: 220, h: 11 },
        { str: 'Left paragraph line seven concludes.', x: 40, y: 524, w: 220, h: 11 },
        // Right column lines (x: 325..560) with clear vertical gutter around x=275..320
        { str: 'Right column begins after left.', x: 325, y: 620, w: 225, h: 11 },
        { str: 'Right column second line appears.', x: 325, y: 604, w: 225, h: 11 },
        { str: 'Right column third line continues.', x: 325, y: 588, w: 225, h: 11 },
        { str: 'Right column fourth line holds data.', x: 325, y: 572, w: 225, h: 11 },
        { str: 'Right column fifth line verifies.', x: 325, y: 556, w: 225, h: 11 },
        { str: 'Right column sixth line completes.', x: 325, y: 540, w: 225, h: 11 },
        { str: 'Right column seventh line finishes.', x: 325, y: 524, w: 225, h: 11 },
      ],
    });

    const blocks = layoutPdfPagesToBlocks([makePage(1), makePage(2)]);
    const texts = blocks.map((b) => b.text);

    // Running headers & standalone page numbers must be stripped
    expect(texts.some((t) => t.includes('IEEE Transactions'))).toBe(false);
    expect(texts.some((t) => /^\d+$/.test(t))).toBe(false);

    // Page 1 blocks: Title -> Left Column -> Right Column
    const p1 = blocks.filter((b) => b.pageNumber === 1);
    expect(p1.length).toBeGreaterThanOrEqual(3);
    expect(p1[0].kind).toBe('heading');
    expect(p1[0].text).toContain('Attention Is All You Need');

    const leftIdx = p1.findIndex((b) => b.text.includes('Left paragraph'));
    const rightIdx = p1.findIndex((b) => b.text.includes('Right column'));
    expect(leftIdx).toBeGreaterThan(0);
    expect(rightIdx).toBeGreaterThan(leftIdx);

    // Must de-hyphenate "intro-" + "duces" -> "introduces" and never interleave left/right
    expect(p1[leftIdx].text).toContain('introduces');
    expect(p1[leftIdx].text).not.toContain('Right column');
    expect(p1[rightIdx].text).not.toContain('Left paragraph');
  });
});
