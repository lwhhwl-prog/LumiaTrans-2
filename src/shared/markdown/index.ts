/**
 * Lumina Translate — Shared Markdown & LaTeX Formula Parser, Translator Protector & Inline AST Tokenizer
 * Used identically by Web Studio (DocumentReader.tsx) and Chrome Extension (doc-parser.js / reader.js).
 * 100% pure TypeScript with zero HTML string injection on user markdown.
 */

export type DocBlockKind =
  | 'heading'
  | 'paragraph'
  | 'math'
  | 'code'
  | 'blockquote'
  | 'list-item'
  | 'table'
  | 'hr';

export type TableAlign = 'left' | 'center' | 'right';

export interface MarkdownBlock {
  kind: DocBlockKind;
  text: string;
  headingLevel?: number;
  mathLatex?: string;
  /** Template with __LM0__, __LM1__ placeholders inside \text{...} for translating prose-labeled formulas */
  mathTemplate?: string;
  /** Extracted translatable natural-language labels inside \text{...} for display math blocks */
  mathLabels?: string[];
  codeLang?: string;
  listMarker?: string;
  listDepth?: number;
  tableRows?: string[][];
  tableAligns?: TableAlign[];
  tableHasHeader?: boolean;
  skipTranslation?: boolean;
}

export type InlineToken =
  | { type: 'text'; text: string }
  | { type: 'math'; latex: string; display: boolean }
  | { type: 'code'; text: string }
  | { type: 'strong'; children: InlineToken[] }
  | { type: 'em'; children: InlineToken[] }
  | { type: 'del'; children: InlineToken[] }
  | { type: 'link'; href: string; children: InlineToken[] };

export interface ProtectedTranslationText {
  protectedText: string;
  placeholders: Array<{ token: string; original: string }>;
  isPureProtected: boolean;
}

const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc',
  'fig', 'eq', 'al', 'no', 'vol', 'ch', 'sec', 'inc', 'ltd', 'co',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'e.g', 'i.e', 'u.s', 'u.k', 'a.m', 'p.m', 'ph.d', 'cf', 'approx', 'ref',
]);

const MATH_OPERATORS_NO_TRANSLATE = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'log', 'ln', 'exp', 'lim', 'sup', 'inf', 'max', 'min',
  'arg', 'argmax', 'argmin', 'det', 'dim', 'gcd', 'lcm', 'mod', 'deg', 'ker',
  'hom', 'pr', 'var', 'cov', 'corr', 'std', 'mse', 'mae', 'rmse', 'kl', 'ce',
  'softmax', 'sigmoid', 'relu', 'gelu', 'tanh', 'norm', 'tr', 'diag', 'rank',
  'sign', 'sgn', 're', 'im', 'const', 'subject to', 's.t.', 'st', 'if', 'else',
  'for', 'and', 'or', 'where', 'otherwise',
]);

export function isMarkdownFileName(fileName: string): boolean {
  return /\.(md|markdown|mdx|mkd)$/i.test(String(fileName || '').trim());
}

/**
 * Heuristic check so pasted or .txt documents containing Markdown headings, tables,
 * or LaTeX formulas ($$...$$ / \[...\]) automatically get rich Markdown & formula rendering.
 */
export function looksLikeMarkdownOrMath(text: string): boolean {
  const sample = String(text || '').slice(0, 12000);
  if (/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\begin\{(?:equation|align|aligned|gather|cases)\*?\}/.test(sample)) {
    return true;
  }
  let score = 0;
  if (/^#{1,6}\s+\S/m.test(sample)) score += 2;
  if (/^```/m.test(sample)) score += 2;
  if (/^\|.+\|\s*\n\|\s*:?-{3,}:?\s*\|/m.test(sample)) score += 2;
  if (/\*\*[^*\n]{2,80}\*\*/.test(sample)) score += 1;
  if (/^\s*[-*+]\s+\S/m.test(sample)) score += 1;
  if (/(?:^|[^\w\\])\$(?!\s)([^$\n]{2,120})(?<!\s)\$(?!\d)/.test(sample)) score += 1;
  return score >= 2;
}

/**
 * Normalizes math-mode Unicode operators outside \text{...} into standard LaTeX commands
 * while preserving CJK/Latin text inside \text{...} verbatim.
 */
export function normalizeLatexForKatex(rawLatex: string): string {
  const src = String(rawLatex || '').trim();
  if (!src) return '';

  const textCmdRe = /\\(?:text|textbf|textit|textrm|textsf|texttt|mbox|hbox)\s*\{/;
  let out = '';
  let i = 0;

  while (i < src.length) {
    if (src[i] === '\\') {
      const rest = src.slice(i);
      const m = rest.match(textCmdRe);
      if (m && m.index === 0) {
        // Copy command + balanced {...} verbatim so CJK text and punctuation stay untouched
        const openBraceIdx = i + m[0].length - 1;
        let depth = 0;
        let j = openBraceIdx;
        while (j < src.length) {
          if (src[j] === '\\' && j + 1 < src.length) {
            j += 2;
            continue;
          }
          if (src[j] === '{') depth++;
          else if (src[j] === '}') {
            depth--;
            if (depth === 0) {
              j++;
              break;
            }
          }
          j++;
        }
        out += src.slice(i, j);
        i = j;
        continue;
      }
      // Copy escaped command or character intact
      if (i + 1 < src.length) {
        out += src[i] + src[i + 1];
        i += 2;
        continue;
      }
    }

    const ch = src[i];
    if (ch === '×') out += ' \\times ';
    else if (ch === '÷') out += ' \\div ';
    else if (ch === '≤') out += ' \\le ';
    else if (ch === '≥') out += ' \\ge ';
    else if (ch === '≠') out += ' \\ne ';
    else if (ch === '±') out += ' \\pm ';
    else if (ch === '≈') out += ' \\approx ';
    else if (ch === '∞') out += ' \\infty ';
    else if (ch === '·') out += ' \\cdot ';
    else if (ch === '→') out += ' \\to ';
    else if (ch === '←') out += ' \\leftarrow ';
    else if (ch === '⇒') out += ' \\Rightarrow ';
    else if (ch === '⇔') out += ' \\Leftrightarrow ';
    else out += ch;
    i++;
  }

  return out;
}

/**
 * Escapes characters that have special meaning inside LaTeX \text{...}.
 */
export function escapeLatexText(raw: string): string {
  return String(raw || '')
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([#$%&_{}])/g, '\\$1')
    .replace(/\^/g, '\\textasciicircum{}')
    .replace(/~/g, '\\textasciitilde{}');
}

function isTranslatableMathLabel(label: string): boolean {
  const clean = label.trim();
  if (!clean) return false;
  // Any CJK characters inside \text{...} should be translated for bilingual clarity
  if (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(clean)) return true;
  // Purely symbolic/punctuation/numbers/short abbreviations (like "(TTM)", "(L1+L2)", "W2T") do not need translation
  const stripped = clean.replace(/[^A-Za-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!stripped || stripped.length < 3) return false;
  const words = stripped.split(' ').filter(Boolean);
  // Skip short all-caps acronyms like TTM, W2T, AI, GPU
  if (words.every((w) => w.length <= 4 && w === w.toUpperCase())) return false;
  if (MATH_OPERATORS_NO_TRANSLATE.has(stripped.toLowerCase())) return false;
  return words.some((w) => w.length >= 3 && /[a-z]/.test(w));
}

/**
 * Scans a display LaTeX formula for natural-language labels inside \text{...}.
 * If found, returns a template with __LM0__, __LM1__ placeholders and the extracted labels
 * so only natural language is translated while LaTeX structure stays 100% lossless.
 */
export function buildTranslatableMathPlan(latex: string): {
  template: string;
  labels: string[];
} | null {
  const src = String(latex || '').trim();
  if (!src) return null;

  const textCmdRe = /\\(?:text|textbf|textit|textrm|textsf|mbox)\s*\{/;
  let out = '';
  let i = 0;
  const labels: string[] = [];

  while (i < src.length) {
    if (src[i] === '\\') {
      const rest = src.slice(i);
      const m = rest.match(textCmdRe);
      if (m && m.index === 0) {
        const prefix = m[0]; // e.g. "\text{"
        const openBraceIdx = i + prefix.length - 1;
        let depth = 0;
        let j = openBraceIdx;
        while (j < src.length) {
          if (src[j] === '\\' && j + 1 < src.length) {
            j += 2;
            continue;
          }
          if (src[j] === '{') depth++;
          else if (src[j] === '}') {
            depth--;
            if (depth === 0) break;
          }
          j++;
        }
        if (depth === 0 && j < src.length && src[j] === '}') {
          const inner = src.slice(openBraceIdx + 1, j);
          if (isTranslatableMathLabel(inner)) {
            const idx = labels.length;
            labels.push(inner.trim());
            out += `${prefix}__LM${idx}__}`;
          } else {
            out += src.slice(i, j + 1);
          }
          i = j + 1;
          continue;
        }
      }
    }
    out += src[i];
    i++;
  }

  return labels.length > 0 ? { template: out, labels } : null;
}

/**
 * Reconstructs a translated display LaTeX formula by safely substituting translated labels
 * back into `mathTemplate`. Falls back to original labels for any untranslated slots.
 */
export function reassembleTranslatedMath(
  template: string,
  originalLabels: string[],
  translatedLabels: Array<string | undefined>,
): string {
  return template.replace(/__LM(\d+)__/g, (_match, numStr: string) => {
    const idx = Number(numStr);
    const chosen = translatedLabels[idx]?.trim() || originalLabels[idx] || '';
    return escapeLatexText(chosen);
  });
}

function isTableSeparatorLine(line: string): TableAlign[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return null;
  let core = trimmed;
  if (core.startsWith('|')) core = core.slice(1);
  if (core.endsWith('|')) core = core.slice(0, -1);
  const parts = core.split('|').map((c) => c.trim());
  if (parts.length === 0) return null;
  const aligns: TableAlign[] = [];
  for (const part of parts) {
    if (!/^:?-{2,}:?$/.test(part)) return null;
    const left = part.startsWith(':');
    const right = part.endsWith(':');
    if (left && right) aligns.push('center');
    else if (right) aligns.push('right');
    else aligns.push('left');
  }
  return aligns;
}

function splitTableRow(line: string): string[] {
  let core = line.trim();
  if (core.startsWith('|')) core = core.slice(1);
  if (core.endsWith('|') && !core.endsWith('\\|')) core = core.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  let inCode = false;
  let inMath = false;
  for (let i = 0; i < core.length; i++) {
    const ch = core[i];
    if (ch === '\\' && i + 1 < core.length) {
      if (core[i + 1] === '|') {
        cur += '|';
        i++;
        continue;
      }
      cur += ch + core[i + 1];
      i++;
      continue;
    }
    if (ch === '`') inCode = !inCode;
    else if (ch === '$' && !inCode) inMath = !inMath;
    if (ch === '|' && !inCode && !inMath) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function joinSoftLines(lines: string[]): string {
  return lines.reduce((acc, rawLine) => {
    const line = rawLine.trim();
    if (!line) return acc;
    if (!acc) return line;
    if (acc.endsWith('-') && /^[a-z]/.test(line)) return acc.slice(0, -1) + line;
    const cjkJoin = /[\u4e00-\u9fff]$/.test(acc) && /^[\u4e00-\u9fff]/.test(line);
    return cjkJoin ? `${acc}${line}` : `${acc} ${line}`;
  }, '');
}

const MATH_ENV_NAMES = 'equation|equation\\*|align|align\\*|aligned|gather|gather\\*|multline|multline\\*|cases';

function isBlockStartLine(lines: string[], idx: number): boolean {
  const raw = lines[idx] ?? '';
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (/^#{1,6}\s+/.test(trimmed)) return true;
  if (/^(?:`{3,}|~{3,})/.test(trimmed)) return true;
  if (/^\$\$/.test(trimmed)) return true;
  if (/^\\\[/.test(trimmed)) return true;
  if (new RegExp(`^\\\\begin\\{(?:${MATH_ENV_NAMES})\\}`).test(trimmed)) return true;
  if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) return true;
  if (/^>\s?/.test(trimmed)) return true;
  if (/^\s*(?:[-*+•]|\d+[.)、])\s+/.test(raw)) return true;
  if (trimmed.includes('|') && idx + 1 < lines.length && isTableSeparatorLine(lines[idx + 1])) return true;
  return false;
}

/**
 * Parses a Markdown document into rich structural blocks preserving headings, display math,
 * fenced code, tables, blockquotes, lists, horizontal rules, and prose paragraphs.
 */
export function parseMarkdownBlocks(rawText: string): MarkdownBlock[] {
  let normalized = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // Strip leading YAML frontmatter if present
  if (/^---\n[\s\S]*?\n---(?:\n|$)/.test(normalized)) {
    normalized = normalized.replace(/^---\n[\s\S]*?\n---(?:\n|$)/, '');
  }

  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // 1. Fenced code block (``` or ~~~)
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})\s*([A-Za-z0-9_+-]*)/);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0];
      const fenceLen = fenceMatch[1].length;
      const codeLang = fenceMatch[2] || '';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length) {
        const closeMatch = lines[i].trim().match(new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`));
        if (closeMatch) {
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      blocks.push({
        kind: 'code',
        codeLang,
        text: codeLines.join('\n'),
        skipTranslation: true,
      });
      continue;
    }

    // 2. Display math block: $$ ... $$ (single-line or multi-line)
    if (trimmed.startsWith('$$')) {
      const afterOpen = trimmed.slice(2);
      let latex = '';
      const closeIdx = afterOpen.lastIndexOf('$$');
      if (closeIdx >= 0 && afterOpen.slice(closeIdx + 2).trim() === '') {
        latex = afterOpen.slice(0, closeIdx).trim();
        i++;
      } else {
        const mathLines: string[] = [];
        if (afterOpen.trim()) mathLines.push(afterOpen);
        i++;
        while (i < lines.length) {
          const t = lines[i].trim();
          if (t.endsWith('$$')) {
            const beforeClose = t.slice(0, -2).trim();
            if (beforeClose) mathLines.push(beforeClose);
            i++;
            break;
          }
          mathLines.push(lines[i]);
          i++;
        }
        latex = mathLines.join('\n').trim();
      }
      if (latex) {
        const plan = buildTranslatableMathPlan(latex);
        blocks.push({
          kind: 'math',
          text: latex,
          mathLatex: latex,
          mathTemplate: plan?.template,
          mathLabels: plan?.labels,
          skipTranslation: !plan,
        });
      }
      continue;
    }

    // 3. Display math block: \[ ... \] (single-line or multi-line)
    if (trimmed.startsWith('\\[')) {
      const afterOpen = trimmed.slice(2);
      let latex = '';
      if (afterOpen.endsWith('\\]')) {
        latex = afterOpen.slice(0, -2).trim();
        i++;
      } else {
        const mathLines: string[] = [];
        if (afterOpen.trim()) mathLines.push(afterOpen);
        i++;
        while (i < lines.length) {
          const t = lines[i].trim();
          if (t.endsWith('\\]')) {
            const beforeClose = t.slice(0, -2).trim();
            if (beforeClose) mathLines.push(beforeClose);
            i++;
            break;
          }
          mathLines.push(lines[i]);
          i++;
        }
        latex = mathLines.join('\n').trim();
      }
      if (latex) {
        const plan = buildTranslatableMathPlan(latex);
        blocks.push({
          kind: 'math',
          text: latex,
          mathLatex: latex,
          mathTemplate: plan?.template,
          mathLabels: plan?.labels,
          skipTranslation: !plan,
        });
      }
      continue;
    }

    // 4. Display math LaTeX environment: \begin{align|equation|...} ... \end{...}
    const envStart = trimmed.match(new RegExp(`^\\\\begin\\{(${MATH_ENV_NAMES})\\}`));
    if (envStart) {
      const envName = envStart[1];
      const endTag = `\\end{${envName}}`;
      const envLines: string[] = [rawLine];
      i++;
      if (!trimmed.includes(endTag)) {
        while (i < lines.length) {
          envLines.push(lines[i]);
          if (lines[i].includes(endTag)) {
            i++;
            break;
          }
          i++;
        }
      }
      const latex = envLines.join('\n').trim();
      const plan = buildTranslatableMathPlan(latex);
      blocks.push({
        kind: 'math',
        text: latex,
        mathLatex: latex,
        mathTemplate: plan?.template,
        mathLabels: plan?.labels,
        skipTranslation: !plan,
      });
      continue;
    }

    // 5. Horizontal rule (---, ***, ___)
    if (/^(?:-\s*){3,}$|^(?:\*\s*){3,}$|^(?:_\s*){3,}$/.test(trimmed)) {
      blocks.push({ kind: 'hr', text: '---', skipTranslation: true });
      i++;
      continue;
    }

    // 6. Heading (# .. ######)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      blocks.push({
        kind: 'heading',
        headingLevel: headingMatch[1].length,
        text: headingMatch[2].trim(),
      });
      i++;
      continue;
    }

    // 7. Markdown table
    if (trimmed.includes('|') && i + 1 < lines.length) {
      const aligns = isTableSeparatorLine(lines[i + 1]);
      if (aligns) {
        const headerCells = splitTableRow(rawLine);
        const colCount = Math.max(headerCells.length, aligns.length);
        const padRow = (row: string[]) => {
          const out = row.slice(0, colCount);
          while (out.length < colCount) out.push('');
          return out;
        };
        const tableRows: string[][] = [padRow(headerCells)];
        i += 2;
        while (i < lines.length) {
          const rowLine = lines[i].trim();
          if (!rowLine || !rowLine.includes('|')) break;
          tableRows.push(padRow(splitTableRow(rowLine)));
          i++;
        }
        blocks.push({
          kind: 'table',
          tableRows,
          tableAligns: aligns,
          tableHasHeader: true,
          text: tableRows.map((r) => r.join(' | ')).join('\n'),
        });
        continue;
      }
    }

    // 8. Blockquote (> ...)
    if (/^>\s?/.test(trimmed)) {
      const qLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        const inner = lines[i].replace(/^\s*>\s?/, '').trim();
        if (inner) qLines.push(inner);
        i++;
      }
      const qText = joinSoftLines(qLines);
      if (qText) {
        blocks.push({ kind: 'blockquote', text: qText });
      }
      continue;
    }

    // 9. List item (-, *, +, •, 1., 1), 1、, task lists - [ ] / - [x])
    const listMatch = rawLine.match(/^(\s*)(?:([-*+•])|(\d+[.)、]))\s+(?:\[([ xX])\]\s+)?(.*)$/);
    if (listMatch) {
      const indentLen = listMatch[1].replace(/\t/g, '  ').length;
      const listDepth = Math.min(3, Math.floor(indentLen / 2));
      const checkState = listMatch[4];
      const listMarker = checkState
        ? checkState.toLowerCase() === 'x'
          ? '☑'
          : '☐'
        : listMatch[3] || '•';
      const itemLines: string[] = [listMatch[5].trim()];
      i++;
      // Merge indented soft-wrapped continuation lines belonging to this list item
      while (i < lines.length) {
        const nextRaw = lines[i];
        if (!nextRaw.trim() || isBlockStartLine(lines, i)) break;
        itemLines.push(nextRaw.trim());
        i++;
      }
      const itemText = joinSoftLines(itemLines);
      if (itemText) {
        blocks.push({
          kind: 'list-item',
          listMarker,
          listDepth,
          text: itemText,
        });
      }
      continue;
    }

    // 10. Regular paragraph (stops cleanly before any block syntax)
    const pLines: string[] = [trimmed];
    i++;
    while (i < lines.length && !isBlockStartLine(lines, i)) {
      pLines.push(lines[i].trim());
      i++;
    }
    const pText = joinSoftLines(pLines);
    if (pText) {
      blocks.push({ kind: 'paragraph', text: pText });
    }
  }

  return blocks;
}

/**
 * Finds protected character ranges (inline math $...$, \(...\), inline code `...`, markdown links)
 * so sentence splitting never cuts through a formula, code snippet, or URL.
 */
function findProtectedSpans(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  const len = text.length;
  let i = 0;

  while (i < len) {
    // Inline code `...`
    if (text[i] === '`') {
      let ticks = 1;
      while (i + ticks < len && text[i + ticks] === '`') ticks++;
      const delim = '`'.repeat(ticks);
      const end = text.indexOf(delim, i + ticks);
      if (end !== -1) {
        spans.push([i, end + ticks]);
        i = end + ticks;
        continue;
      }
    }

    // Display math $$...$$ inline
    if (text[i] === '$' && text[i + 1] === '$') {
      const end = text.indexOf('$$', i + 2);
      if (end !== -1) {
        spans.push([i, end + 2]);
        i = end + 2;
        continue;
      }
    }

    // Inline math $...$
    if (text[i] === '$' && (i === 0 || text[i - 1] !== '\\') && text[i + 1] !== '$') {
      let j = i + 1;
      while (j < len) {
        if (text[j] === '\\') {
          j += 2;
          continue;
        }
        if (text[j] === '$') break;
        j++;
      }
      if (j < len && text[j] === '$' && j > i + 1) {
        spans.push([i, j + 1]);
        i = j + 1;
        continue;
      }
    }

    // Inline math \(...\) or \[...\]
    if (text[i] === '\\' && (text[i + 1] === '(' || text[i + 1] === '[')) {
      const close = text[i + 1] === '(' ? '\\)' : '\\]';
      const end = text.indexOf(close, i + 2);
      if (end !== -1) {
        spans.push([i, end + 2]);
        i = end + 2;
        continue;
      }
    }

    // Markdown link [label](url)
    if (text[i] === '[') {
      const closeBracket = text.indexOf('](', i + 1);
      if (closeBracket !== -1) {
        const closeParen = text.indexOf(')', closeBracket + 2);
        if (closeParen !== -1 && closeParen - closeBracket < 300) {
          spans.push([i, closeParen + 1]);
          i = closeParen + 1;
          continue;
        }
      }
    }

    i++;
  }

  return spans;
}

function isInsideSpan(pos: number, spans: Array<[number, number]>): boolean {
  for (const [s, e] of spans) {
    if (pos >= s && pos < e) return true;
    if (s > pos) break;
  }
  return false;
}

/**
 * Math- and code-aware bilingual sentence splitter.
 */
export function splitMarkdownSentences(paragraphText: string): string[] {
  const clean = String(paragraphText || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= 24) return [clean];

  const spans = findProtectedSpans(clean);
  const results: string[] = [];
  let start = 0;
  const len = clean.length;

  for (let i = 0; i < len; i++) {
    if (isInsideSpan(i, spans)) continue;
    const ch = clean[i];
    const isCjkEnd = ch === '。' || ch === '！' || ch === '？' || ch === '；';
    const isAsciiEnd = ch === '.' || ch === '!' || ch === '?';
    if (!isCjkEnd && !isAsciiEnd) continue;

    let end = i + 1;
    while (end < len && !isInsideSpan(end, spans) && /[.!?。！？"'”’）)\]】》*]/.test(clean[end])) {
      end++;
    }

    if (isAsciiEnd) {
      if (ch === '.' && i > 0 && i + 1 < len && /\d/.test(clean[i - 1]) && /\d/.test(clean[i + 1])) {
        continue;
      }
      if (end < len && !/\s/.test(clean[end])) {
        continue;
      }
      if (ch === '.') {
        const before = clean.slice(start, i);
        const tokenMatch = before.match(/([A-Za-z]+(?:\.[A-Za-z]+)*)$/);
        if (tokenMatch) {
          const token = tokenMatch[1].toLowerCase();
          if (ABBREVIATIONS.has(token) || (token.length === 1 && /^[a-z]$/.test(token))) {
            continue;
          }
        }
      }
    }

    const piece = clean.slice(start, end).trim();
    if (piece) {
      if (piece.length < 4 && results.length > 0) {
        results[results.length - 1] = `${results[results.length - 1]} ${piece}`;
      } else {
        results.push(piece);
      }
    }
    start = end;
    while (start < len && /\s/.test(clean[start])) start++;
    i = start - 1;
  }

  if (start < len) {
    const tail = clean.slice(start).trim();
    if (tail) {
      if (tail.length < 4 && results.length > 0) {
        results[results.length - 1] = `${results[results.length - 1]} ${tail}`;
      } else {
        results.push(tail);
      }
    }
  }

  return results.length > 0 ? results : [clean];
}

/**
 * Replaces inline LaTeX math ($...$, \(...\), $$...$$) and inline code (`...`) with
 * translator-safe placeholders before calling translation engines, preventing syntax corruption.
 */
export function protectInlineMarkdown(text: string): ProtectedTranslationText {
  const src = String(text || '');
  const placeholders: Array<{ token: string; original: string }> = [];
  let out = '';
  let i = 0;

  while (i < src.length) {
    // Inline code `...`
    if (src[i] === '`') {
      let ticks = 1;
      while (i + ticks < src.length && src[i + ticks] === '`') ticks++;
      const delim = '`'.repeat(ticks);
      const end = src.indexOf(delim, i + ticks);
      if (end !== -1) {
        const original = src.slice(i, end + ticks);
        const token = `[[C${placeholders.length}]]`;
        placeholders.push({ token, original });
        out += token;
        i = end + ticks;
        continue;
      }
    }

    // Inline $$...$$
    if (src[i] === '$' && src[i + 1] === '$') {
      const end = src.indexOf('$$', i + 2);
      if (end !== -1) {
        const original = src.slice(i, end + 2);
        const token = `[[M${placeholders.length}]]`;
        placeholders.push({ token, original });
        out += token;
        i = end + 2;
        continue;
      }
    }

    // Inline $...$ (avoid matching currency like "$50 and $60" where spaces follow opening $)
    if (
      src[i] === '$' &&
      (i === 0 || src[i - 1] !== '\\') &&
      src[i + 1] !== '$' &&
      src[i + 1] !== ' ' &&
      src[i + 1] !== undefined
    ) {
      let j = i + 1;
      while (j < src.length) {
        if (src[j] === '\\') {
          j += 2;
          continue;
        }
        if (src[j] === '$') break;
        j++;
      }
      if (j < src.length && src[j] === '$' && j > i + 1 && src[j - 1] !== ' ') {
        const inner = src.slice(i + 1, j);
        // Heuristic: avoid treating "$50 to $100" as math if inner starts with digit and contains spaces + words
        const looksLikeCurrencyRange = /^\d+(?:[.,]\d+)?\s+[a-zA-Z]/.test(inner);
        if (!looksLikeCurrencyRange) {
          const original = src.slice(i, j + 1);
          const token = `[[M${placeholders.length}]]`;
          placeholders.push({ token, original });
          out += token;
          i = j + 1;
          continue;
        }
      }
    }

    // \(...\) or \[...\]
    if (src[i] === '\\' && (src[i + 1] === '(' || src[i + 1] === '[')) {
      const close = src[i + 1] === '(' ? '\\)' : '\\]';
      const end = src.indexOf(close, i + 2);
      if (end !== -1) {
        const original = src.slice(i, end + 2);
        const token = `[[M${placeholders.length}]]`;
        placeholders.push({ token, original });
        out += token;
        i = end + 2;
        continue;
      }
    }

    out += src[i];
    i++;
  }

  const stripped = out.replace(/\[\[[MC]\d+\]\]/g, '').replace(/[\s.,;:!?()[\]{}\-–—*/+=|<>]/g, '');
  return {
    protectedText: out,
    placeholders,
    isPureProtected: placeholders.length > 0 && stripped.length === 0,
  };
}

/**
 * Restores placeholders back to original inline math / code, tolerating whitespace or
 * fullwidth brackets that machine translation engines sometimes introduce.
 */
export function restoreInlineMarkdown(
  translated: string,
  placeholders: Array<{ token: string; original: string }>,
): string {
  if (!placeholders.length) return translated;
  return String(translated || '').replace(
    /(?:\[\s*\[|【\s*【?)\s*([MC])\s*(\d+)\s*(?:\]\s*\]|】\s*】?)/gi,
    (match, _kind: string, idxStr: string) => {
      const idx = Number(idxStr);
      return placeholders[idx] ? placeholders[idx].original : match;
    },
  );
}

function isSafeLinkHref(rawHref: string): string | null {
  const trimmed = String(rawHref || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Safe recursive inline Markdown + LaTeX math tokenizer.
 * Produces structured AST tokens (never raw HTML) for both React and vanilla DOM renderers.
 */
export function tokenizeInlineMarkdown(text: string, depth = 0): InlineToken[] {
  const src = String(text || '');
  if (!src) return [];
  if (depth > 4) return [{ type: 'text', text: src }];

  const tokens: InlineToken[] = [];
  let buf = '';
  let i = 0;

  const flushBuf = () => {
    if (buf) {
      tokens.push({ type: 'text', text: buf });
      buf = '';
    }
  };

  while (i < src.length) {
    // Escaped markdown punctuation (\*, \_, \$, \`)
    if (src[i] === '\\' && i + 1 < src.length && /[*_`~$[\]\\]/.test(src[i + 1])) {
      buf += src[i + 1];
      i += 2;
      continue;
    }

    // Inline code `...`
    if (src[i] === '`') {
      let ticks = 1;
      while (i + ticks < src.length && src[i + ticks] === '`') ticks++;
      const delim = '`'.repeat(ticks);
      const end = src.indexOf(delim, i + ticks);
      if (end !== -1) {
        flushBuf();
        tokens.push({ type: 'code', text: src.slice(i + ticks, end).trim() });
        i = end + ticks;
        continue;
      }
    }

    // Display math $$...$$ inside inline text
    if (src[i] === '$' && src[i + 1] === '$') {
      const end = src.indexOf('$$', i + 2);
      if (end !== -1) {
        const latex = src.slice(i + 2, end).trim();
        if (latex) {
          flushBuf();
          tokens.push({ type: 'math', latex, display: true });
          i = end + 2;
          continue;
        }
      }
    }

    // Inline math $...$
    if (src[i] === '$' && src[i + 1] !== '$' && src[i + 1] !== ' ' && src[i + 1] !== undefined) {
      let j = i + 1;
      while (j < src.length) {
        if (src[j] === '\\') {
          j += 2;
          continue;
        }
        if (src[j] === '$') break;
        j++;
      }
      if (j < src.length && src[j] === '$' && j > i + 1 && src[j - 1] !== ' ') {
        const latex = src.slice(i + 1, j).trim();
        const looksLikeCurrencyRange = /^\d+(?:[.,]\d+)?\s+[a-zA-Z]/.test(latex);
        if (latex && !looksLikeCurrencyRange) {
          flushBuf();
          tokens.push({ type: 'math', latex, display: false });
          i = j + 1;
          continue;
        }
      }
    }

    // Inline/Display math \(...\) or \[...\]
    if (src[i] === '\\' && (src[i + 1] === '(' || src[i + 1] === '[')) {
      const isDisp = src[i + 1] === '[';
      const close = isDisp ? '\\]' : '\\)';
      const end = src.indexOf(close, i + 2);
      if (end !== -1) {
        const latex = src.slice(i + 2, end).trim();
        if (latex) {
          flushBuf();
          tokens.push({ type: 'math', latex, display: isDisp });
          i = end + 2;
          continue;
        }
      }
    }

    // Bold **...** or __...__
    if ((src[i] === '*' && src[i + 1] === '*') || (src[i] === '_' && src[i + 1] === '_')) {
      const delim = src.slice(i, i + 2);
      const end = src.indexOf(delim, i + 2);
      if (end !== -1 && end > i + 2) {
        const inner = src.slice(i + 2, end);
        flushBuf();
        tokens.push({ type: 'strong', children: tokenizeInlineMarkdown(inner, depth + 1) });
        i = end + 2;
        continue;
      }
    }

    // Strikethrough ~~...~~
    if (src[i] === '~' && src[i + 1] === '~') {
      const end = src.indexOf('~~', i + 2);
      if (end !== -1 && end > i + 2) {
        flushBuf();
        tokens.push({ type: 'del', children: tokenizeInlineMarkdown(src.slice(i + 2, end), depth + 1) });
        i = end + 2;
        continue;
      }
    }

    // Italic *...* (require non-space after opening * and non-space before closing *)
    if (src[i] === '*' && src[i + 1] !== '*' && src[i + 1] !== ' ' && src[i + 1] !== undefined) {
      let end = -1;
      for (let j = i + 1; j < src.length; j++) {
        if (src[j] === '\\') {
          j++;
          continue;
        }
        if (src[j] === '*' && src[j - 1] !== ' ' && src[j + 1] !== '*') {
          end = j;
          break;
        }
      }
      if (end !== -1 && end > i + 1) {
        flushBuf();
        tokens.push({ type: 'em', children: tokenizeInlineMarkdown(src.slice(i + 1, end), depth + 1) });
        i = end + 1;
        continue;
      }
    }

    // Link [label](url)
    if (src[i] === '[') {
      const mid = src.indexOf('](', i + 1);
      if (mid !== -1) {
        const end = src.indexOf(')', mid + 2);
        if (end !== -1) {
          const label = src.slice(i + 1, mid);
          const safeHref = isSafeLinkHref(src.slice(mid + 2, end));
          if (label && safeHref) {
            flushBuf();
            tokens.push({
              type: 'link',
              href: safeHref,
              children: tokenizeInlineMarkdown(label, depth + 1),
            });
            i = end + 1;
            continue;
          }
        }
      }
    }

    buf += src[i];
    i++;
  }

  flushBuf();
  return tokens;
}
