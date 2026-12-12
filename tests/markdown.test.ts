import { describe, it, expect } from 'vitest';
import katex from 'katex';
import {
  parseMarkdownBlocks,
  buildTranslatableMathPlan,
  reassembleTranslatedMath,
  normalizeLatexForKatex,
  splitMarkdownSentences,
  protectInlineMarkdown,
  restoreInlineMarkdown,
  tokenizeInlineMarkdown,
  isMarkdownFileName,
  looksLikeMarkdownOrMath,
} from '../src/shared/markdown';

const SAMPLE_W2T_DOC = `# 算力商业转化率方法论与包装方案

---

### 方案一：强调商业结果与 Token 产出（最推荐给头部互联网大厂及 AI 独角兽）

**指标名称：Token 商业转化率 (Watts-to-Tokens Ratio, W2T)**

$$\\text{Token 商业转化率 (W2T)} = \\frac{\\text{有效智算产出}_{\\text{(吞吐 × 并发 × 可靠性)}}}{\\text{时空与能源消耗}_{\\text{(TTM 周期 × L1+L2 能耗)}}}$$

* **分子包装（效能层）：** 重点强调在同等算力下，能够支撑的峰值并发与长稳不掉线的有效产出。
* **分母包装（成本层）：** 将交付周期（TTM）转化为“资金与机会时间成本”。

---

### 方案二：强调全生命周期投资回报（适合政企、央国企、金融及运营商客户）

**指标名称：算力价值转化率 (Compute Value Yield, CVY)**

$$\\text{算力价值转化率} = \\frac{\\text{有效业务吞吐}_{\\text{(性能 × 可靠性)}}}{\\text{交付折旧}_{\\text{(TTM)}} × \\text{能源底座}_{\\text{(L1+L2)}}}$$

---

### 方案三：极简高管视角的“北极星指标”（适合写在 PPT 首页或高层汇报）

$$\\text{AI-CR (算力转化率)} = \\frac{\\text{业务承载力}_{\\text{(吞吐/并发)}} × \\text{系统韧性}_{\\text{(可靠性)}}}{\\text{交付周期}_{\\text{(TTM)}} × \\text{全栈能耗}_{\\text{(L1+L2)}}}$$

| 原始技术指标 | 推荐商业升级词汇 |
| :--- | :--- |
| 吞吐 / 并发 | 有效业务承载力 / 峰值创收吞吐 |
| TTM 周期 | 交付时间折旧 / 商机抢占窗口 |
| L1+L2 能耗 | 全栈绿色能源底座 / 瓦特成本 |
`;

describe('Markdown & LaTeX Formula Parser and Translator Pipeline', () => {
  it('detects Markdown filenames and Markdown/LaTeX content accurately', () => {
    expect(isMarkdownFileName('算力商业转化率包装方案.md')).toBe(true);
    expect(isMarkdownFileName('notes.markdown')).toBe(true);
    expect(isMarkdownFileName('paper.mdx')).toBe(true);
    expect(isMarkdownFileName('plain.txt')).toBe(false);
    expect(looksLikeMarkdownOrMath(SAMPLE_W2T_DOC)).toBe(true);
    expect(looksLikeMarkdownOrMath('Just a plain sentence with no markup.')).toBe(false);
  });

  it('parses headings, horizontal rules, display formulas, bullet lists, and tables cleanly', () => {
    const blocks = parseMarkdownBlocks(SAMPLE_W2T_DOC);
    const kinds = blocks.map((b) => b.kind);

    expect(kinds.filter((k) => k === 'heading')).toHaveLength(4);
    expect(kinds.filter((k) => k === 'hr')).toHaveLength(3);
    expect(kinds.filter((k) => k === 'math')).toHaveLength(3);
    expect(kinds.filter((k) => k === 'list-item')).toHaveLength(2);
    expect(kinds.filter((k) => k === 'table')).toHaveLength(1);

    const h1 = blocks.find((b) => b.kind === 'heading');
    expect(h1?.headingLevel).toBe(1);
    expect(h1?.text).toBe('算力商业转化率方法论与包装方案');

    const table = blocks.find((b) => b.kind === 'table');
    expect(table?.tableHasHeader).toBe(true);
    expect(table?.tableAligns).toEqual(['left', 'left']);
    expect(table?.tableRows).toHaveLength(4);
    expect(table?.tableRows?.[0]).toEqual(['原始技术指标', '推荐商业升级词汇']);
    expect(table?.tableRows?.[1]).toEqual(['吞吐 / 并发', '有效业务承载力 / 峰值创收吞吐']);
  });

  it('compiles all three real-world CJK + Unicode × formulas via KaTeX without error and translates \\text{} segments losslessly', () => {
    const blocks = parseMarkdownBlocks(SAMPLE_W2T_DOC);
    const mathBlocks = blocks.filter((b) => b.kind === 'math');
    expect(mathBlocks).toHaveLength(3);

    for (const block of mathBlocks) {
      const latex = block.mathLatex || '';
      const normalized = normalizeLatexForKatex(latex);
      const htmlOriginal = katex.renderToString(normalized, {
        displayMode: true,
        throwOnError: true,
        strict: 'ignore',
        trust: false,
      });
      expect(htmlOriginal).toContain('katex-display');

      const plan = buildTranslatableMathPlan(latex);
      expect(plan).not.toBeNull();
      expect(plan!.labels.length).toBeGreaterThanOrEqual(4);

      const simulatedTranslations = plan!.labels.map(
        (_, i) => `Metric Label #${i + 1} (50% & $100)`
      );
      const reassembled = reassembleTranslatedMath(
        plan!.template,
        plan!.labels,
        simulatedTranslations
      );
      const htmlTranslated = katex.renderToString(normalizeLatexForKatex(reassembled), {
        displayMode: true,
        throwOnError: true,
        strict: 'ignore',
        trust: false,
      });
      expect(htmlTranslated).toContain('katex-display');
      expect(htmlTranslated).toContain('Metric Label');
    }
  });

  it('skips translation for pure symbolic math without natural-language \\text{} labels', () => {
    const plan = buildTranslatableMathPlan('E = mc^2 + \\sum_{i=1}^{n} \\alpha_i x_i');
    expect(plan).toBeNull();
  });

  it('protects inline math and code from sentence splitting and restores mangled translator tokens', () => {
    const input = 'Given $x_1, x_2 \\in \\mathbb{R}$ and `obj.run()` call. Next sentence uses $f(x) = a \\cdot b$.';
    const sentences = splitMarkdownSentences(input);
    expect(sentences).toHaveLength(2);
    expect(sentences[0]).toContain('$x_1, x_2 \\in \\mathbb{R}$');
    expect(sentences[0]).toContain('`obj.run()`');

    const { protectedText, placeholders } = protectInlineMarkdown(sentences[0]);
    expect(placeholders).toHaveLength(2);
    expect(protectedText).toContain('[[M0]]');
    expect(protectedText).toContain('[[C1]]');

    // Simulate translator changing brackets to fullwidth Chinese brackets and adding spaces
    const translated = '给定 【M 0】 和 [[ c1 ]] 调用。';
    const restored = restoreInlineMarkdown(translated, placeholders);
    expect(restored).toContain('$x_1, x_2 \\in \\mathbb{R}$');
    expect(restored).toContain('`obj.run()`');
  });

  it('tokenizes inline Markdown safely and rejects unsafe javascript: links', () => {
    const tokens = tokenizeInlineMarkdown(
      '**Bold** and *italic* with `code`, $E=mc^2$, [safe](https://example.com), and [xss](javascript:alert(1)).'
    );
    const types = tokens.map((t) => t.type);
    expect(types).toContain('strong');
    expect(types).toContain('em');
    expect(types).toContain('code');
    expect(types).toContain('math');
    expect(types).toContain('link');

    const links = tokens.filter((t): t is Extract<typeof t, { type: 'link' }> => t.type === 'link');
    expect(links).toHaveLength(1);
    expect(links[0].href).toBe('https://example.com/');
  });
});
