/**
 * Lumina Translate v2.1 — Shared TypeScript Core -> Chrome Extension Runtime Bundler
 * Compiles `src/shared/coreBundleEntry.ts` into `chrome-extension/lumina-core.js` (zero external deps).
 */

import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

function syncKatexVendor() {
  const srcDir = path.resolve(process.cwd(), 'node_modules/katex/dist');
  const destDir = path.resolve(process.cwd(), 'chrome-extension/vendor/katex');
  const destFontsDir = path.join(destDir, 'fonts');
  fs.mkdirSync(destFontsDir, { recursive: true });

  fs.copyFileSync(path.join(srcDir, 'katex.min.js'), path.join(destDir, 'katex.min.js'));
  fs.copyFileSync(path.join(srcDir, 'katex.min.css'), path.join(destDir, 'katex.min.css'));

  const srcFontsDir = path.join(srcDir, 'fonts');
  const woff2Files = fs.readdirSync(srcFontsDir).filter((f) => f.endsWith('.woff2'));
  for (const fontFile of woff2Files) {
    fs.copyFileSync(path.join(srcFontsDir, fontFile), path.join(destFontsDir, fontFile));
  }
  console.log(`[build-extension-core] Synced KaTeX vendor bundle (${woff2Files.length} woff2 fonts) -> ${destDir}`);
}

function syncPdfJsVendor() {
  const pdfRoot = path.resolve(process.cwd(), 'node_modules/pdfjs-dist');
  const legacyBuild = path.join(pdfRoot, 'legacy/build');
  const destVendor = path.resolve(process.cwd(), 'chrome-extension/vendor');
  fs.mkdirSync(destVendor, { recursive: true });

  fs.copyFileSync(path.join(legacyBuild, 'pdf.min.mjs'), path.join(destVendor, 'pdf.min.mjs'));
  fs.copyFileSync(path.join(legacyBuild, 'pdf.worker.min.mjs'), path.join(destVendor, 'pdf.worker.min.mjs'));

  const cmapsSrc = path.join(pdfRoot, 'cmaps');
  const cmapsDest = path.join(destVendor, 'pdfjs/cmaps');
  fs.mkdirSync(cmapsDest, { recursive: true });
  const cmapFiles = fs.readdirSync(cmapsSrc).filter((f) => f.endsWith('.bcmap'));
  for (const file of cmapFiles) {
    fs.copyFileSync(path.join(cmapsSrc, file), path.join(cmapsDest, file));
  }

  const fontsSrc = path.join(pdfRoot, 'standard_fonts');
  const fontsDest = path.join(destVendor, 'pdfjs/standard_fonts');
  fs.mkdirSync(fontsDest, { recursive: true });
  const fontFiles = fs.readdirSync(fontsSrc).filter((f) => fs.statSync(path.join(fontsSrc, f)).isFile());
  for (const file of fontFiles) {
    fs.copyFileSync(path.join(fontsSrc, file), path.join(fontsDest, file));
  }

  console.log(
    `[build-extension-core] Synced PDF.js legacy bundle (${cmapFiles.length} cmaps, ${fontFiles.length} standard fonts) -> ${destVendor}`,
  );
}

async function main() {
  const entry = path.resolve(process.cwd(), 'src/shared/coreBundleEntry.ts');
  const outfile = path.resolve(process.cwd(), 'chrome-extension/lumina-core.js');

  await esbuild.build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: 'iife',
    target: ['es2022', 'chrome116'],
    minify: false,
    charset: 'utf8',
    banner: {
      js: '// Lumina Translate v2.1.19 — Compiled Shared Core (FSRS, Lemma, 2-Column PDF, SSE, IndexedDB v2, Markdown/LaTeX, Offline Export, Ear-Training)\n// Auto-generated from src/shared/* via `npm run build:core`',
    },
  });

  syncKatexVendor();
  syncPdfJsVendor();
  console.log(`[build-extension-core] Bundled ${outfile}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
