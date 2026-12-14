/**
 * Lumina Translate v2.1 — Shared Core Bundle Entry
 * Bundled via esbuild to `chrome-extension/lumina-core.js` so Background SW, Content Script,
 * Vocab Workbench, Document Reader, Popup, and Options share the exact same tested TypeScript
 * FSRS, Lemmatizer, 2-Column PDF Parser, SSE Streaming Parser, and IndexedDB v2 DAO.
 */

import * as fsrs from './fsrs/index';
import * as lemma from './lemma/index';
import * as pdfLayout from './pdf/columnLayout';
import * as streaming from './streaming/sseParser';
import * as db from './db/luminaDb';
import * as markdown from './markdown/index';
import * as exporter from './export/index';
import * as earTraining from './earTraining/index';
import * as lookupHistory from './lookupHistory';
import * as defaultFavorite from './defaultFavorite';

export const LuminaCore = {
  version: '2.1.19',
  fsrs,
  lemma,
  pdfLayout,
  streaming,
  db,
  markdown,
  exporter,
  earTraining,
  lookupHistory,
  defaultFavorite,
};

if (typeof globalThis !== 'undefined') {
  (globalThis as Record<string, unknown>).LuminaCore = LuminaCore;
}
