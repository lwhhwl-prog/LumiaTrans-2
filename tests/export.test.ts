import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import katex from 'katex';
import {
  buildExportFileName,
  buildPdfFromJpegPages,
  exportFreshDocx,
  exportMarkdownText,
  exportPlainText,
  exportStandaloneHtml,
  splitTextAcrossColumnBoxes,
  type ExportableDocument,
  type JsZipStaticLike,
} from '../src/shared/export/index';
import { layoutPdfPagesToBlocks, type PdfPageInput } from '../src/shared/pdf/columnLayout';

const SAMPLE_RICH_DOC: ExportableDocument = {
  id: 'doc-rich-1',
  fileName: 'W2T-Methodology.md',
  format: 'md',
  pageCount: 1,
  richMarkdown: true,
  paragraphs: [
    {
      id: 'p0',
      index: 0,
      kind: 'heading',
      headingLevel: 1,
      text: 'Compute Conversion Rate Methodology',
      sentences: [
        { id: 'p0-s0', paragraphId: 'p0', index: 0, text: 'Compute Conversion Rate Methodology' },
      ],
    },
    {
      id: 'p1',
      index: 1,
      kind: 'math',
      text: '\\text{Token Yield} = \\frac{\\text{Throughput}}{\\text{Power}}',
      mathLatex: '\\text{Token Yield} = \\frac{\\text{Throughput}}{\\text{Power}}',
      mathTemplate: '\\text{__LM0__} = \\frac{\\text{__LM1__}}{\\text{__LM2__}}',
      mathLabels: ['Token Yield', 'Throughput', 'Power'],
      sentences: [
        { id: 'p1-s0', paragraphId: 'p1', index: 0, text: 'Token Yield', mathLabelIndex: 0 },
        { id: 'p1-s1', paragraphId: 'p1', index: 1, text: 'Throughput', mathLabelIndex: 1 },
        { id: 'p1-s2', paragraphId: 'p1', index: 2, text: 'Power', mathLabelIndex: 2 },
      ],
    },
    {
      id: 'p2',
      index: 2,
      kind: 'table',
      text: 'Metric | Upgrade',
      tableHasHeader: true,
      tableAligns: ['left', 'right'],
      tableRows: [
        ['Metric', 'Upgrade'],
        ['Throughput', 'Peak Revenue Throughput'],
      ],
      sentences: [
        { id: 'p2-s0', paragraphId: 'p2', index: 0, text: 'Metric', cellRow: 0, cellCol: 0 },
        { id: 'p2-s1', paragraphId: 'p2', index: 1, text: 'Upgrade', cellRow: 0, cellCol: 1 },
        { id: 'p2-s2', paragraphId: 'p2', index: 2, text: 'Throughput', cellRow: 1, cellCol: 0 },
        { id: 'p2-s3', paragraphId: 'p2', index: 3, text: 'Peak Revenue Throughput', cellRow: 1, cellCol: 1 },
      ],
    },
    {
      id: 'p3',
      index: 3,
      kind: 'list-item',
      listMarker: '•',
      listDepth: 0,
      text: '**Efficiency:** Supports high concurrency.',
      sentences: [
        { id: 'p3-s0', paragraphId: 'p3', index: 0, text: '**Efficiency:** Supports high concurrency.' },
      ],
    },
  ],
};

const SAMPLE_TRANSLATIONS: Record<string, string> = {
  'p0-s0': '算力商业转化率方法论',
  'p1-s0': 'Token 产出率',
  'p1-s1': '有效吞吐',
  'p1-s2': '能耗',
  'p2-s0': '原始指标',
  'p2-s1': '商业升级词汇',
  'p2-s2': '吞吐量',
  'p2-s3': '峰值创收吞吐',
  'p3-s0': '**效能层：** 支撑高并发稳定运行。',
};

describe('Offline Local Document Export Engine', () => {
  it('builds a valid standards-compliant PDF 1.4 binary with exact xref offsets and MediaBox', () => {
    // Minimal synthetic JPEG marker bytes for binary structure verification
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
    const pdfBytes = buildPdfFromJpegPages([
      { widthPt: 612, heightPt: 792, pixelWidth: 1224, pixelHeight: 1584, jpegBytes: fakeJpeg },
      { widthPt: 595.28, heightPt: 841.89, pixelWidth: 1190, pixelHeight: 1684, jpegBytes: fakeJpeg },
    ]);

    const pdfAscii = new TextDecoder('latin1').decode(pdfBytes);
    expect(pdfAscii.startsWith('%PDF-1.4\n')).toBe(true);
    expect(pdfAscii).toContain('/Type /Catalog /Pages 2 0 R');
    expect(pdfAscii).toContain('/Count 2');
    expect(pdfAscii).toContain('/MediaBox [0 0 612 792]');
    expect(pdfAscii).toContain('/MediaBox [0 0 595.28 841.89]');
    expect(pdfAscii).toContain('/Filter /DCTDecode');
    expect(pdfAscii.trimEnd().endsWith('%%EOF')).toBe(true);

    // Verify startxref points directly to "xref\n"
    const m = pdfAscii.match(/startxref\n(\d+)\n%%EOF/);
    expect(m).not.toBeNull();
    const xrefOffset = Number(m![1]);
    expect(pdfAscii.slice(xrefOffset, xrefOffset + 5)).toBe('xref\n');
  });

  it('captures exact 2-column PDF bounding boxes & per-line rects and splits cross-column text cleanly', () => {
    const page: PdfPageInput = {
      pageNumber: 1,
      width: 600,
      height: 800,
      items: [
        { str: 'Full Width Title Spanning Both Columns', x: 80, y: 720, w: 440, h: 18 },
        { str: 'Left col line one starts here.', x: 40, y: 640, w: 220, h: 11 },
        { str: 'Left col line two continues.', x: 40, y: 624, w: 220, h: 11 },
        { str: 'Left col line three flows.', x: 40, y: 608, w: 220, h: 11 },
        { str: 'Left col line four ends.', x: 40, y: 592, w: 220, h: 11 },
        { str: 'Left col line five stays left.', x: 40, y: 576, w: 220, h: 11 },
        { str: 'Left col line six stays left.', x: 40, y: 560, w: 220, h: 11 },
        { str: 'Left col line seven stays left.', x: 40, y: 544, w: 220, h: 11 },
        { str: 'Right col line one begins.', x: 330, y: 640, w: 220, h: 11 },
        { str: 'Right col line two continues.', x: 330, y: 624, w: 220, h: 11 },
        { str: 'Right col line three flows.', x: 330, y: 608, w: 220, h: 11 },
        { str: 'Right col line four ends.', x: 330, y: 592, w: 220, h: 11 },
        { str: 'Right col line five stays right.', x: 330, y: 576, w: 220, h: 11 },
        { str: 'Right col line six stays right.', x: 330, y: 560, w: 220, h: 11 },
        { str: 'Right col line seven stays right.', x: 330, y: 544, w: 220, h: 11 },
      ],
    };

    const blocks = layoutPdfPagesToBlocks([page]);
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    expect(blocks[0].pdfBoxes?.[0].column).toBe('span');
    expect(blocks[1].pdfBoxes?.[0].column).toBe('left');
    expect(blocks[1].pdfBoxes?.[0].lineRects.length).toBeGreaterThanOrEqual(5);
    expect(blocks[2].pdfBoxes?.[0].column).toBe('right');
    expect(blocks[2].pdfBoxes?.[0].x).toBeGreaterThan(300);

    const split = splitTextAcrossColumnBoxes(
      '第一部分内容在这里结束。第二部分内容在右栏继续展开。',
      [blocks[1].pdfBoxes![0], blocks[2].pdfBoxes![0]],
    );
    expect(split).toHaveLength(2);
    expect(split[0].length).toBeGreaterThan(4);
    expect(split[1].length).toBeGreaterThan(4);
  });

  it('builds valid structured .docx archives offline with tables, headings, formulas, and bilingual modes', async () => {
    const docxBytes = await exportFreshDocx({
      JSZip: JSZip as unknown as JsZipStaticLike,
      doc: SAMPLE_RICH_DOC,
      translations: SAMPLE_TRANSLATIONS,
      mode: 'translated',
    });
    const zip = await JSZip.loadAsync(docxBytes);
    expect(zip.file('[Content_Types].xml')).not.toBeNull();
    expect(zip.file('word/styles.xml')).not.toBeNull();
    const docXml = await zip.file('word/document.xml')!.async('string');
    expect(docXml).toContain('算力商业转化率方法论');
    expect(docXml).toContain('Token 产出率');
    expect(docXml).toContain('<w:tbl>');
    expect(docXml).toContain('峰值创收吞吐');
    expect(docXml).toContain('Heading1');

    const sideBytes = await exportFreshDocx({
      JSZip: JSZip as unknown as JsZipStaticLike,
      doc: SAMPLE_RICH_DOC,
      translations: SAMPLE_TRANSLATIONS,
      mode: 'bilingual-side',
    });
    const sideZip = await JSZip.loadAsync(sideBytes);
    const sideXml = await sideZip.file('word/document.xml')!.async('string');
    expect(sideXml).toContain('原文 · Source');
    expect(sideXml).toContain('译文 · Translation');
  });

  it('exports lossless Markdown, standalone offline HTML with KaTeX, and clean plain text', () => {
    const mdPure = exportMarkdownText({
      doc: SAMPLE_RICH_DOC,
      translations: SAMPLE_TRANSLATIONS,
      mode: 'translated',
    });
    expect(mdPure).toContain('# 算力商业转化率方法论');
    expect(mdPure).toContain('$$\\text{Token 产出率} = \\frac{\\text{有效吞吐}}{\\text{能耗}}$$');
    expect(mdPure).toContain('| 原始指标 | 商业升级词汇 |');
    expect(mdPure).toContain('| :--- | ---: |');

    const html = exportStandaloneHtml({
      doc: SAMPLE_RICH_DOC,
      translations: SAMPLE_TRANSLATIONS,
      mode: 'bilingual-side',
      katex,
    });
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('katex-display');
    expect(html).toContain('算力商业转化率方法论');
    expect(html).toContain('Compute Conversion Rate Methodology');

    const txt = exportPlainText({
      doc: SAMPLE_RICH_DOC,
      translations: SAMPLE_TRANSLATIONS,
      mode: 'translated',
    });
    expect(txt).toContain('算力商业转化率方法论');
    expect(txt).toContain('吞吐量\t峰值创收吞吐');

    expect(buildExportFileName('paper.pdf', 'original', 'translated', 'pdf')).toBe('paper-translated.pdf');
    expect(buildExportFileName('spec.docx', 'original', 'bilingual-stacked', 'docx')).toBe('spec-bilingual.docx');
    expect(buildExportFileName('notes.md', 'docx', 'bilingual-side', 'md')).toBe('notes-bilingual-side.docx');
  });
});
