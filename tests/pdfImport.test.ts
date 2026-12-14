import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildPdfDocumentOptions, loadPdfJs, parsePdfBuffer } from '../src/lib/docParser';

const NODE_PDF_WORKER_URL = pathToFileURL(
  path.resolve(process.cwd(), 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'),
).href;

beforeAll(async () => {
  const pdfjs = await loadPdfJs();
  pdfjs.GlobalWorkerOptions.workerSrc = NODE_PDF_WORKER_URL;
});

function escapePdfString(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildTestPdfBuffer(pagesLines: string[][]): ArrayBuffer {
  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Helvetica Font
  const pageObjNums: number[] = [];
  let nextObjNum = 4;

  const pageEntries: Array<{ pageObj: number; contentObj: number; stream: string }> = [];
  for (const lines of pagesLines) {
    const pageObj = nextObjNum++;
    const contentObj = nextObjNum++;
    pageObjNums.push(pageObj);
    const cmds = ['BT'];
    let y = 720;
    for (const line of lines) {
      cmds.push(`/F1 13 Tf 72 ${y} Td (${escapePdfString(line)}) Tj`);
      cmds.push(`-72 ${-y} Td`);
      y -= 24;
    }
    cmds.push('ET');
    pageEntries.push({ pageObj, contentObj, stream: cmds.join('\n') });
  }

  objects.push('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj');
  objects.push(
    `2 0 obj << /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >> endobj`,
  );
  objects.push('3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj');

  for (const entry of pageEntries) {
    objects.push(
      `${entry.pageObj} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${entry.contentObj} 0 R >> endobj`,
    );
    objects.push(
      `${entry.contentObj} 0 obj << /Length ${Buffer.byteLength(entry.stream, 'utf8')} >> stream\n${entry.stream}\nendstream endobj`,
    );
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${obj}\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  const nodeBuf = Buffer.from(pdf, 'utf8');
  return nodeBuf.buffer.slice(nodeBuf.byteOffset, nodeBuf.byteOffset + nodeBuf.byteLength);
}

describe('PDF import & offline parsing (Web Studio + Chrome Extension)', () => {
  it('parses a multi-page PDF in Web Studio without detaching caller buffer or sourceBuffer', async () => {
    const originalBuffer = buildTestPdfBuffer([
      [
        'Lumina Bilingual Reader Introduction.',
        'This document verifies local PDF extraction without uploading any files.',
      ],
      [
        'Second page analysis continues smoothly.',
        'Every sentence remains aligned for instant bilingual reading.',
      ],
    ]);
    const originalSize = originalBuffer.byteLength;
    const progressEvents: Array<[number, number]> = [];

    const parsed = await parsePdfBuffer(originalBuffer, 'sample-paper.pdf', (page, total) => {
      progressEvents.push([page, total]);
    });

    expect(parsed.format).toBe('pdf');
    expect(parsed.fileName).toBe('sample-paper.pdf');
    expect(parsed.pageCount).toBe(2);
    expect(parsed.fileSize).toBe(originalSize);
    expect(parsed.detectedLang).toBe('en-US');
    expect(parsed.paragraphs.length).toBeGreaterThanOrEqual(2);
    expect(parsed.sentenceCount).toBeGreaterThanOrEqual(2);
    expect(progressEvents).toEqual([
      [1, 2],
      [2, 2],
    ]);

    const joined = parsed.paragraphs.map((p) => p.text).join(' ');
    expect(joined).toContain('Lumina Bilingual Reader Introduction.');
    expect(joined).toContain('Second page analysis continues smoothly.');

    // Critical regression check: PDF.js Worker transfer must NOT detach originalBuffer or parsed.sourceBuffer
    expect(originalBuffer.byteLength).toBe(originalSize);
    expect(parsed.sourceBuffer).toBeInstanceOf(ArrayBuffer);
    expect(parsed.sourceBuffer!.byteLength).toBe(originalSize);

    // Must be reusable for layout-preserved PDF export (re-parseable a second time!)
    const reparsed = await parsePdfBuffer(parsed.sourceBuffer!, 'sample-paper.pdf');
    expect(reparsed.pageCount).toBe(2);
    expect(reparsed.fileSize).toBe(originalSize);
    expect(parsed.sourceBuffer!.byteLength).toBe(originalSize);
  });

  it('builds safe PDF.js document options with cloned data buffer', async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const raw = buildTestPdfBuffer([['Options check']]);
    const opts = buildPdfDocumentOptions(pdfjs, raw, { disableFontFace: true });
    expect(opts.data).toBeInstanceOf(Uint8Array);
    expect(opts.data.buffer).not.toBe(raw);
    expect(opts.useSystemFonts).toBe(true);
    expect(opts.disableFontFace).toBe(true);
  });

  it('returns clear Chinese error messages for empty, invalid, and textless PDFs', async () => {
    await expect(parsePdfBuffer(new ArrayBuffer(0), 'empty.pdf')).rejects.toThrow('PDF 文件内容为空');

    const garbage = Buffer.from('not a real pdf document at all', 'utf8');
    const garbageAb = garbage.buffer.slice(garbage.byteOffset, garbage.byteOffset + garbage.byteLength);
    await expect(parsePdfBuffer(garbageAb, 'broken.pdf')).rejects.toThrow('无法识别该 PDF 文件');

    const blankPdf = buildTestPdfBuffer([[]]);
    await expect(parsePdfBuffer(blankPdf, 'scanned.pdf')).rejects.toThrow('未在该 PDF 中检测到可提取文本');
  });

  it('parses a multi-page PDF via chrome-extension/doc-parser.js without buffer detachment', async () => {
    const coreCode = fs.readFileSync(path.resolve(process.cwd(), 'chrome-extension/lumina-core.js'), 'utf8');
    const parserCode = fs.readFileSync(path.resolve(process.cwd(), 'chrome-extension/doc-parser.js'), 'utf8');
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
      path.resolve(process.cwd(), 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'),
    ).href;

    const sandbox: Record<string, unknown> = {
      console,
      TextDecoder,
      TextEncoder,
      Uint8Array,
      ArrayBuffer,
      DataView,
      Map,
      Set,
      Promise,
      URL,
      Error,
      TypeError,
      __LUMINA_PDFJS_OVERRIDE__: pdfjs,
    };
    sandbox.globalThis = sandbox;
    sandbox.window = sandbox;
    sandbox.self = sandbox;

    vm.runInNewContext(coreCode, sandbox, { filename: 'lumina-core.js' });
    vm.runInNewContext(parserCode, sandbox, { filename: 'doc-parser.js' });

    const parser = sandbox.LuminaDocParser as {
      parseBuffer: (
        buf: ArrayBuffer,
        name: string,
        mime: string,
        onProgress?: (page: number, total: number) => void,
      ) => Promise<{
        format: string;
        fileSize: number;
        pageCount: number;
        paragraphs: Array<{ text: string; pdfBoxes?: unknown[] }>;
        sourceBuffer?: ArrayBuffer;
      }>;
    };

    const originalBuffer = buildTestPdfBuffer([
      ['Chrome extension offline PDF test paragraph.'],
      ['Page two content parsed cleanly with LuminaCore layout engine.'],
    ]);
    const originalSize = originalBuffer.byteLength;

    const parsed = await parser.parseBuffer(originalBuffer, 'ext-test.pdf', 'application/pdf');
    expect(parsed.format).toBe('pdf');
    expect(parsed.pageCount).toBe(2);
    expect(parsed.fileSize).toBe(originalSize);
    expect(originalBuffer.byteLength).toBe(originalSize);
    expect(parsed.sourceBuffer).toBeInstanceOf(ArrayBuffer);
    expect(parsed.sourceBuffer!.byteLength).toBe(originalSize);
    expect(parsed.paragraphs.map((p) => p.text).join(' ')).toContain('Chrome extension offline PDF test paragraph.');
  });

  it('ships polyfilled PDF.js legacy worker & CJK CMap assets in chrome-extension/vendor', () => {
    const extPdf = fs.readFileSync(path.resolve(process.cwd(), 'chrome-extension/vendor/pdf.min.mjs'), 'utf8');
    const extWorker = fs.readFileSync(path.resolve(process.cwd(), 'chrome-extension/vendor/pdf.worker.min.mjs'), 'utf8');
    const legacyPdf = fs.readFileSync(
      path.resolve(process.cwd(), 'node_modules/pdfjs-dist/legacy/build/pdf.min.mjs'),
      'utf8',
    );
    const legacyWorker = fs.readFileSync(
      path.resolve(process.cwd(), 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'),
      'utf8',
    );

    expect(extPdf).toBe(legacyPdf);
    expect(extWorker).toBe(legacyWorker);
    // Must contain core-js Map.prototype.getOrInsertComputed polyfill for Chrome <= 144 compatibility
    expect(extWorker).toContain('getOrInsertComputed:function');
    expect(
      fs.existsSync(path.resolve(process.cwd(), 'chrome-extension/vendor/pdfjs/cmaps/UniGB-UCS2-H.bcmap')),
    ).toBe(true);
    expect(
      fs.existsSync(path.resolve(process.cwd(), 'chrome-extension/vendor/pdfjs/standard_fonts/FoxitSerif.pfb')),
    ).toBe(true);
  });
});
