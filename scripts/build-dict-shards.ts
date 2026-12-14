/**
 * Lumina Translate v2.1.11 — Lossless Compact Dictionary Shard & Wordbook Builder
 *
 * 1. Splits `chrome-extension/data/ecdict-core.json` into 27 gzip-compressed (level 9)
 *    first-letter shards (`a.json.gz`..`z.json.gz`, `other.json.gz`) + `manifest.json`.
 * 2. Losslessly compacts inner dictionary tuples:
 *    - `row[12]` cognates: `[{word, gloss}]` -> `[[word, gloss]]`
 *    - `row[13]` examples: `[{en, zh}]` -> `[[en, zh]]`
 *    - Trims trailing empty optional slots (`row[10..13]`)
 * 3. Losslessly deduplicates `lemmas` against same-shard `exchange` (`row[9]`) using
 *    the exact runtime `expandExchangeLemmas()` function, storing ONLY residual/override/cross-shard
 *    lemmas (reducing 58,153 -> ~25,411 stored entries while reconstructing 100.000% identically).
 * 4. Compacts `chrome-extension/data/wordbooks.json` into order-preserving v2 indexed schema
 *    (`units` + `words` + `unitIdx`), cutting raw size in half with zero order or chapter loss.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  expandExchangeLemmas,
  expandWordbookWords,
  getShardKeyForWord,
  normalizeCompactCognates,
  normalizeCompactExamples,
  type WordbooksPayload,
} from '../src/shared/db/luminaDb';

const EXT_DIR = path.resolve(process.cwd(), 'chrome-extension');
const EXT_DATA_DIR = path.join(EXT_DIR, 'data');
const CORE_PATH = path.join(EXT_DATA_DIR, 'ecdict-core.json');
const WORDBOOKS_PATH = path.join(EXT_DATA_DIR, 'wordbooks.json');
const SHARDS_DIR = path.join(EXT_DATA_DIR, 'shards');

function readExtensionVersion(): string {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf-8')) as {
      version?: string;
    };
    return manifest.version || '2.1.11';
  } catch {
    return '2.1.11';
  }
}

function compactDictRow(entry: unknown): unknown {
  if (!Array.isArray(entry)) return entry;
  const row = entry.slice();

  // Compact cognates (row[12]) from [{word, gloss}] -> [[word, gloss]]
  if (row.length > 12 && Array.isArray(row[12])) {
    const norm = normalizeCompactCognates(row[12]);
    row[12] = norm.map((c) => (c.gloss ? [c.word, c.gloss] : [c.word]));
  }

  // Compact examples (row[13]) from [{en, zh}] -> [[en, zh]]
  if (row.length > 13 && Array.isArray(row[13])) {
    const norm = normalizeCompactExamples(row[13]);
    row[13] = norm.map((e) => (e.zh ? [e.en, e.zh] : [e.en]));
  }

  // Trim trailing empty optional slots above index 9 (etymology / cognates / examples)
  while (row.length > 10) {
    const tail = row[row.length - 1];
    const isEmpty =
      tail === '' ||
      tail === null ||
      tail === undefined ||
      (Array.isArray(tail) && tail.length === 0);
    if (isEmpty) {
      row.pop();
    } else {
      break;
    }
  }
  return row;
}

function compactWordbooksFileIfPresent(): void {
  if (!fs.existsSync(WORDBOOKS_PATH)) return;
  const raw = fs.readFileSync(WORDBOOKS_PATH, 'utf-8');
  const parsed = JSON.parse(raw) as WordbooksPayload;
  if (!Array.isArray(parsed.books) || parsed.books.length === 0) return;

  let totalMappings = 0;
  const compactBooks = parsed.books.map((book) => {
    const expanded = expandWordbookWords(book);
    const units: string[] = [];
    const unitToIdx = new Map<string, number>();
    const words: string[] = [];
    const unitIdx: number[] = [];

    for (const item of expanded) {
      let idx = unitToIdx.get(item.chapter);
      if (idx === undefined) {
        idx = units.length;
        units.push(item.chapter);
        unitToIdx.set(item.chapter, idx);
      }
      words.push(item.word);
      unitIdx.push(idx);
    }
    totalMappings += words.length;

    return {
      id: book.id,
      name: book.name,
      category: book.category || 'exam',
      description: book.description || '',
      units,
      words,
      unitIdx,
    };
  });

  const outPayload = {
    schemaVersion: 'lumina-ext-wordbooks-v2',
    bookCount: compactBooks.length,
    mappingCount: totalMappings,
    books: compactBooks,
  };
  const outText = JSON.stringify(outPayload);
  fs.writeFileSync(WORDBOOKS_PATH, outText, 'utf-8');

  console.log(
    `[build-dict-shards] Compacted wordbooks.json v2 (${compactBooks.length} books, ${totalMappings} mappings, ${(Buffer.byteLength(raw) / 1024).toFixed(1)} KB -> ${(Buffer.byteLength(outText) / 1024).toFixed(1)} KB)`,
  );
}

function main() {
  if (!fs.existsSync(CORE_PATH)) {
    console.error(`Missing source dictionary: ${CORE_PATH}`);
    process.exit(1);
  }

  const version = readExtensionVersion();
  const rawText = fs.readFileSync(CORE_PATH, 'utf-8');
  const parsed = JSON.parse(rawText) as {
    schemaVersion?: string;
    dict?: Record<string, unknown>;
    words?: Record<string, unknown>;
    lemmas?: Record<string, string>;
  };

  const dictMap = parsed.dict || parsed.words || {};
  const lemmasMap = parsed.lemmas || {};

  const shardKeys: string[] = [];
  const shardWords: Record<string, Record<string, unknown>> = {};
  const shardLemmasAll: Record<string, Record<string, string>> = {};
  const shardResidualLemmas: Record<string, Record<string, string>> = {};

  for (let c = 97; c <= 122; c++) {
    const ch = String.fromCharCode(c);
    shardKeys.push(ch);
    shardWords[ch] = {};
    shardLemmasAll[ch] = {};
    shardResidualLemmas[ch] = {};
  }
  shardKeys.push('other');
  shardWords.other = {};
  shardLemmasAll.other = {};
  shardResidualLemmas.other = {};

  let totalWords = 0;
  for (const [word, entry] of Object.entries(dictMap)) {
    const key = word.trim().toLowerCase();
    if (!key) continue;
    const sk = getShardKeyForWord(key);
    shardWords[sk][key] = compactDictRow(entry);
    totalWords++;
  }

  let totalLemmas = 0;
  for (const [inflected, canonical] of Object.entries(lemmasMap)) {
    const inf = inflected.trim().toLowerCase();
    const can = String(canonical || '').trim().toLowerCase();
    if (!inf || !can) continue;
    const sk = getShardKeyForWord(inf);
    shardLemmasAll[sk][inf] = can;
    totalLemmas++;
  }

  // Deduplicate lemmas strictly against same-shard exchange expansion so single-shard cold start
  // AND full IDB hydration reconstruct 100.000% of all 58,153 lemmas with zero loss.
  let residualLemmasCount = 0;
  for (const sk of shardKeys) {
    const derived = expandExchangeLemmas(shardWords[sk]);
    for (const [inf, can] of Object.entries(shardLemmasAll[sk])) {
      if (derived[inf] !== can) {
        shardResidualLemmas[sk][inf] = can;
        residualLemmasCount++;
      }
    }

    // Self-verify 100% lossless round-trip for every lemma in this shard
    const verified = expandExchangeLemmas(shardWords[sk], shardResidualLemmas[sk]);
    for (const [inf, can] of Object.entries(shardLemmasAll[sk])) {
      if (verified[inf] !== can) {
        throw new Error(`Lemma lossless verification failed on shard "${sk}": ${inf} -> expected ${can}, got ${verified[inf]}`);
      }
    }
  }

  // Include schema tag in content hash so upgraded extensions re-hydrate IDB cleanly
  const contentHash = crypto
    .createHash('sha256')
    .update(`lumina-shards-v3:${rawText}`, 'utf-8')
    .digest('hex')
    .slice(0, 16);

  fs.mkdirSync(SHARDS_DIR, { recursive: true });

  // Remove stale uncompressed legacy shard JSONs (a.json..z.json, other.json)
  for (const sk of shardKeys) {
    const legacyPath = path.join(SHARDS_DIR, `${sk}.json`);
    if (fs.existsSync(legacyPath)) {
      fs.unlinkSync(legacyPath);
    }
  }

  const shardStats: Record<
    string,
    { file: string; words: number; residualLemmas: number; rawBytes: number; gzBytes: number }
  > = {};
  let totalRawBytes = 0;
  let totalGzBytes = 0;

  for (const sk of shardKeys) {
    const payloadStr = JSON.stringify({
      shard: sk,
      hash: contentHash,
      words: shardWords[sk],
      lemmas: shardResidualLemmas[sk],
    });
    const payloadBuf = Buffer.from(payloadStr, 'utf-8');
    const gzBuf = zlib.gzipSync(payloadBuf, { level: 9 });
    const fileName = `${sk}.json.gz`;
    fs.writeFileSync(path.join(SHARDS_DIR, fileName), gzBuf);
    totalRawBytes += payloadBuf.length;
    totalGzBytes += gzBuf.length;
    shardStats[sk] = {
      file: fileName,
      words: Object.keys(shardWords[sk]).length,
      residualLemmas: Object.keys(shardResidualLemmas[sk]).length,
      rawBytes: payloadBuf.length,
      gzBytes: gzBuf.length,
    };
  }

  const manifest = {
    schemaVersion: 'lumina-shards-v3',
    version,
    encoding: 'gzip',
    dictHash: contentHash,
    totalWords,
    totalLemmas,
    residualLemmas: residualLemmasCount,
    shardCount: shardKeys.length,
    totalRawBytes,
    totalGzBytes,
    shards: shardStats,
  };
  fs.writeFileSync(path.join(SHARDS_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8');

  console.log(
    `[build-dict-shards] Built ${shardKeys.length} gzip shards (${totalWords} words, ${totalLemmas} lemmas -> ${residualLemmasCount} residual, raw=${(totalRawBytes / 1024 / 1024).toFixed(2)} MB, gz=${(totalGzBytes / 1024 / 1024).toFixed(2)} MB, hash=${contentHash})`,
  );

  compactWordbooksFileIfPresent();
}

main();
