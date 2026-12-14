import React, { useMemo, useState } from 'react';
import katex from 'katex';
import {
  Check,
  Download,
  FileCode2,
  FileText,
  Globe,
  Loader2,
  Printer,
  ShieldCheck,
  X,
} from 'lucide-react';
import { buildPdfDocumentOptions, loadJsZip, loadPdfJs, type ParsedDocument } from '../lib/docParser';
import {
  autoFitSelectableOverlayDoc,
  buildExportFileName,
  exportDocxInPlace,
  exportFreshDocx,
  exportMarkdownText,
  exportPlainText,
  exportStandaloneHtml,
  getParagraphTranslatedText,
  renderLayoutPreservedPdfBinary,
  renderSelectablePdfOverlayPrintHtml,
  type ExportFormat,
  type ExportMode,
  type JsZipStaticLike,
  type PdfJsRenderDocLike,
  type PdfOverlayParagraph,
} from '../shared/export/index';

interface OfflineExportModalProps {
  open: boolean;
  onClose: () => void;
  doc: ParsedDocument;
  translations: Record<string, string>;
  translatedCount: number;
  privacyMode: boolean;
  onTogglePrivacyMode: () => void;
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 15_000);
}

async function printHtmlViaHiddenIframe(html: string, runAutoFit: boolean): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.style.border = '0';

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      window.setTimeout(() => iframe.remove(), 1200);
    };

    iframe.onload = () => {
      try {
        const win = iframe.contentWindow;
        const iDoc = iframe.contentDocument;
        if (!win || !iDoc) {
          cleanup();
          reject(new Error('无法初始化本地打印预览容器。'));
          return;
        }
        if (runAutoFit) {
          autoFitSelectableOverlayDoc(iDoc);
        }
        win.onafterprint = () => cleanup();
        // Let images and fonts settle cleanly before invoking OS Save-as-PDF print dialog
        window.setTimeout(() => {
          try {
            win.focus();
            win.print();
            resolve();
            window.setTimeout(cleanup, 60_000);
          } catch (err) {
            cleanup();
            reject(err);
          }
        }, 260);
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    iframe.srcdoc = html;
    document.body.appendChild(iframe);
  });
}

function collectLoadedKatexCss(): string {
  try {
    const parts: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        const rules = sheet.cssRules;
        if (!rules) continue;
        for (const rule of Array.from(rules)) {
          if (rule.cssText.includes('.katex')) {
            parts.push(rule.cssText);
          }
        }
      } catch {
        // cross-origin stylesheet ignored
      }
    }
    return parts.join('\n');
  } catch {
    return '';
  }
}

export const OfflineExportModal: React.FC<OfflineExportModalProps> = ({
  open,
  onClose,
  doc,
  translations,
  translatedCount,
  privacyMode,
  onTogglePrivacyMode,
}) => {
  const [format, setFormat] = useState<ExportFormat>('original');
  const [mode, setMode] = useState<ExportMode>('translated');
  const [exporting, setExporting] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [errorText, setErrorText] = useState('');

  const hasSourceBuffer = Boolean(doc.sourceBuffer);
  const hasDocxTargets = useMemo(() => doc.paragraphs.some((p) => Boolean(p.docxTarget)), [doc.paragraphs]);
  const hasPdfBoxes = useMemo(() => doc.paragraphs.some((p) => Boolean(p.pdfBoxes?.length)), [doc.paragraphs]);

  const resolvedFormatLabel = useMemo(() => {
    if (doc.format === 'docx') {
      return hasSourceBuffer && hasDocxTargets
        ? 'Word (.docx · 原地无损保留图片/表格/页眉页脚/文本框/脚注)'
        : 'Word (.docx · 结构化重建)';
    }
    if (doc.format === 'pdf') {
      return hasSourceBuffer && hasPdfBoxes
        ? 'PDF (.pdf · 保留每页插图与双栏绝对坐标版面)'
        : 'PDF (本地打印引擎)';
    }
    if (doc.format === 'md') return 'Markdown (.md · 完整保留公式与表格排版)';
    return '纯文本 (.txt)';
  }, [doc.format, hasDocxTargets, hasPdfBoxes, hasSourceBuffer]);

  if (!open) return null;

  const handleRunExport = async () => {
    setExporting(true);
    setErrorText('');
    setStatusText('正在纯本地离线组装文件…');

    try {
      const targetFmt = format === 'original' ? doc.format : format;
      const fileName = buildExportFileName(doc.fileName, format, mode, doc.format);

      if (targetFmt === 'md') {
        const md = exportMarkdownText({ doc, translations, mode, appVersion: '2.1.11' });
        triggerBlobDownload(new Blob([md], { type: 'text/markdown;charset=utf-8' }), fileName);
        setStatusText(`已离线保存 ${fileName}`);
      } else if (targetFmt === 'txt') {
        const txt = exportPlainText({ doc, translations, mode });
        triggerBlobDownload(new Blob([txt], { type: 'text/plain;charset=utf-8' }), fileName);
        setStatusText(`已离线保存 ${fileName}`);
      } else if (targetFmt === 'html') {
        const html = exportStandaloneHtml({
          doc,
          translations,
          mode,
          katex,
          katexCssText: collectLoadedKatexCss(),
          autoPrintToolbar: false,
        });
        triggerBlobDownload(new Blob([html], { type: 'text/html;charset=utf-8' }), fileName);
        setStatusText(`已离线保存单文件网页 ${fileName}`);
      } else if (targetFmt === 'docx') {
        const JSZip = (await loadJsZip()) as unknown as JsZipStaticLike;
        let bytes: Uint8Array;
        if (doc.format === 'docx' && doc.sourceBuffer && hasDocxTargets && mode !== 'bilingual-side') {
          setStatusText('正在原地回写 OOXML（保留图片、页眉页脚、文本框与脚注）…');
          bytes = await exportDocxInPlace({
            JSZip,
            sourceBuffer: doc.sourceBuffer,
            doc,
            translations,
            mode,
          });
        } else {
          setStatusText('正在离线构建结构化 Word (.docx)…');
          bytes = await exportFreshDocx({ JSZip, doc, translations, mode });
        }
        const safeBytes = new Uint8Array(bytes.byteLength);
        safeBytes.set(bytes);
        triggerBlobDownload(
          new Blob([safeBytes], {
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          }),
          fileName,
        );
        setStatusText(`已离线保存 ${fileName}`);
      } else if (targetFmt === 'pdf') {
        if (doc.format === 'pdf' && doc.sourceBuffer && hasPdfBoxes) {
          const pdfjs = await loadPdfJs();
          const loadingTask = pdfjs.getDocument(buildPdfDocumentOptions(pdfjs, doc.sourceBuffer));
          try {
            const pdfDoc = (await loadingTask.promise) as unknown as PdfJsRenderDocLike;
            const overlayParagraphs: PdfOverlayParagraph[] = doc.paragraphs.map((p) => ({
              id: p.id,
              kind: p.kind,
              pageNumber: p.pageNumber,
              text: p.text,
              translatedText: getParagraphTranslatedText(p, translations, false),
              pdfBoxes: p.pdfBoxes,
            }));
            const pdfBytes = await renderLayoutPreservedPdfBinary({
              pdfDoc,
              paragraphs: overlayParagraphs,
              mode,
              scale: 2.0,
              onProgress: (pg, total) => setStatusText(`正在本地合成原版面 PDF（第 ${pg} / ${total} 页）…`),
            });
            const safePdf = new Uint8Array(pdfBytes.byteLength);
            safePdf.set(pdfBytes);
            triggerBlobDownload(new Blob([safePdf], { type: 'application/pdf' }), fileName);
            setStatusText(`已离线保存原版面 PDF：${fileName}`);
          } finally {
            await loadingTask.destroy().catch(() => {});
          }
        } else {
          // Non-PDF source or reopened without sourceBuffer -> local high-res print-to-PDF engine
          const html = exportStandaloneHtml({
            doc,
            translations,
            mode,
            katex,
            katexCssText: collectLoadedKatexCss(),
            autoPrintToolbar: false,
          });
          setStatusText('正在呼出本地浏览器 PDF 排版打印引擎…');
          await printHtmlViaHiddenIframe(html, false);
          setStatusText('已呼出本地打印窗口，请选择“另存为 PDF”。');
        }
      } else if (targetFmt === 'pdf-print') {
        if (doc.format === 'pdf' && doc.sourceBuffer && hasPdfBoxes) {
          const pdfjs = await loadPdfJs();
          const loadingTask = pdfjs.getDocument(buildPdfDocumentOptions(pdfjs, doc.sourceBuffer));
          try {
            const pdfDoc = (await loadingTask.promise) as unknown as PdfJsRenderDocLike;
            const overlayParagraphs: PdfOverlayParagraph[] = doc.paragraphs.map((p) => ({
              id: p.id,
              kind: p.kind,
              pageNumber: p.pageNumber,
              text: p.text,
              translatedText: getParagraphTranslatedText(p, translations, false),
              pdfBoxes: p.pdfBoxes,
            }));
            const overlayHtml = await renderSelectablePdfOverlayPrintHtml({
              pdfDoc,
              paragraphs: overlayParagraphs,
              fileName: doc.fileName,
              mode,
              scale: 1.8,
              onProgress: (pg, total) => setStatusText(`正在生成可复制文字版面（第 ${pg} / ${total} 页）…`),
            });
            setStatusText('正在呼出本地打印窗口（文字可搜索/复制）…');
            await printHtmlViaHiddenIframe(overlayHtml, true);
            setStatusText('已呼出本地打印窗口，请选择“另存为 PDF”。');
          } finally {
            await loadingTask.destroy().catch(() => {});
          }
        } else {
          const html = exportStandaloneHtml({
            doc,
            translations,
            mode,
            katex,
            katexCssText: collectLoadedKatexCss(),
            autoPrintToolbar: false,
          });
          setStatusText('正在呼出本地打印窗口…');
          await printHtmlViaHiddenIframe(html, false);
          setStatusText('已呼出本地打印窗口，请选择“另存为 PDF”。');
        }
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : '离线导出失败，请重试。');
    } finally {
      setExporting(false);
    }
  };

  const formatOptions: Array<{
    id: ExportFormat;
    title: string;
    desc: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'original',
      title: '按原格式保排版保存（推荐）',
      desc: resolvedFormatLabel,
      icon: <Download className="w-4 h-4 text-[#0071e3] dark:text-[#4ea5ff]" />,
    },
    {
      id: 'docx',
      title: 'Word 文档 (.docx)',
      desc:
        doc.format === 'docx' && hasSourceBuffer
          ? '原地无损回写原 DOCX（含页眉页脚、文本框、脚注与插图）'
          : '离线生成标准排版 Word（含标题、表格、列表与代码块）',
      icon: <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400" />,
    },
    {
      id: 'pdf',
      title: 'PDF 原版面直出 (.pdf)',
      desc:
        doc.format === 'pdf' && hasSourceBuffer
          ? '一键下载 .pdf：保留每页原插图与双栏绝对坐标版面'
          : '通过本地排版打印引擎另存高清 PDF（支持公式与表格）',
      icon: <FileText className="w-4 h-4 text-rose-600 dark:text-rose-400" />,
    },
    {
      id: 'pdf-print',
      title: '可复制文字 PDF（本地打印）',
      desc:
        doc.format === 'pdf' && hasSourceBuffer
          ? '保留原插图与双栏坐标 + 叠加矢量可搜索/可复制中文译文'
          : 'A4 出版级矢量排版，支持公式与表格防断页',
      icon: <Printer className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />,
    },
    {
      id: 'md',
      title: 'Markdown (.md)',
      desc: '无损保留标题层级、表格对齐、代码块与 LaTeX 公式',
      icon: <FileCode2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
    },
    {
      id: 'html',
      title: '离线单文件网页 (.html)',
      desc: '零外部请求，内联 KaTeX 公式与排版样式，双击浏览器即读',
      icon: <Globe className="w-4 h-4 text-amber-600 dark:text-amber-400" />,
    },
    {
      id: 'txt',
      title: '纯文本 (.txt)',
      desc: '轻量 UTF-8 文本，保留段落与列表结构',
      icon: <FileText className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
    },
  ];

  const modeOptions: Array<{ id: ExportMode; label: string; hint: string }> = [
    { id: 'translated', label: '纯译文（保原排版）', hint: '直接替换为译文，输出可交付译稿' },
    { id: 'bilingual-stacked', label: '上下双语对照', hint: '逐段/逐页原文配译文，便于校对' },
    { id: 'bilingual-side', label: '左右双栏对照', hint: '左原文右译文并排（PDF 双页跨页 / DOCX 双栏表）' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 backdrop-blur-sm p-4"
      onClick={() => !exporting && onClose()}
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-slate-200/80 dark:border-white/12 bg-white/95 dark:bg-slate-900/95 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200/70 dark:border-white/10">
          <div>
            <h3 className="text-[15px] font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Download className="w-4 h-4 text-[#0071e3] dark:text-[#4ea5ff]" />
              离线另存为（本地保排版导出）
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-[440px]">
              {doc.fileName} · 已译 {translatedCount} / {doc.sentenceCount} 句
            </p>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
            aria-label="关闭导出窗口"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[76vh] overflow-y-auto">
          {/* Security Banner + Privacy Mode Toggle */}
          <div className="flex items-start justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-50/70 dark:bg-emerald-950/30 px-3.5 py-2.5">
            <div className="flex items-start gap-2.5 min-w-0">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed">
                <span className="font-semibold">100% 本地离线重组导出</span>：原文件、插图与排版结构绝不上传任何服务器。
              </div>
            </div>
            <button
              type="button"
              onClick={onTogglePrivacyMode}
              className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                privacyMode
                  ? 'border-emerald-600 bg-emerald-600 text-white'
                  : 'border-emerald-600/35 bg-white/80 dark:bg-slate-900/60 text-emerald-800 dark:text-emerald-300'
              }`}
              title="开启后文档与译文仅保存在内存中，不写入本地书架数据库，关闭即焚"
            >
              {privacyMode ? '已开启隐私不落盘' : '开启隐私不落盘'}
            </button>
          </div>

          {/* Warning if reopened from bookshelf without sourceBuffer */}
          {(doc.format === 'docx' || doc.format === 'pdf') && !hasSourceBuffer && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-50/75 dark:bg-amber-950/30 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-200">
              当前文档来自历史书架缓存（未保留原始二进制文件）。如需保留原图与原版面坐标，重新拖入原文件一次即可秒级恢复（已有译文会自动命中）。
            </div>
          )}

          {/* Content Mode */}
          <div>
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2">1. 选择导出内容模式</div>
            <div className="grid grid-cols-3 gap-2">
              {modeOptions.map((opt) => {
                const active = mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={exporting}
                    onClick={() => setMode(opt.id)}
                    className={`text-left rounded-xl border p-2.5 transition-all cursor-pointer ${
                      active
                        ? 'border-[#0071e3] bg-blue-50/70 dark:bg-blue-500/15 ring-1 ring-[#0071e3]/30'
                        : 'border-slate-200/80 dark:border-white/10 hover:border-slate-300 dark:hover:border-white/20'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center justify-between gap-1">
                      <span>{opt.label}</span>
                      {active && <Check className="w-3.5 h-3.5 text-[#0071e3] shrink-0" />}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">{opt.hint}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Format Selection */}
          <div>
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2">2. 选择保存格式</div>
            <div className="space-y-1.5">
              {formatOptions.map((opt) => {
                const active = format === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={exporting}
                    onClick={() => setFormat(opt.id)}
                    className={`w-full text-left rounded-xl border px-3.5 py-2.5 flex items-center gap-3 transition-all cursor-pointer ${
                      active
                        ? 'border-[#0071e3] bg-blue-50/70 dark:bg-blue-500/15 ring-1 ring-[#0071e3]/25'
                        : 'border-slate-200/80 dark:border-white/10 hover:border-slate-300 dark:hover:border-white/20'
                    }`}
                  >
                    <div className="shrink-0">{opt.icon}</div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-slate-900 dark:text-white">{opt.title}</div>
                      <div className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">{opt.desc}</div>
                    </div>
                    {active && <Check className="w-4 h-4 text-[#0071e3] dark:text-[#4ea5ff] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          {statusText && !errorText && (
            <div className="rounded-xl bg-blue-50/80 dark:bg-blue-950/35 border border-blue-200/70 dark:border-blue-500/25 px-3.5 py-2 text-xs text-blue-800 dark:text-blue-200 flex items-center gap-2">
              {exporting && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
              <span>{statusText}</span>
            </div>
          )}
          {errorText && (
            <div className="rounded-xl bg-rose-50/90 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-500/30 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-200">
              {errorText}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-5 py-3.5 border-t border-slate-200/70 dark:border-white/10 bg-slate-50/70 dark:bg-slate-950/40">
          <span className="text-[11.5px] text-slate-500 dark:text-slate-400">
            未翻译句段将自动保留原文，可随时部分或全量导出
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={exporting}
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-white/10 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleRunExport()}
              className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-[#0071e3] hover:bg-[#0062c4] disabled:opacity-60 text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              {exporting ? '正在本地生成…' : '立即离线保存'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
