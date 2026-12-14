/**
 * Lumina Translate v2.1 — Release Extension ZIP Packager & PKWARE APPNOTE 6.3.x Self-Auditor
 * Strictly follows ENGINEERING_LESSONS.md Lesson 01 (uses src/lib/standardZip.ts).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { assembleStandardZip, prepareZipEntry, type PreparedZipEntry } from '../src/lib/standardZip';

const EXT_DIR = path.resolve(process.cwd(), 'chrome-extension');
const DIST_DIR = path.resolve(process.cwd(), 'dist');

const EXCLUDED_FILES = new Set(['GEMINI_VIDEO_PROMPT.md', '.DS_Store']);
const EXCLUDED_REL_PATHS = new Set(['data/ecdict-core.json']);
const PRECOMPRESSED_EXTS = new Set(['.gz', '.png', '.jpg', '.jpeg', '.webp', '.woff2']);

function walkFiles(dir: string, relBase = ''): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (EXCLUDED_FILES.has(entry.name)) continue;
    const relPath = relBase ? `${relBase}/${entry.name}` : entry.name;
    if (EXCLUDED_REL_PATHS.has(relPath)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(fullPath, relPath));
    } else if (entry.isFile()) {
      out.push(relPath);
    }
  }
  return out.sort();
}

function main() {
  const manifestRaw = fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf-8');
  const manifest = JSON.parse(manifestRaw) as { version?: string };
  const version = manifest.version || '2.1.11';

  const relFiles = walkFiles(EXT_DIR);
  const entries: PreparedZipEntry[] = [];
  const sourceHashes = new Map<string, string>();

  for (const relPath of relFiles) {
    const absPath = path.join(EXT_DIR, relPath);
    const data = fs.readFileSync(absPath);
    sourceHashes.set(relPath, crypto.createHash('sha256').update(data).digest('hex'));
    const ext = path.extname(relPath).toLowerCase();
    entries.push(prepareZipEntry({ name: relPath, data, storeOnly: PRECOMPRESSED_EXTS.has(ext) }));
  }

  const built = assembleStandardZip(entries);
  fs.mkdirSync(DIST_DIR, { recursive: true });
  const zipName = `Lumina-Translate-Extension-v${version}.zip`;
  const zipPath = path.join(DIST_DIR, zipName);
  fs.writeFileSync(zipPath, built.buffer);

  // Quick PKWARE self-audit on generated buffer
  if (built.buffer[0] !== 0x50 || built.buffer[1] !== 0x4b || built.buffer[2] !== 0x03 || built.buffer[3] !== 0x04) {
    throw new Error('PKWARE Local File Header magic mismatch');
  }

  console.log(
    `[pack-extension] Created ${zipPath} (${(built.buffer.length / (1024 * 1024)).toFixed(2)} MB, ${built.entryCount} entries, CRC32=${built.crc32Hex})`,
  );
}

main();
