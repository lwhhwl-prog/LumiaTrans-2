import { describe, it, expect } from 'vitest';
import { assembleStandardZip, prepareZipEntry, computeCrc32 } from '../src/lib/standardZip';

describe('PKWARE APPNOTE 6.3.x Standard ZIP Packager', () => {
  it('writes strictly valid local/central headers, versionNeeded, UTF-8 flag, CRC-32, and EOCD', () => {
    const manifestBytes = Buffer.from(JSON.stringify({ manifest_version: 3, version: '2.1.1' }, null, 2), 'utf8');
    const compressibleBytes = Buffer.from('Lumina Translate v2.1.1 — '.repeat(120), 'utf8');
    const pngStub = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

    const e1 = prepareZipEntry({ name: 'manifest.json', data: manifestBytes });
    const e2 = prepareZipEntry({ name: 'data/shards/a.json', data: compressibleBytes });
    const e3 = prepareZipEntry({ name: 'icons/icon16.png', data: pngStub, storeOnly: true });

    expect(e2.method).toBe(8);
    expect(e2.versionNeeded).toBe(20);
    expect(e3.method).toBe(0);
    expect(e3.versionNeeded).toBe(10);
    expect(e1.crc32).toBe(computeCrc32(manifestBytes));

    const built = assembleStandardZip([e1, e2, e3]);
    // Local file header magic PK\x03\x04
    expect(built.buffer.readUInt32LE(0)).toBe(0x04034b50);
    // Bit 11 UTF-8 flag only (no bit 3 data descriptor)
    expect(built.buffer.readUInt16LE(6)).toBe(0x0800);

    // EOCD magic PK\x05\x06 at tail (22 bytes)
    const eocdOffset = built.buffer.length - 22;
    expect(built.buffer.readUInt32LE(eocdOffset)).toBe(0x06054b50);
    // Central directory signature PK\x01\x02
    const cdOffset = built.buffer.readUInt32LE(eocdOffset + 16);
    expect(built.buffer.readUInt32LE(cdOffset)).toBe(0x02014b50);
    // versionMadeBy = 0x0014 (DOS 2.0)
    expect(built.buffer.readUInt16LE(cdOffset + 4)).toBe(0x0014);
  });
});
