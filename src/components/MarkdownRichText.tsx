import React, { useEffect, useMemo, useRef } from 'react';
import katex from 'katex';
import {
  normalizeLatexForKatex,
  tokenizeInlineMarkdown,
  type InlineToken,
} from '../shared/markdown/index';

interface MathNodeProps {
  latex: string;
  display?: boolean;
  className?: string;
}

/**
 * Renders a LaTeX math expression via KaTeX directly into a dedicated DOM ref
 * with `trust: false` and `strict: 'ignore'` (safe for CJK inside \text{...}).
 */
export const MathNode: React.FC<MathNodeProps> = React.memo(function MathNode({
  latex,
  display = false,
  className = '',
}) {
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const normalized = useMemo(() => normalizeLatexForKatex(latex), [latex]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    try {
      katex.render(normalized, el, {
        displayMode: display,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
        output: 'htmlAndMathml',
      });
    } catch {
      el.textContent = latex;
    }
  }, [display, latex, normalized]);

  return (
    <span
      ref={hostRef}
      className={
        display
          ? `lumina-katex-display block overflow-x-auto overflow-y-hidden py-1 ${className}`
          : `lumina-katex-inline inline-block align-baseline mx-0.5 ${className}`
      }
      data-latex={latex}
    />
  );
});

function renderPlainWithSpotlight(text: string, phrase: string, keyPrefix: string): React.ReactNode {
  if (!phrase || !phrase.trim()) return text;
  const escaped = phrase.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    const regex = new RegExp(`(${escaped})`, 'gi');
    const parts = text.split(regex);
    if (parts.length <= 1) return text;
    return parts.map((part, idx) =>
      idx % 2 === 1 ? (
        <mark
          key={`${keyPrefix}-m-${idx}`}
          className="rounded px-1 py-0.5 bg-amber-300/65 dark:bg-amber-400/35 text-slate-950 dark:text-amber-50 font-medium"
        >
          {part}
        </mark>
      ) : (
        <React.Fragment key={`${keyPrefix}-t-${idx}`}>{part}</React.Fragment>
      ),
    );
  } catch {
    return text;
  }
}

function renderTokens(
  tokens: InlineToken[],
  spotlightPhrase: string,
  keyPrefix: string,
): React.ReactNode {
  return tokens.map((tok, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (tok.type) {
      case 'text':
        return (
          <React.Fragment key={key}>
            {renderPlainWithSpotlight(tok.text, spotlightPhrase, key)}
          </React.Fragment>
        );
      case 'math':
        return <MathNode key={key} latex={tok.latex} display={tok.display} />;
      case 'code':
        return (
          <code
            key={key}
            className="mx-0.5 rounded-md px-1.5 py-[1px] font-mono text-[0.88em] bg-slate-900/[0.06] dark:bg-white/[0.1] text-[#0b5cad] dark:text-[#7cc0ff] border border-slate-900/[0.06] dark:border-white/[0.08]"
          >
            {tok.text}
          </code>
        );
      case 'strong':
        return (
          <strong key={key} className="font-semibold text-slate-950 dark:text-white">
            {renderTokens(tok.children, spotlightPhrase, key)}
          </strong>
        );
      case 'em':
        return (
          <em key={key} className="italic text-slate-700 dark:text-slate-200">
            {renderTokens(tok.children, spotlightPhrase, key)}
          </em>
        );
      case 'del':
        return (
          <del key={key} className="line-through opacity-70">
            {renderTokens(tok.children, spotlightPhrase, key)}
          </del>
        );
      case 'link':
        return (
          <a
            key={key}
            href={tok.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="text-[#0071e3] dark:text-[#60aeff] underline underline-offset-2 decoration-[#0071e3]/40 hover:decoration-[#0071e3]"
          >
            {renderTokens(tok.children, spotlightPhrase, key)}
          </a>
        );
      default:
        return null;
    }
  });
}

interface MarkdownInlineProps {
  text: string;
  spotlightPhrase?: string;
  enabled?: boolean;
}

/**
 * Renders inline Markdown (**bold**, *italic*, `code`, ~~del~~, safe links) and
 * LaTeX formulas ($...$, \(...\), $$...$$) cleanly into safe React nodes.
 */
export const MarkdownInline: React.FC<MarkdownInlineProps> = React.memo(function MarkdownInline({
  text,
  spotlightPhrase = '',
  enabled = true,
}) {
  const tokens = useMemo(() => {
    if (!enabled) return null;
    return tokenizeInlineMarkdown(text);
  }, [enabled, text]);

  if (!enabled || !tokens) {
    return <>{renderPlainWithSpotlight(text, spotlightPhrase, 'plain')}</>;
  }

  return <>{renderTokens(tokens, spotlightPhrase, 'md')}</>;
});
