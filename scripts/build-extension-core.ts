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
      js: '// Lumina Translate v2.1.10 — Compiled Shared Core (FSRS, Lemma, 2-Column PDF, SSE, IndexedDB v2, Markdown/LaTeX, Offline Export)\n// Auto-generated from src/shared/* via `npm run build:core`',
    },
  });

  syncKatexVendor();
  console.log(`[build-extension-core] Bundled ${outfile}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
