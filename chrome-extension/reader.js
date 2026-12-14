// Lumina Translate v2.1.11 — Standalone Bilingual Document Reader Controller
// 100% XSS-safe DOM rendering (textContent only), bidirectional highlight, contextual deep explain & TTS

let settings = { ...globalThis.LUMINA_DEFAULTS };
let currentDoc = null;
let translations = {};
let sentenceMap = new Map();
let paragraphMap = new Map();
let spanIndex = new Map(); // sid -> { source: HTMLSpanElement, target: HTMLSpanElement }
let activeSids = [];
let prevActiveSids = new Set();
let prevHoveredSid = null;
let prevSpotKey = '';
let spotlight = null; // { targetSide: 'source'|'target', sid: string, phrase: string }
let inFlightPids = new Set();
let visiblePids = new Set();
let translateAllRunning = false;
let currentDocCacheKey = '';
let intersectionObserver = null;
let cacheSaveTimer = null;
let scrollSaveTimer = null;
let explainSeq = 0;

let activeAudio = null;
let activeAudioBlobUrl = null;
let activeUtterances = [];
let audioReqSeq = 0;
let activePointerCleanup = null;
let currentExplainSelection = { text: '', side: 'target' };
let etymologyExpanded = false;
let explainTrail = [];
let currentExplainState = null; // { params, data, loadingEtymology }
let etymFetchSeq = 0;

function extractLookupEnglishWord(raw) {
  const cleaned = String(raw || '').trim().replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
  if (!cleaned || cleaned.length < 2 || cleaned.length > 36) return '';
  return /^[A-Za-z]+(?:-[A-Za-z]+)?$/.test(cleaned) ? cleaned : '';
}

function createSpeakerSvg(size = 13) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  ['M11 5L6 9H2v6h4l5 4V5z', 'M15.54 8.46a5 5 0 0 1 0 7.07'].forEach((d) => {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  });
  return svg;
}

try {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.getVoices();
  }
} catch {
  // ignore
}

const $ = (id) => document.getElementById(id);

const docMetaChip = $('docMetaChip');
const fileInput = $('fileInput');
const openFileBtn = $('openFileBtn');
const bookshelfBtn = $('bookshelfBtn');
const bookshelfDrawer = $('bookshelfDrawer');
const bookshelfList = $('bookshelfList');
const closeBookshelfBtn = $('closeBookshelfBtn');
const swapDirBtn = $('swapDirBtn');
const providerSelect = $('providerSelect');
const translateAllBtn = $('translateAllBtn');
const privacyModeBtn = $('privacyModeBtn');
const exportMdBtn = $('exportMdBtn');
const exportModalOverlay = $('exportModalOverlay');
const exportModalSub = $('exportModalSub');
const exportCloseBtn = $('exportCloseBtn');
const exportCancelBtn = $('exportCancelBtn');
const exportRunBtn = $('exportRunBtn');
const exportPrivacyToggle = $('exportPrivacyToggle');
const exportNoBufferWarn = $('exportNoBufferWarn');
const exportOrigFmtDesc = $('exportOrigFmtDesc');
const exportDocxFmtDesc = $('exportDocxFmtDesc');
const exportPdfFmtDesc = $('exportPdfFmtDesc');
const exportStatusBox = $('exportStatusBox');
const popoutWinBtn = $('popoutWinBtn');
let privacyMode = false;
let selectedExportFormat = 'original';
let selectedExportMode = 'translated';
let exportRunning = false;
const openOptionsBtn = $('openOptionsBtn');
const progressFill = $('progressFill');
const statusBanner = $('statusBanner');
const workspace = $('workspace');
const crystalPanel = $('crystalPanel');
const wsResizeLeft = $('wsResizeLeft');
const wsResizeRight = $('wsResizeRight');
const dropzone = $('dropzone');
const dropTitle = $('dropTitle');
const dropSubtitle = $('dropSubtitle');
const readerView = $('readerView');
const splitResizer = $('splitResizer');
const sourceLangBadge = $('sourceLangBadge');
const targetLangBadge = $('targetLangBadge');
const deck = $('deck');
const dragOverlay = $('dragOverlay');

const explainCard = $('explainCard');
const explainHead = $('explainHead');
const explainBackBtn = $('explainBackBtn');
const explainWord = $('explainWord');
const explainPos = $('explainPos');
const explainYoudaoLink = $('explainYoudaoLink');
const explainSpeakSelBtn = $('explainSpeakSelBtn');
const explainCloseBtn = $('explainCloseBtn');
const explainBody = $('explainBody');

const EXPLAIN_SIZE_KEY = 'lumina_ext_explain_size_v1';
const SPLIT_RATIO_KEY = 'lumina_ext_split_v1';
const WS_WIDTH_KEY = 'lumina_ext_ws_width_v1';

let explainSize = { width: 386, height: null };
try {
  const savedExp = JSON.parse(localStorage.getItem(EXPLAIN_SIZE_KEY) || 'null');
  if (savedExp && Number.isFinite(savedExp.width)) {
    explainSize = {
      width: Math.max(300, Math.min(720, Math.round(savedExp.width))),
      height: savedExp.height && Number.isFinite(savedExp.height) ? Math.max(200, Math.min(720, Math.round(savedExp.height))) : null
    };
  }
  const savedSplit = Number(localStorage.getItem(SPLIT_RATIO_KEY));
  if (Number.isFinite(savedSplit) && savedSplit >= 25 && savedSplit <= 75) {
    readerView.style.setProperty('--split-left', `${savedSplit}%`);
  }
  const savedWsW = Number(localStorage.getItem(WS_WIDTH_KEY));
  if (Number.isFinite(savedWsW) && savedWsW >= 680 && savedWsW <= 2200) {
    workspace.style.setProperty('--workspace-max-w', `${Math.round(savedWsW)}px`);
  }
} catch {
  // ignore storage errors
}

function applyExplainSize() {
  explainCard.style.width = `${explainSize.width}px`;
  if (explainSize.height) {
    explainCard.style.height = `${explainSize.height}px`;
    explainCard.classList.add('is-sized');
  } else {
    explainCard.style.height = '';
    explainCard.classList.remove('is-sized');
  }
}

function showBanner(msg) {
  if (!msg) {
    statusBanner.textContent = '';
    statusBanner.classList.remove('visible');
    return;
  }
  statusBanner.textContent = msg;
  statusBanner.classList.add('visible');
}

function sendRuntimeMessage(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (res) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message || '扩展通信失败' });
        return;
      }
      resolve(res || { ok: false, error: '未收到后台响应' });
    });
  });
}

function stopAudio() {
  audioReqSeq += 1;
  if (activeAudio) {
    activeAudio.onended = null;
    activeAudio.onerror = null;
    activeAudio.pause();
    activeAudio = null;
  }
  if (activeAudioBlobUrl) {
    URL.revokeObjectURL(activeAudioBlobUrl);
    activeAudioBlobUrl = null;
  }
  activeUtterances = [];
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

function speakWithSystemTts(text, lang, meta, reqId) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    showBanner('当前浏览器不支持系统自带语音朗读。');
    return;
  }
  if (reqId !== undefined && reqId !== audioReqSeq) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore
  }
  const voices = window.speechSynthesis.getVoices();
  const pickVoice = (targetLang) => {
    const lower = String(targetLang || 'en-US').toLowerCase();
    const qualityRe = /natural|enhanced|google|daniel|serena|martha|samantha|alex|ting-ting|tingting|mei-jia|xiaoxiao|yunxi/i;
    if (!lower.startsWith('zh')) {
      const exactCode = lower === 'en-gb' ? 'en-gb' : 'en-us';
      return (
        voices.find((v) => v.lang.toLowerCase().replace('_', '-').startsWith(exactCode) && qualityRe.test(v.name)) ||
        voices.find((v) => v.lang.toLowerCase().replace('_', '-').startsWith(exactCode)) ||
        voices.find((v) => v.lang.toLowerCase().startsWith('en') && qualityRe.test(v.name)) ||
        voices.find((v) => v.lang.toLowerCase().startsWith('en'))
      );
    }
    return (
      voices.find((v) => v.lang.toLowerCase().startsWith('zh') && qualityRe.test(v.name)) ||
      voices.find((v) => v.lang.toLowerCase().startsWith('zh'))
    );
  };

  const defaultEnAccent = settings.tts?.englishAccent === 'en-GB' ? 'en-GB' : 'en-US';
  const fallbackLang =
    meta?.lang ||
    lang ||
    (/[\u4e00-\u9fff]/.test(text) ? 'zh-CN' : defaultEnAccent);
  const queue =
    Array.isArray(meta?.segments) && meta.segments.length > 0
      ? meta.segments
      : [{ lang: fallbackLang, text: meta?.normalizedText || text }];
  const rate = Math.min(1.6, Math.max(0.65, Number(meta?.speakingRate || 1.0)));

  activeUtterances = [];
  queue.forEach((seg) => {
    const utter = new SpeechSynthesisUtterance(seg.text);
    const targetLang = seg.lang && seg.lang.startsWith('zh')
      ? 'zh-CN'
      : seg.lang === 'en-GB'
        ? 'en-GB'
        : seg.lang === 'en-US'
          ? 'en-US'
          : (fallbackLang === 'en-GB' ? 'en-GB' : defaultEnAccent);
    utter.lang = targetLang;
    utter.rate = rate;
    const preferred = pickVoice(targetLang);
    if (preferred) utter.voice = preferred;
    const release = () => {
      activeUtterances = activeUtterances.filter((u) => u !== utter);
    };
    utter.onend = release;
    utter.onerror = release;
    activeUtterances.push(utter);
    window.speechSynthesis.speak(utter);
  });
}

async function speakText(text, lang) {
  if (!text || !text.trim()) return;
  stopAudio();
  const reqId = audioReqSeq;
  const defaultEnAccent = settings.tts?.englishAccent === 'en-GB' ? 'en-GB' : 'en-US';
  const explicitAccent = lang === 'en-GB' ? 'en-GB' : lang === 'en-US' ? 'en-US' : defaultEnAccent;
  const res = await sendRuntimeMessage({
    type: 'LUMINA_TTS',
    payload: { text: text.trim(), lang, englishAccent: explicitAccent }
  });
  if (reqId !== audioReqSeq) return;
  if (res?.ok && res.data?.fallbackToSystemTts) {
    speakWithSystemTts(text.trim(), lang, res.data, reqId);
    return;
  }
  if (!res?.ok || !res.data?.audioContent) {
    speakWithSystemTts(text.trim(), lang, null, reqId);
    return;
  }
  try {
    const safeMime = res.data.mimeType === 'audio/mp3' ? 'audio/mpeg' : (res.data.mimeType || 'audio/mpeg');
    const bin = atob(res.data.audioContent);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: safeMime });
    if (reqId !== audioReqSeq) return;
    activeAudioBlobUrl = URL.createObjectURL(blob);
    activeAudio = new Audio(activeAudioBlobUrl);
    if (typeof res.data.playbackRate === 'number' && Number.isFinite(res.data.playbackRate) && res.data.playbackRate > 0) {
      activeAudio.playbackRate = Math.min(2.0, Math.max(0.6, res.data.playbackRate));
    }
    activeAudio.onended = () => {
      if (reqId === audioReqSeq) stopAudio();
    };
    activeAudio.onerror = () => {
      if (reqId !== audioReqSeq) return;
      stopAudio();
      speakWithSystemTts(text.trim(), lang, null, audioReqSeq);
    };
    await activeAudio.play();
  } catch {
    if (reqId !== audioReqSeq) return;
    stopAudio();
    speakWithSystemTts(text.trim(), lang, null, audioReqSeq);
  }
}

function updateToolbarState() {
  const isToZh = (settings.targetLang || 'zh-CN').startsWith('zh');
  swapDirBtn.textContent = isToZh ? '英译中' : '中译英';
  targetLangBadge.textContent = isToZh ? '简体中文' : 'English';
  if (providerSelect.value !== settings.provider) {
    providerSelect.value = settings.provider || 'deepseek';
  }
}

function updateProgressUI() {
  if (!currentDoc || currentDoc.sentenceCount <= 0) {
    progressFill.style.width = '0%';
    translateAllBtn.style.display = 'none';
    if (exportMdBtn) exportMdBtn.style.display = 'none';
    return;
  }
  let done = 0;
  for (const p of currentDoc.paragraphs) {
    for (const s of p.sentences) {
      if (translations[s.id]) done++;
    }
  }
  const pct = Math.round((done / currentDoc.sentenceCount) * 100);
  progressFill.style.width = `${pct}%`;
  translateAllBtn.style.display = 'inline-flex';
  if (exportMdBtn) exportMdBtn.style.display = 'inline-flex';
  if (translateAllRunning) {
    translateAllBtn.textContent = `暂停翻译 (${pct}%)`;
  } else if (pct >= 100) {
    translateAllBtn.textContent = '已全部对齐 (100%)';
  } else {
    translateAllBtn.textContent = `翻译全文 (${pct}%)`;
  }
}

function computeDocCacheKey() {
  if (!currentDoc) return '';
  const p = settings.provider || 'deepseek';
  const m = settings.models?.[p] || '';
  return `${currentDoc.id}|${p}|${m}|${settings.targetLang || 'zh-CN'}|${settings.style || 'natural'}`;
}

function persistCurrentDocToBookshelf() {
  if (privacyMode || !currentDoc || !globalThis.LuminaCore?.db?.saveReaderDocument) return;
  const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
  const scrollProgress = Math.max(0, Math.min(1, window.scrollY / maxScroll));
  void globalThis.LuminaCore.db
    .saveReaderDocument({
      id: currentDoc.id,
      fileName: currentDoc.fileName,
      format: currentDoc.format,
      fileSize: currentDoc.fileSize,
      pageCount: currentDoc.pageCount,
      charCount: currentDoc.charCount,
      sentenceCount: currentDoc.sentenceCount,
      detectedLang: currentDoc.detectedLang,
      richMarkdown: currentDoc.richMarkdown,
      paragraphs: currentDoc.paragraphs,
      translations: { ...translations },
      scrollProgress,
      updatedAt: Date.now()
    })
    .catch(() => {});
}

function scheduleSaveDocCache(key) {
  if (!key || privacyMode) return;
  if (cacheSaveTimer) clearTimeout(cacheSaveTimer);
  const snapshot = { ...translations };
  cacheSaveTimer = setTimeout(() => {
    if (privacyMode) return;
    globalThis.LuminaDocParser.saveCachedDocTranslations(key, snapshot);
    persistCurrentDocToBookshelf();
  }, 350);
}

// XSS-safe rendering of a sentence with optional Markdown, KaTeX formulas, and amber spotlight
const mathTargetIndex = new Map(); // pid -> { para, targetBox }

function renderKatexInto(containerEl, latex, displayMode) {
  const mdCore = globalThis.LuminaCore?.markdown;
  const normalized = mdCore?.normalizeLatexForKatex ? mdCore.normalizeLatexForKatex(latex) : String(latex || '');
  containerEl.textContent = '';
  if (globalThis.katex && typeof globalThis.katex.render === 'function') {
    try {
      globalThis.katex.render(normalized, containerEl, {
        displayMode: Boolean(displayMode),
        throwOnError: false,
        strict: 'ignore',
        trust: false,
        output: 'htmlAndMathml'
      });
      return;
    } catch {
      // fall back to text
    }
  }
  containerEl.textContent = String(latex || '');
}

function appendPlainWithSpotlight(parentEl, text, phrase) {
  if (!phrase || phrase.length < 2) {
    parentEl.appendChild(document.createTextNode(text));
    return;
  }
  const idx = text.toLowerCase().indexOf(phrase.toLowerCase());
  if (idx === -1) {
    parentEl.appendChild(document.createTextNode(text));
    return;
  }
  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + phrase.length);
  const after = text.slice(idx + phrase.length);
  if (before) parentEl.appendChild(document.createTextNode(before));
  const mark = document.createElement('mark');
  mark.className = 'lumina-spot';
  mark.textContent = match;
  parentEl.appendChild(mark);
  if (after) parentEl.appendChild(document.createTextNode(after));
}

function appendInlineTokens(parentEl, tokens, phrase) {
  for (const tok of tokens) {
    if (tok.type === 'text') {
      appendPlainWithSpotlight(parentEl, tok.text, phrase);
    } else if (tok.type === 'math') {
      const mSpan = document.createElement('span');
      mSpan.className = tok.display ? 'md-katex-display' : 'md-katex-inline';
      renderKatexInto(mSpan, tok.latex, tok.display);
      parentEl.appendChild(mSpan);
    } else if (tok.type === 'code') {
      const code = document.createElement('code');
      code.className = 'md-inline-code';
      code.textContent = tok.text;
      parentEl.appendChild(code);
    } else if (tok.type === 'strong') {
      const strong = document.createElement('strong');
      appendInlineTokens(strong, tok.children || [], phrase);
      parentEl.appendChild(strong);
    } else if (tok.type === 'em') {
      const em = document.createElement('em');
      appendInlineTokens(em, tok.children || [], phrase);
      parentEl.appendChild(em);
    } else if (tok.type === 'del') {
      const del = document.createElement('del');
      appendInlineTokens(del, tok.children || [], phrase);
      parentEl.appendChild(del);
    } else if (tok.type === 'link') {
      const a = document.createElement('a');
      a.className = 'md-link';
      a.href = tok.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.addEventListener('click', (e) => e.stopPropagation());
      appendInlineTokens(a, tok.children || [], phrase);
      parentEl.appendChild(a);
    }
  }
}

function fillSpanWithSpotlight(spanEl, text, phrase) {
  spanEl.textContent = '';
  const richMd = Boolean(currentDoc?.richMarkdown);
  const mdCore = globalThis.LuminaCore?.markdown;
  if (richMd && mdCore?.tokenizeInlineMarkdown) {
    const tokens = mdCore.tokenizeInlineMarkdown(String(text || ''));
    appendInlineTokens(spanEl, tokens, phrase);
    spanEl.appendChild(document.createTextNode(' '));
    return;
  }
  appendPlainWithSpotlight(spanEl, String(text || ''), phrase);
  spanEl.appendChild(document.createTextNode(' '));
}

function refreshTranslatedMathBlock(pid) {
  const rec = mathTargetIndex.get(pid);
  if (!rec) return;
  const { para, targetBox } = rec;
  const mdCore = globalThis.LuminaCore?.markdown;
  if (!para.mathTemplate || !mdCore?.reassembleTranslatedMath) return;
  const allReady = para.sentences.every((s) => Boolean(translations[s.id]));
  if (!allReady) return;
  const translatedLatex = mdCore.reassembleTranslatedMath(
    para.mathTemplate,
    para.mathLabels || para.sentences.map((s) => s.text),
    para.sentences.map((s) => translations[s.id])
  );
  renderKatexInto(targetBox, translatedLatex, true);
}

function applyHighlightClasses() {
  const nextActive = new Set(activeSids);
  for (const sid of prevActiveSids) {
    if (!nextActive.has(sid)) {
      const pair = spanIndex.get(sid);
      pair?.source?.classList.remove('is-active');
      pair?.target?.classList.remove('is-active');
    }
  }
  for (const sid of nextActive) {
    const pair = spanIndex.get(sid);
    pair?.source?.classList.add('is-active');
    if (pair?.target && pair.target.classList.contains('sent')) {
      pair.target.classList.add('is-active');
    }
  }
  prevActiveSids = nextActive;

  const nextSpotKey = spotlight ? `${spotlight.targetSide}|${spotlight.sid}|${spotlight.phrase}` : '';
  if (prevSpotKey !== nextSpotKey) {
    if (prevSpotKey) {
      const [oldSide, oldSid] = prevSpotKey.split('|');
      const oldPair = spanIndex.get(oldSid);
      const oldEl = oldSide === 'source' ? oldPair?.source : oldPair?.target;
      const oldText = oldSide === 'source' ? (sentenceMap.get(oldSid)?.text || '') : (translations[oldSid] || '');
      if (oldEl && oldText) {
        fillSpanWithSpotlight(oldEl, oldText, '');
        oldEl.dataset.spotApplied = '';
      }
    }
    if (spotlight) {
      const pair = spanIndex.get(spotlight.sid);
      const el = spotlight.targetSide === 'source' ? pair?.source : pair?.target;
      const text =
        spotlight.targetSide === 'source'
          ? (sentenceMap.get(spotlight.sid)?.text || '')
          : (translations[spotlight.sid] || '');
      if (el && text) {
        fillSpanWithSpotlight(el, text, spotlight.phrase);
        el.dataset.spotApplied = spotlight.phrase;
      }
    }
    prevSpotKey = nextSpotKey;
  }
}

function setHoverSid(sid) {
  if (prevHoveredSid === sid) return;
  if (prevHoveredSid) {
    const prevPair = spanIndex.get(prevHoveredSid);
    prevPair?.source?.classList.remove('is-hovered');
    prevPair?.target?.classList.remove('is-hovered');
  }
  prevHoveredSid = sid || null;
  if (!prevHoveredSid) return;
  const pair = spanIndex.get(prevHoveredSid);
  pair?.source?.classList.add('is-hovered');
  if (pair?.target && pair.target.classList.contains('sent')) {
    pair.target.classList.add('is-hovered');
  }
}

function updateTranslatedSentenceNode(sid, translatedText) {
  const sentMeta = sentenceMap.get(sid);
  if (sentMeta && mathTargetIndex.has(sentMeta.paragraphId)) {
    refreshTranslatedMathBlock(sentMeta.paragraphId);
    return;
  }
  const el = spanIndex.get(sid)?.target;
  if (!el) return;
  el.className = prevActiveSids.has(sid) ? 'sent is-active' : 'sent';
  if (prevHoveredSid === sid) el.classList.add('is-hovered');
  const spotPhrase =
    spotlight && spotlight.targetSide === 'target' && spotlight.sid === sid ? spotlight.phrase : '';
  fillSpanWithSpotlight(el, translatedText, spotPhrase);
  el.dataset.spotApplied = spotPhrase;
}

function renderDocumentDeck() {
  deck.textContent = '';
  sentenceMap.clear();
  paragraphMap.clear();
  spanIndex.clear();
  mathTargetIndex.clear();
  prevActiveSids.clear();
  prevHoveredSid = null;
  prevSpotKey = '';
  if (!currentDoc) return;

  dropzone.style.display = 'none';
  readerView.classList.add('visible');
  sourceLangBadge.textContent = currentDoc.detectedLang === 'zh-CN' ? '中文' : 'English';
  const sizeStr =
    currentDoc.fileSize < 1024 * 1024
      ? `${(currentDoc.fileSize / 1024).toFixed(1)} KB`
      : `${(currentDoc.fileSize / (1024 * 1024)).toFixed(1)} MB`;
  docMetaChip.textContent = `${currentDoc.fileName} · ${currentDoc.paragraphs.length} 块 · ${currentDoc.sentenceCount} 句 · ${sizeStr}`;
  document.title = `${currentDoc.fileName} — Lumina 双语对照`;

  const frag = document.createDocumentFragment();
  let lastPage = null;

  for (const para of currentDoc.paragraphs) {
    paragraphMap.set(para.id, para);
    if (currentDoc.format === 'pdf' && para.pageNumber && para.pageNumber !== lastPage) {
      const divider = document.createElement('div');
      divider.className = 'page-divider';
      divider.textContent = `第 ${para.pageNumber} 页 · Page ${para.pageNumber}`;
      frag.appendChild(divider);
      lastPage = para.pageNumber;
    }

    const row = document.createElement('div');
    row.className = 'para-row';
    row.dataset.pid = para.id;

    // 1. Horizontal rule
    if (para.kind === 'hr') {
      const hrWrap = document.createElement('div');
      hrWrap.className = 'md-hr-row';
      const hr = document.createElement('hr');
      hr.className = 'md-hr';
      hrWrap.appendChild(hr);
      row.appendChild(hrWrap);
      frag.appendChild(row);
      continue;
    }

    // 2. Fenced code block
    if (para.kind === 'code') {
      const full = document.createElement('div');
      full.className = 'md-full-row';
      const card = document.createElement('div');
      card.className = 'md-code-card';
      if (para.codeLang) {
        const head = document.createElement('div');
        head.className = 'md-code-head';
        const langSpan = document.createElement('span');
        langSpan.textContent = para.codeLang;
        const noteSpan = document.createElement('span');
        noteSpan.textContent = '代码块 · 保持原样';
        head.append(langSpan, noteSpan);
        card.appendChild(head);
      }
      const pre = document.createElement('pre');
      pre.className = 'md-code-pre';
      const codeEl = document.createElement('code');
      codeEl.textContent = para.text;
      pre.appendChild(codeEl);
      card.appendChild(pre);
      full.appendChild(card);
      row.appendChild(full);
      frag.appendChild(row);
      continue;
    }

    // 3. Display Math block (KaTeX)
    if (para.kind === 'math') {
      const rawLatex = para.mathLatex || para.text;
      for (const s of para.sentences) {
        sentenceMap.set(s.id, { text: s.text, paragraphId: para.id });
      }
      if (!para.mathTemplate || para.sentences.length === 0) {
        const full = document.createElement('div');
        full.className = 'md-full-row';
        const mathBox = document.createElement('div');
        mathBox.className = 'md-math-box';
        renderKatexInto(mathBox, rawLatex, true);
        full.appendChild(mathBox);
        row.appendChild(full);
        frag.appendChild(row);
        continue;
      }

      const leftPane = document.createElement('div');
      leftPane.className = 'pane-source';
      const leftBox = document.createElement('div');
      leftBox.className = 'md-math-box';
      renderKatexInto(leftBox, rawLatex, true);
      leftPane.appendChild(leftBox);

      const rightPane = document.createElement('div');
      rightPane.className = 'pane-target';
      const rightBox = document.createElement('div');
      rightBox.className = 'md-math-box';
      const skel = document.createElement('span');
      skel.className = 'sent-skeleton';
      skel.style.width = '68%';
      skel.title = '等待翻译公式标签…';
      rightBox.appendChild(skel);
      rightPane.appendChild(rightBox);

      mathTargetIndex.set(para.id, { para, targetBox: rightBox });
      refreshTranslatedMathBlock(para.id);

      row.append(leftPane, rightPane);
      frag.appendChild(row);
      continue;
    }

    // 4. Markdown table block
    if (para.kind === 'table' && Array.isArray(para.tableRows) && para.tableRows.length > 0) {
      const cellSentenceMap = new Map();
      for (const s of para.sentences) {
        sentenceMap.set(s.id, { text: s.text, paragraphId: para.id });
        if (typeof s.cellRow === 'number' && typeof s.cellCol === 'number') {
          cellSentenceMap.set(`${s.cellRow}:${s.cellCol}`, s);
        }
      }
      const aligns = para.tableAligns || [];

      const buildTablePane = (side) => {
        const wrap = document.createElement('div');
        wrap.className = 'md-table-wrap';
        const table = document.createElement('table');
        table.className = 'md-table';
        const thead = document.createElement('thead');
        const tbody = document.createElement('tbody');

        para.tableRows.forEach((rCells, rIdx) => {
          const tr = document.createElement('tr');
          rCells.forEach((cellText, cIdx) => {
            const cell = document.createElement(rIdx === 0 ? 'th' : 'td');
            if (aligns[cIdx]) cell.style.textAlign = aligns[cIdx];
            const s = cellSentenceMap.get(`${rIdx}:${cIdx}`);
            if (s) {
              const span = document.createElement('span');
              span.dataset.sid = s.id;
              span.dataset.side = side;
              span.dataset.spotApplied = '';
              if (side === 'source') {
                span.className = 'sent';
                fillSpanWithSpotlight(span, s.text, '');
                const pair = spanIndex.get(s.id) || {};
                pair.source = span;
                spanIndex.set(s.id, pair);
              } else {
                if (translations[s.id]) {
                  span.className = 'sent';
                  fillSpanWithSpotlight(span, translations[s.id], '');
                } else {
                  span.className = 'sent-skeleton';
                  span.style.width = '70%';
                  span.title = '等待对齐翻译…';
                }
                const pair = spanIndex.get(s.id) || {};
                pair.target = span;
                spanIndex.set(s.id, pair);
              }
              cell.appendChild(span);
            } else {
              fillSpanWithSpotlight(cell, cellText, '');
            }
            tr.appendChild(cell);
          });
          if (rIdx === 0) thead.appendChild(tr);
          else tbody.appendChild(tr);
        });

        table.append(thead, tbody);
        wrap.appendChild(table);
        return wrap;
      };

      const leftPane = document.createElement('div');
      leftPane.className = 'pane-source';
      leftPane.appendChild(buildTablePane('source'));

      const rightPane = document.createElement('div');
      rightPane.className = 'pane-target';
      rightPane.appendChild(buildTablePane('target'));

      row.append(leftPane, rightPane);
      frag.appendChild(row);
      continue;
    }

    // 5. Heading / Blockquote / List item / Standard paragraph
    if (para.kind === 'list-item') row.classList.add('is-list');
    if (para.kind === 'heading') row.classList.add('is-heading-row');

    const buildTextContainer = () => {
      if (para.kind === 'blockquote') {
        const bq = document.createElement('blockquote');
        bq.className = 'md-blockquote';
        return { outer: bq, inner: bq };
      }
      if (para.kind === 'list-item') {
        const wrap = document.createElement('div');
        wrap.className = 'md-list-wrap';
        if (para.listDepth > 0) wrap.style.paddingLeft = `${para.listDepth * 18}px`;
        const marker = document.createElement('span');
        marker.className = 'md-list-marker';
        marker.textContent = para.listMarker || '•';
        const p = document.createElement('p');
        p.className = 'md-list-content';
        wrap.append(marker, p);
        return { outer: wrap, inner: p };
      }
      const p = document.createElement('p');
      if (para.kind === 'heading') {
        const lvl = para.headingLevel || 2;
        p.className = lvl === 1 ? 'para-text is-h1' : lvl === 2 ? 'para-text is-h2' : lvl === 3 ? 'para-text is-h3' : 'para-text is-heading';
      } else {
        p.className = 'para-text';
      }
      return { outer: p, inner: p };
    };

    const leftPane = document.createElement('div');
    leftPane.className = 'pane-source';
    const leftBlock = buildTextContainer();

    const rightPane = document.createElement('div');
    rightPane.className = 'pane-target';
    const rightBlock = buildTextContainer();

    for (const s of para.sentences) {
      sentenceMap.set(s.id, { text: s.text, paragraphId: para.id });

      const sSpan = document.createElement('span');
      sSpan.className = 'sent';
      sSpan.dataset.sid = s.id;
      sSpan.dataset.side = 'source';
      sSpan.dataset.spotApplied = '';
      fillSpanWithSpotlight(sSpan, s.text, '');
      leftBlock.inner.appendChild(sSpan);

      const tSpan = document.createElement('span');
      tSpan.dataset.sid = s.id;
      tSpan.dataset.side = 'target';
      tSpan.dataset.spotApplied = '';
      if (translations[s.id]) {
        tSpan.className = 'sent';
        fillSpanWithSpotlight(tSpan, translations[s.id], '');
      } else {
        tSpan.className = 'sent-skeleton';
        tSpan.title = '等待对齐翻译…';
      }
      rightBlock.inner.appendChild(tSpan);
      spanIndex.set(s.id, { source: sSpan, target: tSpan });
    }

    leftPane.appendChild(leftBlock.outer);
    rightPane.appendChild(rightBlock.outer);
    row.appendChild(leftPane);
    row.appendChild(rightPane);
    frag.appendChild(row);
  }

  deck.appendChild(frag);
  updateProgressUI();
  setupViewportObserver();
}

async function translateParagraph(para, runCacheKey) {
  if (para.skipTranslation || !Array.isArray(para.sentences) || para.sentences.length === 0) return;
  const missing = para.sentences.filter((s) => !translations[s.id]);
  if (missing.length === 0) return;
  if (inFlightPids.has(para.id)) return;

  inFlightPids.add(para.id);
  try {
    const mdCore = globalThis.LuminaCore?.markdown;
    const shouldProtectInline = para.kind !== 'math' && Boolean(mdCore?.protectInlineMarkdown);
    const chunkSize = 12;
    for (let i = 0; i < missing.length; i += chunkSize) {
      if (runCacheKey !== currentDocCacheKey) return;
      const chunk = missing.slice(i, i + chunkSize);

      const protectionMap = new Map();
      const immediateResults = {};
      const itemsToSend = [];

      for (const s of chunk) {
        if (shouldProtectInline) {
          const prot = mdCore.protectInlineMarkdown(s.text);
          if (prot.isPureProtected) {
            immediateResults[s.id] = s.text;
            continue;
          }
          protectionMap.set(s.id, prot);
          itemsToSend.push({ id: s.id, text: prot.protectedText });
        } else {
          itemsToSend.push({ id: s.id, text: s.text });
        }
      }

      for (const [sid, tText] of Object.entries(immediateResults)) {
        translations[sid] = tText;
        updateTranslatedSentenceNode(sid, tText);
      }
      if (itemsToSend.length === 0) {
        if (Object.keys(immediateResults).length > 0) {
          scheduleSaveDocCache(runCacheKey);
          updateProgressUI();
        }
        continue;
      }

      let res = null;
      const maxRetries = 3;
      for (let attempt = 0; attempt < maxRetries; attempt++) {
        if (runCacheKey !== currentDocCacheKey) return;
        res = await sendRuntimeMessage({
          type: 'LUMINA_TRANSLATE_BATCH',
          payload: {
            items: itemsToSend,
            provider: settings.provider,
            targetLang: settings.targetLang,
            style: settings.style
          }
        });
        if (res?.ok) break;
        const errText = String(res?.error || '');
        const retryable = /429|timeout|network|fetch|502|503|504|rate/i.test(errText);
        if (!retryable || attempt === maxRetries - 1) break;
        await new Promise((r) => setTimeout(r, 450 * Math.pow(2, attempt)));
      }
      if (runCacheKey !== currentDocCacheKey) return;
      if (!res?.ok) {
        showBanner(res?.error || '段落翻译失败，请检查模型 API Key 配置。');
        return;
      }
      if (res.data?.fallbackNotice) {
        showBanner(res.data.fallbackNotice);
      }
      const incoming = res.data?.results || {};
      for (const [sid, rawText] of Object.entries(incoming)) {
        const prot = protectionMap.get(sid);
        const restored =
          prot && mdCore?.restoreInlineMarkdown
            ? mdCore.restoreInlineMarkdown(rawText, prot.placeholders)
            : rawText;
        translations[sid] = restored;
        updateTranslatedSentenceNode(sid, restored);
      }
      if (!res.data?.fallbackNotice) {
        scheduleSaveDocCache(runCacheKey);
      }
      updateProgressUI();
    }
  } finally {
    inFlightPids.delete(para.id);
  }
}

function setupViewportObserver() {
  if (intersectionObserver) intersectionObserver.disconnect();
  visiblePids.clear();
  if (!currentDoc) return;
  const runKey = currentDocCacheKey;
  intersectionObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const pid = entry.target.dataset.pid;
        if (!pid) continue;
        if (entry.isIntersecting) {
          visiblePids.add(pid);
          const para = paragraphMap.get(pid);
          if (para && para.sentences.some((s) => !translations[s.id])) {
            void translateParagraph(para, runKey);
          }
        } else {
          visiblePids.delete(pid);
        }
      }
    },
    { rootMargin: '520px 0px' }
  );
  const rows = deck.querySelectorAll('.para-row[data-pid]');
  for (const r of rows) intersectionObserver.observe(r);
}

async function activateDocumentTranslation(initialScrollProgress = 0) {
  if (!currentDoc) return;
  showBanner('');
  translateAllRunning = false;
  inFlightPids.clear();
  currentDocCacheKey = computeDocCacheKey();
  const runKey = currentDocCacheKey;

  const loaded = await globalThis.LuminaDocParser.loadCachedDocTranslations(runKey);
  if (runKey !== currentDocCacheKey) return;
  translations = { ...(translations || {}), ...(loaded || {}) };
  renderDocumentDeck();
  persistCurrentDocToBookshelf();

  if (initialScrollProgress > 0.01) {
    requestAnimationFrame(() => {
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      window.scrollTo({ top: Math.round(maxScroll * initialScrollProgress), behavior: 'instant' });
    });
  }

  // Immediately kick off top 3 paragraphs for instant first-screen experience
  const initial = currentDoc.paragraphs.slice(0, 3);
  for (const p of initial) {
    if (p.sentences.some((s) => !translations[s.id])) {
      void translateParagraph(p, runKey);
    }
  }
}

async function loadDocumentFromBuffer(buffer, fileName, mimeType) {
  showBanner('');
  explainCard.classList.remove('visible', 'is-open', 'is-loading');
  activeSids = [];
  spotlight = null;
  dropTitle.textContent = `正在解析 ${fileName}…`;
  dropSubtitle.textContent = '纯本地离线解析中，请稍候…';
  if (crystalPanel) crystalPanel.classList.add('is-parsing');
  try {
    currentDoc = await globalThis.LuminaDocParser.parseBuffer(buffer, fileName, mimeType, (page, total) => {
      dropTitle.textContent = `正在解析 PDF 第 ${page} / ${total} 页…`;
    });
    const suggestedTarget = currentDoc.detectedLang === 'zh-CN' ? 'en-US' : 'zh-CN';
    if (settings.targetLang !== suggestedTarget) {
      settings.targetLang = suggestedTarget;
      updateToolbarState();
    }
    await activateDocumentTranslation();
  } catch (err) {
    dropTitle.textContent = '将 PDF、Word (.docx) 或 TXT 文件拖拽到页面任意位置';
    dropSubtitle.textContent = '支持 .pdf · .docx · .txt · .md 纯本地解析。';
    showBanner(err?.message || '文档解析失败，请确认文件格式正确。');
  } finally {
    if (crystalPanel) crystalPanel.classList.remove('is-parsing');
  }
}

async function handleFileObject(file) {
  if (!file) return;
  const buf = await file.arrayBuffer();
  await loadDocumentFromBuffer(buf, file.name, file.type);
}

// ---------------------------------------------------------------------------
// Contextual Deep Explain Popover (Right & Left Selection)
// ---------------------------------------------------------------------------
function persistEtymologyExpanded(nextVal) {
  etymologyExpanded = Boolean(nextVal);
  try {
    chrome.storage.local.set({ luminaEtymologyExpanded: etymologyExpanded });
  } catch {
    // ignore
  }
}

function updateExplainBackBtn() {
  if (!explainBackBtn) return;
  if (explainTrail.length > 0) {
    const prev = explainTrail[explainTrail.length - 1];
    const lbl = prev?.data?.word || prev?.params?.selectedText || '返回';
    explainBackBtn.textContent = `← ${lbl}`;
    explainBackBtn.classList.add('visible');
  } else {
    explainBackBtn.textContent = '';
    explainBackBtn.classList.remove('visible');
  }
}

function getExplainLookupEnglishWord(data, params) {
  return (
    extractLookupEnglishWord(data?.word || '') ||
    extractLookupEnglishWord(params?.selectedText || '') ||
    extractLookupEnglishWord(data?.alignedSpan || '') ||
    extractLookupEnglishWord(data?.speakText || '')
  );
}

function buildPhoneticStripElement(word, phoneticUs, phoneticUk, fallbackPhonetic) {
  const us = phoneticUs || (!phoneticUk ? fallbackPhonetic : '');
  const uk = phoneticUk || '';
  if (!us && !uk) return null;
  const row = document.createElement('div');
  row.className = 'phonetic-row';
  const speakWord = word || '';
  // US FIRST, UK SECOND (explicit user requirement)
  const items = [];
  if (us) items.push({ label: '美', accent: 'en-US', ipa: us });
  if (uk) items.push({ label: '英', accent: 'en-GB', ipa: uk });
  items.forEach((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'phonetic-btn';
    btn.title = `点击朗读${item.label}式发音 (${item.accent})`;
    const tag = document.createElement('span');
    tag.className = 'phonetic-tag';
    tag.textContent = item.label;
    const ipa = document.createElement('span');
    ipa.className = 'phonetic-ipa';
    ipa.textContent = item.ipa;
    btn.append(createSpeakerSvg(12), tag, ipa);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (speakWord) void speakText(speakWord, item.accent);
    });
    row.appendChild(btn);
  });
  return row;
}

async function lazyFetchExplainEtymology(lookupWord) {
  if (!lookupWord || !currentExplainState) return;
  const seq = ++etymFetchSeq;
  currentExplainState.loadingEtymology = true;
  renderExplainCardBody(currentExplainState.data, currentExplainState.params);

  const res = await sendRuntimeMessage({
    type: 'LUMINA_WORD_INSIGHTS',
    payload: {
      word: lookupWord,
      includeEtymology: true,
      provider: settings.provider
    }
  });
  if (seq !== etymFetchSeq || !currentExplainState) return;
  currentExplainState.loadingEtymology = false;
  if (res?.ok && res.data) {
    if (res.data.phoneticUs && !currentExplainState.data.phoneticUs) {
      currentExplainState.data.phoneticUs = res.data.phoneticUs;
    }
    if (res.data.phoneticUk && !currentExplainState.data.phoneticUk) {
      currentExplainState.data.phoneticUk = res.data.phoneticUk;
    }
    if (res.data.etymology) {
      currentExplainState.data.etymology = res.data.etymology;
    }
  }
  renderExplainCardBody(currentExplainState.data, currentExplainState.params);
}

function jumpExplainToCognate(cognateWord) {
  const clean = extractLookupEnglishWord(cognateWord);
  if (!clean || !currentExplainState) return;
  explainTrail.push({
    params: currentExplainState.params,
    data: currentExplainState.data
  });
  if (explainTrail.length > 8) explainTrail.shift();
  updateExplainBackBtn();
  void openExplainPopover({
    selectedText: clean,
    side: 'source',
    sentenceId: null,
    sentenceText: '',
    pairedSentenceText: '',
    standaloneWord: true,
    preservePosition: true,
    keepTrail: true
  });
}

function stepBackExplainTrail() {
  if (explainTrail.length === 0) return;
  const prev = explainTrail.pop();
  updateExplainBackBtn();
  if (!prev) return;
  currentExplainState = { params: prev.params, data: prev.data, loadingEtymology: false };
  currentExplainSelection = { text: prev.params.selectedText, side: prev.params.side };
  explainWord.textContent = prev.data.word || prev.params.selectedText;
  if (prev.data.partOfSpeech) {
    explainPos.textContent = prev.data.partOfSpeech;
    explainPos.style.display = 'inline-block';
  } else {
    explainPos.style.display = 'none';
  }
  explainYoudaoLink.href = `https://dict.youdao.com/w/${encodeURIComponent(prev.data.alignedSpan || prev.params.selectedText)}/`;
  updateExplainVocabButton();
  renderExplainCardBody(prev.data, prev.params);
  if (prev.data.alignedSpan && prev.params.sentenceId) {
    spotlight = {
      targetSide: prev.params.side === 'target' ? 'source' : 'target',
      sid: prev.params.sentenceId,
      phrase: prev.data.alignedSpan
    };
    applyHighlightClasses();
  }
}

function renderExplainCardBody(data, paramsOrSide, animateEtymOpen = false) {
  const params = typeof paramsOrSide === 'string' ? { side: paramsOrSide } : (paramsOrSide || {});
  const side = params.side === 'source' ? 'source' : 'target';
  const lookupWord = getExplainLookupEnglishWord(data, params);
  explainBody.textContent = '';

  const phoneticEl = buildPhoneticStripElement(lookupWord, data.phoneticUs, data.phoneticUk, data.phonetic);

  // 1. Top aligned expression + US-first dual phonetics
  if (data.alignedSpan) {
    const box = document.createElement('div');
    box.className = 'aligned-box';
    const left = document.createElement('div');
    left.style.minWidth = '0';
    const lbl = document.createElement('span');
    lbl.className = 'aligned-label';
    lbl.textContent = params.standaloneWord
      ? '核心对应词义'
      : side === 'target'
        ? '对应原文表达（左侧已高亮）'
        : '对应译文表达（右侧已高亮）';
    const row = document.createElement('div');
    const val = document.createElement('span');
    val.className = 'aligned-val';
    val.textContent = data.alignedSpan;
    row.appendChild(val);
    left.appendChild(lbl);
    left.appendChild(row);
    if (phoneticEl) {
      left.appendChild(phoneticEl);
    }

    const spk = document.createElement('button');
    spk.type = 'button';
    spk.className = 'glass-btn';
    spk.style.padding = '5px 9px';
    spk.style.flexShrink = '0';
    spk.textContent = '朗读';
    spk.addEventListener('click', () => {
      void speakText(data.speakText || data.alignedSpan, data.speakLang || 'en-US');
    });

    box.appendChild(left);
    box.appendChild(spk);
    explainBody.appendChild(box);
  } else if (phoneticEl) {
    explainBody.appendChild(phoneticEl);
  }

  // 2. Collapsible Word Root/Affix Etymology Block — AT THE VERY TOP RIGHT BELOW PHONETICS (before 语境深度释义)
  if (lookupWord) {
    const etymBox = document.createElement('div');
    etymBox.className = 'etym-box';

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = `etym-toggle${etymologyExpanded ? ' expanded' : ''}`;
    toggle.setAttribute('aria-expanded', etymologyExpanded ? 'true' : 'false');

    const leftSpan = document.createElement('span');
    leftSpan.className = 'etym-toggle-left';
    const previewFormula =
      data.etymology?.parts?.length > 0 ? data.etymology.parts.map((p) => p.text).join(' + ') : '';
    leftSpan.textContent = etymologyExpanded
      ? '词根词缀记忆法'
      : previewFormula
        ? `词根词缀 · ${previewFormula}`
        : '词根词缀记忆法 · 点击展开';

    const caret = document.createElement('span');
    caret.className = 'etym-caret';
    caret.textContent = '▾';
    toggle.append(leftSpan, caret);
    toggle.addEventListener('click', () => {
      const nextExpanded = !etymologyExpanded;
      persistEtymologyExpanded(nextExpanded);
      if (nextExpanded) {
        if (!data.etymology && !currentExplainState?.loadingEtymology) {
          void lazyFetchExplainEtymology(lookupWord);
        } else {
          renderExplainCardBody(data, params, true);
        }
      } else {
        toggle.classList.remove('expanded');
        toggle.setAttribute('aria-expanded', 'false');
        leftSpan.textContent = previewFormula ? `词根词缀 · ${previewFormula}` : '词根词缀记忆法 · 点击展开';
        collapse.classList.remove('is-open');
      }
    });
    etymBox.appendChild(toggle);

    const collapse = document.createElement('div');
    collapse.className = `etym-collapse${etymologyExpanded && !animateEtymOpen ? ' is-open' : ''}`;
    const collapseInner = document.createElement('div');
    collapseInner.className = 'etym-collapse-inner';

    if (etymologyExpanded) {
      const body = document.createElement('div');
      body.className = 'etym-body';
      if (currentExplainState?.loadingEtymology && !data.etymology) {
        const loading = document.createElement('div');
        loading.className = 'etym-gloss';
        loading.textContent = '正在拆解词根词缀…';
        body.appendChild(loading);
      } else if (data.etymology) {
        const etym = data.etymology;
        if (Array.isArray(etym.parts) && etym.parts.length > 0) {
          const formula = document.createElement('div');
          formula.className = 'etym-formula';
          etym.parts.forEach((part, idx) => {
            if (idx > 0) {
              const plus = document.createElement('span');
              plus.className = 'etym-plus';
              plus.textContent = '+';
              formula.appendChild(plus);
            }
            const span = document.createElement('span');
            if (part.kind === 'root') span.className = 'etym-part-root';
            span.textContent = part.text;
            formula.appendChild(span);
            if (part.gloss) {
              const g = document.createElement('span');
              g.className = 'etym-gloss';
              g.textContent = `(${part.gloss})`;
              formula.appendChild(g);
            }
          });
          body.appendChild(formula);
        }
        if (etym.mnemonic) {
          const mn = document.createElement('div');
          mn.className = 'etym-mnemonic';
          mn.textContent = etym.mnemonic;
          body.appendChild(mn);
        }
        if (Array.isArray(etym.cognates) && etym.cognates.length > 0) {
          const cogRow = document.createElement('div');
          cogRow.className = 'cognate-row';
          const lbl = document.createElement('span');
          lbl.textContent = '同根';
          cogRow.appendChild(lbl);
          etym.cognates.forEach((cog) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'cognate-btn';
            btn.title = `点击跳转到同根词 ${cog.word}`;
            btn.appendChild(document.createTextNode(cog.word));
            if (cog.gloss) {
              const g = document.createElement('span');
              g.className = 'cognate-gloss';
              g.textContent = cog.gloss;
              btn.appendChild(g);
            }
            btn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              jumpExplainToCognate(cog.word);
            });
            cogRow.appendChild(btn);
          });
          body.appendChild(cogRow);
        }
      } else {
        const empty = document.createElement('div');
        empty.className = 'etym-gloss';
        empty.textContent = '暂未获取到词根拆解，请稍后重试。';
        body.appendChild(empty);
      }
      collapseInner.appendChild(body);
    }
    collapse.appendChild(collapseInner);
    etymBox.appendChild(collapse);
    explainBody.appendChild(etymBox);
    if (etymologyExpanded && animateEtymOpen) {
      requestAnimationFrame(() => collapse.classList.add('is-open'));
    }
  }

  // 3. Contextual Meaning
  if (data.contextualMeaning) {
    const sec = document.createElement('div');
    const t = document.createElement('div');
    t.className = 'sec-title';
    t.textContent = params.standaloneWord ? '核心释义与用法' : '语境深度释义';
    const p = document.createElement('div');
    p.textContent = data.contextualMeaning;
    sec.appendChild(t);
    sec.appendChild(p);
    explainBody.appendChild(sec);
  }

  if (data.nuance) {
    const sec = document.createElement('div');
    const t = document.createElement('div');
    t.className = 'sec-title';
    t.textContent = '辨析与地道搭配';
    const p = document.createElement('div');
    p.style.color = 'var(--muted)';
    p.textContent = data.nuance;
    sec.appendChild(t);
    sec.appendChild(p);
    explainBody.appendChild(sec);
  }

  if (Array.isArray(data.examples) && data.examples.length > 0) {
    const sec = document.createElement('div');
    const t = document.createElement('div');
    t.className = 'sec-title';
    t.textContent = '语境例句';
    sec.appendChild(t);

    for (const ex of data.examples) {
      const item = document.createElement('div');
      item.className = 'ex-item';
      item.style.marginTop = '6px';
      const txtWrap = document.createElement('div');
      if (ex.en) {
        const enDiv = document.createElement('div');
        enDiv.textContent = ex.en;
        txtWrap.appendChild(enDiv);
      }
      if (ex.zh) {
        const zhDiv = document.createElement('div');
        zhDiv.className = 'ex-zh';
        zhDiv.textContent = ex.zh;
        txtWrap.appendChild(zhDiv);
      }
      item.appendChild(txtWrap);

      if (ex.en) {
        const exSpk = document.createElement('button');
        exSpk.type = 'button';
        exSpk.className = 'mini-btn';
        exSpk.title = '朗读例句';
        exSpk.appendChild(createSpeakerSvg(14));
        exSpk.addEventListener('click', () => void speakText(ex.en, settings.tts?.englishAccent || 'en-US'));
        item.appendChild(exSpk);
      }
      sec.appendChild(item);
    }
    explainBody.appendChild(sec);
  }
}

async function openExplainPopover(params) {
  const seq = ++explainSeq;
  etymFetchSeq += 1;
  if (!params.keepTrail) {
    explainTrail = [];
    updateExplainBackBtn();
  }
  currentExplainSelection = { text: params.selectedText, side: params.side };
  currentExplainState = null;

  applyExplainSize();
  if (!params.preservePosition) {
    const cardW = Math.min(explainSize.width || 386, window.innerWidth - 24);
    const cardH = explainSize.height || 360;
    const x = Math.max(12, Math.min(window.innerWidth - cardW - 12, (params.x || window.innerWidth / 2) - cardW / 2));
    const y = Math.max(66, Math.min(window.innerHeight - Math.min(cardH, window.innerHeight - 80), (params.y || 140) + 12));
    explainCard.style.left = `${x}px`;
    explainCard.style.top = `${y}px`;
    const ox = Math.max(20, Math.min(cardW - 20, Math.round((params.x || x + cardW / 2) - x)));
    const oy = Math.max(12, Math.min(cardH - 12, Math.round((params.y || y) - y)));
    explainCard.style.transformOrigin = `${ox}px ${oy}px`;
  }
  const wasVisible = explainCard.classList.contains('visible');
  explainCard.classList.add('is-open', 'is-loading');
  if (!wasVisible) {
    explainCard.classList.remove('visible');
    requestAnimationFrame(() => {
      if (explainCard.classList.contains('is-open')) {
        explainCard.classList.add('visible');
      }
    });
  } else {
    explainCard.classList.add('visible');
  }

  explainWord.textContent = params.selectedText;
  explainPos.style.display = 'none';
  explainYoudaoLink.href = `https://dict.youdao.com/w/${encodeURIComponent(params.selectedText)}/`;
  explainBody.textContent = params.standaloneWord
    ? `正在解析同根词 ${params.selectedText} 的释义与音标…`
    : '正在结合双语上下文生成深度释义并定位对应表达…';

  const res = await sendRuntimeMessage({
    type: 'LUMINA_EXPLAIN',
    payload: {
      selectedText: params.selectedText,
      side: params.side,
      sentenceText: params.sentenceText,
      pairedSentenceText: params.pairedSentenceText,
      provider: settings.provider,
      includeEtymology: etymologyExpanded,
      standaloneWord: Boolean(params.standaloneWord)
    }
  });

  if (seq !== explainSeq) return;
  explainCard.classList.remove('is-loading');
  if (!res?.ok || !res.data) {
    explainBody.textContent = res?.error || '深度解析失败，请检查大模型 API Key 设置。';
    return;
  }

  const data = res.data;
  currentExplainState = { params, data, loadingEtymology: false };
  explainWord.textContent = data.word || params.selectedText;
  if (data.partOfSpeech) {
    explainPos.textContent = data.partOfSpeech;
    explainPos.style.display = 'inline-block';
  }
  explainYoudaoLink.href = `https://dict.youdao.com/w/${encodeURIComponent(data.alignedSpan || params.selectedText)}/`;
  updateExplainVocabButton();
  renderExplainCardBody(data, params);

  if (data.alignedSpan && params.sentenceId && !params.standaloneWord) {
    spotlight = {
      targetSide: params.side === 'target' ? 'source' : 'target',
      sid: params.sentenceId,
      phrase: data.alignedSpan
    };
    applyHighlightClasses();
  }
}

// Deck event delegation: hover, click, and selection bidirectional highlighting
deck.addEventListener('mouseover', (e) => {
  const span = e.target.closest?.('span.sent[data-sid]');
  if (span) setHoverSid(span.dataset.sid);
});

deck.addEventListener('mouseout', (e) => {
  if (!deck.contains(e.relatedTarget)) setHoverSid(null);
});

deck.addEventListener('click', (e) => {
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed) return;
  const span = e.target.closest?.('span.sent[data-sid]');
  if (!span) return;
  const sid = span.dataset.sid;
  const side = span.dataset.side;
  activeSids = [sid];
  spotlight = null;
  applyHighlightClasses();

  const opp = side === 'source' ? spanIndex.get(sid)?.target : spanIndex.get(sid)?.source;
  opp?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

deck.addEventListener('mouseup', () => {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
  const selectedText = sel.toString().trim();
  if (!selectedText || selectedText.length > 360) return;

  const range = sel.getRangeAt(0);
  const common = range.commonAncestorContainer;
  if (!deck.contains(common)) return;

  const ids = [];
  let detectedSide = null;
  const commonEl = common.nodeType === Node.ELEMENT_NODE ? common : common.parentElement;
  const directSpan = commonEl?.closest?.('span.sent[data-sid]');
  if (directSpan && deck.contains(directSpan)) {
    ids.push(directSpan.dataset.sid);
    detectedSide = directSpan.dataset.side;
  } else {
    const scopeRoot = commonEl?.closest?.('.para-row') || deck;
    const spans = scopeRoot.querySelectorAll('span.sent[data-sid]');
    for (const sp of spans) {
      if (range.intersectsNode(sp)) {
        const sid = sp.dataset.sid;
        const side = sp.dataset.side;
        if (sid && !ids.includes(sid)) {
          if (!detectedSide && side) detectedSide = side;
          if (!side || side === detectedSide) ids.push(sid);
        }
      }
    }
  }
  if (ids.length === 0 || !detectedSide) return;

  activeSids = ids;
  applyHighlightClasses();

  const primarySid = ids[0];
  const opp = detectedSide === 'source' ? spanIndex.get(primarySid)?.target : spanIndex.get(primarySid)?.source;
  opp?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  const rect = range.getBoundingClientRect();
  const srcSentence = sentenceMap.get(primarySid)?.text || '';
  const tgtSentence = translations[primarySid] || '';

  if (detectedSide === 'target' || selectedText.length <= 60) {
    void openExplainPopover({
      selectedText,
      side: detectedSide,
      sentenceId: primarySid,
      sentenceText: detectedSide === 'target' ? tgtSentence : srcSentence,
      pairedSentenceText: detectedSide === 'target' ? srcSentence : tgtSentence,
      x: rect.left + rect.width / 2,
      y: rect.bottom
    });
  }
});

// Controls
openFileBtn.addEventListener('click', () => fileInput.click());
dropzone.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  if (f) void handleFileObject(f);
  e.target.value = '';
});

swapDirBtn.addEventListener('click', () => {
  const isToZh = (settings.targetLang || 'zh-CN').startsWith('zh');
  settings.targetLang = isToZh ? 'en-US' : 'zh-CN';
  updateToolbarState();
  void sendRuntimeMessage({ type: 'LUMINA_UPDATE_PREF', payload: { targetLang: settings.targetLang } });
  if (currentDoc) void activateDocumentTranslation();
});

providerSelect.addEventListener('change', () => {
  settings.provider = providerSelect.value;
  void sendRuntimeMessage({ type: 'LUMINA_UPDATE_PREF', payload: { provider: settings.provider } });
  if (currentDoc) void activateDocumentTranslation();
});

translateAllBtn.addEventListener('click', async () => {
  if (!currentDoc) return;
  if (translateAllRunning) {
    translateAllRunning = false;
    updateProgressUI();
    return;
  }
  translateAllRunning = true;
  updateProgressUI();
  const runKey = currentDocCacheKey;
  const isFree = settings.provider === 'bing' || settings.provider === 'google';
  const concurrency = isFree ? 4 : 3;

  const pickNextParagraph = () => {
    if (!currentDoc || runKey !== currentDocCacheKey) return null;
    // Priority 0: visible viewport paragraphs (+/- 1 viewport buffer)
    for (const p of currentDoc.paragraphs) {
      if (visiblePids.has(p.id) && !inFlightPids.has(p.id) && p.sentences.some((s) => !translations[s.id])) {
        return p;
      }
    }
    // Priority 1: remaining offscreen paragraphs in reading order
    for (const p of currentDoc.paragraphs) {
      if (!inFlightPids.has(p.id) && p.sentences.some((s) => !translations[s.id])) {
        return p;
      }
    }
    return null;
  };

  const workers = Array.from({ length: concurrency }, async () => {
    while (translateAllRunning && runKey === currentDocCacheKey) {
      const nextPara = pickNextParagraph();
      if (!nextPara) break;
      await translateParagraph(nextPara, runKey);
    }
  });
  await Promise.all(workers);
  translateAllRunning = false;
  updateProgressUI();
});

function updatePrivacyModeUI() {
  if (privacyModeBtn) {
    privacyModeBtn.classList.toggle('is-privacy', privacyMode);
    privacyModeBtn.textContent = privacyMode ? '隐私不落盘' : '隐私模式';
  }
  if (exportPrivacyToggle) {
    exportPrivacyToggle.classList.toggle('is-privacy', privacyMode);
    exportPrivacyToggle.textContent = privacyMode ? '已开启隐私不落盘' : '开启隐私不落盘';
  }
}

function togglePrivacyMode() {
  privacyMode = !privacyMode;
  updatePrivacyModeUI();
  setStatus(
    privacyMode
      ? '已开启隐私不落盘模式：当前文档与译文仅保存在内存中，关闭页面即销毁。'
      : '已关闭隐私不落盘模式，恢复本地书架自动缓存。',
    false
  );
}

privacyModeBtn?.addEventListener('click', togglePrivacyMode);
exportPrivacyToggle?.addEventListener('click', togglePrivacyMode);

function triggerLocalBlobDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 15000);
}

function collectLoadedKatexCss() {
  try {
    const parts = [];
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        const rules = sheet.cssRules;
        if (!rules) continue;
        for (const rule of Array.from(rules)) {
          if (rule.cssText.includes('.katex')) parts.push(rule.cssText);
        }
      } catch {
        // ignore unreadable sheet
      }
    }
    return parts.join('\n');
  } catch {
    return '';
  }
}

function printHtmlViaHiddenIframe(html, runAutoFit) {
  return new Promise((resolve, reject) => {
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
      setTimeout(() => iframe.remove(), 1200);
    };

    iframe.onload = () => {
      try {
        const win = iframe.contentWindow;
        const iDoc = iframe.contentDocument;
        if (!win || !iDoc) {
          cleanup();
          reject(new Error('无法初始化本地打印容器。'));
          return;
        }
        if (runAutoFit && globalThis.LuminaCore?.exporter?.autoFitSelectableOverlayDoc) {
          globalThis.LuminaCore.exporter.autoFitSelectableOverlayDoc(iDoc);
        }
        win.onafterprint = () => cleanup();
        setTimeout(() => {
          try {
            win.focus();
            win.print();
            resolve();
            setTimeout(cleanup, 60000);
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

function setExportStatus(msg, isError) {
  if (!exportStatusBox) return;
  if (!msg) {
    exportStatusBox.className = 'export-status';
    exportStatusBox.textContent = '';
    return;
  }
  exportStatusBox.textContent = msg;
  exportStatusBox.className = isError ? 'export-status visible is-error' : 'export-status visible';
}

function openExportModal() {
  if (!currentDoc || !exportModalOverlay) return;
  const { done, total } = countTranslated();
  if (exportModalSub) {
    exportModalSub.textContent = `${currentDoc.fileName} · 已译 ${done} / ${total} 句`;
  }
  const hasBuf = Boolean(currentDoc.sourceBuffer);
  const hasDocxTargets = currentDoc.paragraphs.some((p) => Boolean(p.docxTarget));
  const hasPdfBoxes = currentDoc.paragraphs.some((p) => Boolean(p.pdfBoxes?.length));

  if (exportNoBufferWarn) {
    exportNoBufferWarn.classList.toggle(
      'visible',
      (currentDoc.format === 'docx' || currentDoc.format === 'pdf') && !hasBuf
    );
  }
  if (exportOrigFmtDesc) {
    if (currentDoc.format === 'docx') {
      exportOrigFmtDesc.textContent =
        hasBuf && hasDocxTargets
          ? 'Word (.docx · 原地无损保留图片/表格/页眉页脚/文本框/脚注)'
          : 'Word (.docx · 结构化重建)';
    } else if (currentDoc.format === 'pdf') {
      exportOrigFmtDesc.textContent =
        hasBuf && hasPdfBoxes
          ? 'PDF (.pdf · 保留每页插图与双栏绝对坐标版面)'
          : 'PDF (本地打印排版引擎)';
    } else if (currentDoc.format === 'md') {
      exportOrigFmtDesc.textContent = 'Markdown (.md · 完整保留公式、表格与代码块排版)';
    } else {
      exportOrigFmtDesc.textContent = '纯文本 (.txt)';
    }
  }
  if (exportDocxFmtDesc) {
    exportDocxFmtDesc.textContent =
      currentDoc.format === 'docx' && hasBuf
        ? '原地无损回写原 DOCX（含页眉页脚、文本框、脚注与插图）'
        : '离线生成标准排版 Word（含标题、表格、列表与代码块）';
  }
  if (exportPdfFmtDesc) {
    exportPdfFmtDesc.textContent =
      currentDoc.format === 'pdf' && hasBuf
        ? '一键下载 .pdf：保留每页原插图与双栏绝对坐标版面'
        : '通过本地排版打印引擎另存高清 PDF（支持公式与表格）';
  }
  setExportStatus('', false);
  updatePrivacyModeUI();
  exportModalOverlay.classList.add('visible');
}

function closeExportModal() {
  if (exportRunning || !exportModalOverlay) return;
  exportModalOverlay.classList.remove('visible');
}

document.querySelectorAll('[data-export-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (exportRunning) return;
    selectedExportMode = btn.getAttribute('data-export-mode') || 'translated';
    document.querySelectorAll('[data-export-mode]').forEach((el) => {
      el.classList.toggle('active', el === btn);
    });
  });
});

document.querySelectorAll('[data-export-fmt]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (exportRunning) return;
    selectedExportFormat = btn.getAttribute('data-export-fmt') || 'original';
    document.querySelectorAll('[data-export-fmt]').forEach((el) => {
      el.classList.toggle('active', el === btn);
    });
  });
});

exportCloseBtn?.addEventListener('click', closeExportModal);
exportCancelBtn?.addEventListener('click', closeExportModal);
exportModalOverlay?.addEventListener('click', (e) => {
  if (e.target === exportModalOverlay) closeExportModal();
});

async function runOfflineExport() {
  if (!currentDoc || exportRunning) return;
  const exp = globalThis.LuminaCore?.exporter;
  if (!exp) {
    setExportStatus('缺少离线导出核心模块，请重新加载扩展。', true);
    return;
  }

  exportRunning = true;
  if (exportRunBtn) {
    exportRunBtn.disabled = true;
    exportRunBtn.textContent = '正在本地生成…';
  }
  setExportStatus('正在纯本地离线组装文件…', false);

  try {
    const targetFmt = selectedExportFormat === 'original' ? currentDoc.format : selectedExportFormat;
    const fileName = exp.buildExportFileName(
      currentDoc.fileName,
      selectedExportFormat,
      selectedExportMode,
      currentDoc.format
    );
    const hasDocxTargets = currentDoc.paragraphs.some((p) => Boolean(p.docxTarget));
    const hasPdfBoxes = currentDoc.paragraphs.some((p) => Boolean(p.pdfBoxes?.length));

    if (targetFmt === 'md') {
      const md = exp.exportMarkdownText({
        doc: currentDoc,
        translations,
        mode: selectedExportMode,
        appVersion: globalThis.LuminaCore?.version || '2.1.11'
      });
      triggerLocalBlobDownload(new Blob([md], { type: 'text/markdown;charset=utf-8' }), fileName);
      setExportStatus(`已离线保存 ${fileName}`, false);
    } else if (targetFmt === 'txt') {
      const txt = exp.exportPlainText({ doc: currentDoc, translations, mode: selectedExportMode });
      triggerLocalBlobDownload(new Blob([txt], { type: 'text/plain;charset=utf-8' }), fileName);
      setExportStatus(`已离线保存 ${fileName}`, false);
    } else if (targetFmt === 'html') {
      const html = exp.exportStandaloneHtml({
        doc: currentDoc,
        translations,
        mode: selectedExportMode,
        katex: globalThis.katex,
        katexCssText: collectLoadedKatexCss(),
        autoPrintToolbar: false
      });
      triggerLocalBlobDownload(new Blob([html], { type: 'text/html;charset=utf-8' }), fileName);
      setExportStatus(`已离线保存单文件网页 ${fileName}`, false);
    } else if (targetFmt === 'docx') {
      if (typeof globalThis.JSZip === 'undefined') {
        throw new Error('缺少本地 JSZip 模块，请重新加载扩展包。');
      }
      let bytes;
      if (
        currentDoc.format === 'docx' &&
        currentDoc.sourceBuffer &&
        hasDocxTargets &&
        selectedExportMode !== 'bilingual-side'
      ) {
        setExportStatus('正在原地回写 OOXML（保留图片、页眉页脚、文本框与脚注）…', false);
        bytes = await exp.exportDocxInPlace({
          JSZip: globalThis.JSZip,
          sourceBuffer: currentDoc.sourceBuffer,
          doc: currentDoc,
          translations,
          mode: selectedExportMode
        });
      } else {
        setExportStatus('正在离线构建结构化 Word (.docx)…', false);
        bytes = await exp.exportFreshDocx({
          JSZip: globalThis.JSZip,
          doc: currentDoc,
          translations,
          mode: selectedExportMode
        });
      }
      triggerLocalBlobDownload(
        new Blob([bytes], {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        }),
        fileName
      );
      setExportStatus(`已离线保存 ${fileName}`, false);
    } else if (targetFmt === 'pdf') {
      if (currentDoc.format === 'pdf' && currentDoc.sourceBuffer && hasPdfBoxes) {
        const pdfjs = await globalThis.LuminaDocParser.loadPdfJs();
        const loadingTask = pdfjs.getDocument(
          globalThis.LuminaDocParser.buildPdfDocumentOptions(pdfjs, currentDoc.sourceBuffer)
        );
        try {
          const pdfDoc = await loadingTask.promise;
          const overlayParagraphs = currentDoc.paragraphs.map((p) => ({
            id: p.id,
            kind: p.kind,
            pageNumber: p.pageNumber,
            text: p.text,
            translatedText: exp.getParagraphTranslatedText(p, translations, false),
            pdfBoxes: p.pdfBoxes
          }));
          const pdfBytes = await exp.renderLayoutPreservedPdfBinary({
            pdfDoc,
            paragraphs: overlayParagraphs,
            mode: selectedExportMode,
            scale: 2.0,
            onProgress: (pg, total) => setExportStatus(`正在本地合成原版面 PDF（第 ${pg} / ${total} 页）…`, false)
          });
          triggerLocalBlobDownload(new Blob([pdfBytes], { type: 'application/pdf' }), fileName);
          setExportStatus(`已离线保存原版面 PDF：${fileName}`, false);
        } finally {
          if (loadingTask && typeof loadingTask.destroy === 'function') {
            await loadingTask.destroy().catch(() => {});
          }
        }
      } else {
        const html = exp.exportStandaloneHtml({
          doc: currentDoc,
          translations,
          mode: selectedExportMode,
          katex: globalThis.katex,
          katexCssText: collectLoadedKatexCss(),
          autoPrintToolbar: false
        });
        setExportStatus('正在呼出本地打印窗口…', false);
        await printHtmlViaHiddenIframe(html, false);
        setExportStatus('已呼出本地打印窗口，请选择“另存为 PDF”。', false);
      }
    } else if (targetFmt === 'pdf-print') {
      if (currentDoc.format === 'pdf' && currentDoc.sourceBuffer && hasPdfBoxes) {
        const pdfjs = await globalThis.LuminaDocParser.loadPdfJs();
        const loadingTask = pdfjs.getDocument(
          globalThis.LuminaDocParser.buildPdfDocumentOptions(pdfjs, currentDoc.sourceBuffer)
        );
        try {
          const pdfDoc = await loadingTask.promise;
          const overlayParagraphs = currentDoc.paragraphs.map((p) => ({
            id: p.id,
            kind: p.kind,
            pageNumber: p.pageNumber,
            text: p.text,
            translatedText: exp.getParagraphTranslatedText(p, translations, false),
            pdfBoxes: p.pdfBoxes
          }));
          const overlayHtml = await exp.renderSelectablePdfOverlayPrintHtml({
            pdfDoc,
            paragraphs: overlayParagraphs,
            fileName: currentDoc.fileName,
            mode: selectedExportMode,
            scale: 1.8,
            onProgress: (pg, total) => setExportStatus(`正在生成可复制文字版面（第 ${pg} / ${total} 页）…`, false)
          });
          setExportStatus('正在呼出本地打印窗口（文字可搜索/复制）…', false);
          await printHtmlViaHiddenIframe(overlayHtml, true);
          setExportStatus('已呼出本地打印窗口，请选择“另存为 PDF”。', false);
        } finally {
          if (loadingTask && typeof loadingTask.destroy === 'function') {
            await loadingTask.destroy().catch(() => {});
          }
        }
      } else {
        const html = exp.exportStandaloneHtml({
          doc: currentDoc,
          translations,
          mode: selectedExportMode,
          katex: globalThis.katex,
          katexCssText: collectLoadedKatexCss(),
          autoPrintToolbar: false
        });
        setExportStatus('正在呼出本地打印窗口…', false);
        await printHtmlViaHiddenIframe(html, false);
        setExportStatus('已呼出本地打印窗口，请选择“另存为 PDF”。', false);
      }
    }
  } catch (err) {
    setExportStatus(err?.message || '离线导出失败，请重试。', true);
  } finally {
    exportRunning = false;
    if (exportRunBtn) {
      exportRunBtn.disabled = false;
      exportRunBtn.textContent = '立即离线保存';
    }
  }
}

exportRunBtn?.addEventListener('click', () => void runOfflineExport());

async function renderBookshelfDrawer() {
  if (!bookshelfList || !globalThis.LuminaCore?.db?.listReaderDocuments) return;
  bookshelfList.textContent = '';
  const docs = await globalThis.LuminaCore.db.listReaderDocuments(20).catch(() => []);
  if (!docs.length) {
    const empty = document.createElement('span');
    empty.className = 'bookshelf-item-meta';
    empty.textContent = '暂无历史阅读文档，导入 PDF / Word / TXT 后将自动保存在本地书架。';
    bookshelfList.appendChild(empty);
    return;
  }
  for (const doc of docs) {
    const chip = document.createElement('div');
    chip.className = 'bookshelf-item';
    const title = document.createElement('span');
    title.textContent = doc.fileName || '未命名文档';
    const pct = Math.round((Number(doc.scrollProgress || 0)) * 100);
    const meta = document.createElement('span');
    meta.className = 'bookshelf-item-meta';
    meta.textContent = `${doc.sentenceCount || 0} 句 · 读至 ${pct}%`;
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'bookshelf-del';
    del.title = '从书架删除';
    del.textContent = '×';
    del.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      await globalThis.LuminaCore.db.deleteReaderDocument(doc.id).catch(() => {});
      void renderBookshelfDrawer();
    });
    chip.addEventListener('click', async () => {
      const full = await globalThis.LuminaCore.db.getReaderDocument(doc.id).catch(() => null);
      if (!full || !Array.isArray(full.paragraphs)) return;
      currentDoc = {
        id: full.id,
        fileName: full.fileName,
        format: full.format,
        fileSize: full.fileSize || 0,
        pageCount: full.pageCount || 1,
        charCount: full.charCount || 0,
        sentenceCount: full.sentenceCount || 0,
        detectedLang: full.detectedLang || 'en-US',
        paragraphs: full.paragraphs
      };
      translations = { ...(full.translations || {}) };
      bookshelfDrawer?.classList.remove('visible');
      await activateDocumentTranslation(Number(full.scrollProgress || 0));
    });
    chip.append(title, meta, del);
    bookshelfList.appendChild(chip);
  }
}

bookshelfBtn?.addEventListener('click', () => {
  if (!bookshelfDrawer) return;
  const open = !bookshelfDrawer.classList.contains('visible');
  bookshelfDrawer.classList.toggle('visible', open);
  if (open) void renderBookshelfDrawer();
});
closeBookshelfBtn?.addEventListener('click', () => bookshelfDrawer?.classList.remove('visible'));
exportMdBtn?.addEventListener('click', openExportModal);

window.addEventListener(
  'scroll',
  () => {
    if (!currentDoc) return;
    if (scrollSaveTimer) clearTimeout(scrollSaveTimer);
    scrollSaveTimer = setTimeout(() => persistCurrentDocToBookshelf(), 650);
  },
  { passive: true }
);

const openVocabBtn = document.getElementById('openVocabBtn');
if (openVocabBtn) {
  openVocabBtn.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'LUMINA_OPEN_VOCAB' }));
}
openOptionsBtn.addEventListener('click', () => chrome.runtime.openOptionsPage());

// Prism Crystal Vocabulary Bookmark inside Document Reader Explain Popover
const explainVocabBtn = document.getElementById('explainVocabBtn');
let readerVocabMap = new Map();
let readerDefaultFavoriteBookId = 'my-favorites';
let readerCustomBooks = [];
let readerPresetBookOverrides = {};
const readerPresetCheckCache = new Map();
const readerPresetCheckPending = new Set();

function getReaderPresetBookName(bookId) {
  const meta = globalThis.LuminaCore?.defaultFavorite?.getPresetWordbookMeta?.(bookId);
  if (meta?.name) return meta.name;
  const fallback = {
    'preset-primary': '小学核心词汇',
    'preset-junior': '初中中考核心词',
    'preset-senior': '高中高考核心词',
    'preset-cet4': '大学英语四级 (CET-4)',
    'preset-cet6': '大学英语六级 (CET-6)',
    'preset-kaoyan': '考研英语核心词',
    'preset-toefl': '托福核心词汇 (TOEFL)',
    'preset-toefl-xdf': '新东方托福核心 · 词以类记',
    'preset-ielts': '雅思核心词汇 (IELTS)',
    'preset-gre': 'GRE 红宝书精选',
    'preset-toeic': '托业商务全量词 (TOEIC)'
  };
  return fallback[bookId] || '';
}

function normalizeReaderVocabKey(text) {
  return String(text || '')
    .trim()
    .replace(/^[\s"'`“”‘’.,!?;:()[\]{}<>]+|[\s"'`“”‘’.,!?;:()[\]{}<>]+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function getReaderFavoriteBookMeta() {
  if (readerDefaultFavoriteBookId && readerDefaultFavoriteBookId !== 'my-favorites') {
    const book = readerCustomBooks.find((b) => b && b.id === readerDefaultFavoriteBookId);
    if (book) {
      const wordSet = new Set();
      for (const item of Array.isArray(book.words) ? book.words : []) {
        const w = Array.isArray(item) ? item[0] : item;
        const k = normalizeReaderVocabKey(w);
        if (k) wordSet.add(k);
      }
      return {
        id: book.id,
        name: String(book.name || '自定义单词本'),
        isCustom: true,
        isPreset: false,
        wordSet
      };
    }
    const presetName = getReaderPresetBookName(readerDefaultFavoriteBookId);
    if (presetName) {
      return {
        id: readerDefaultFavoriteBookId,
        name: presetName,
        isCustom: false,
        isPreset: true,
        wordSet: null
      };
    }
  }
  return {
    id: 'my-favorites',
    name: '我的生词本',
    isCustom: false,
    isPreset: false,
    wordSet: null
  };
}

function requestReaderPresetWordCheck(bookId, key) {
  if (!bookId || !key) return;
  const cacheKey = `${bookId}:${key}`;
  if (readerPresetCheckCache.has(cacheKey) || readerPresetCheckPending.has(cacheKey)) return;
  readerPresetCheckPending.add(cacheKey);
  void sendRuntimeMessage({
    type: 'LUMINA_CHECK_BOOK_WORD',
    payload: { bookId, word: key }
  }).then((res) => {
    readerPresetCheckPending.delete(cacheKey);
    if (res?.ok && res.data && typeof res.data.saved === 'boolean') {
      readerPresetCheckCache.set(cacheKey, res.data.saved);
      if (currentExplainState) updateExplainVocabButton();
    }
  });
}

const READER_CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;

function isReaderVocabEligible(text) {
  const cleaned = normalizeReaderVocabKey(text);
  if (!cleaned || cleaned.length > 64 || /[\r\n]/.test(cleaned)) return false;
  if (READER_CJK_RE.test(cleaned) || !/[a-z]/i.test(cleaned)) return false;
  const words = cleaned.split(/\s+/).filter(Boolean);
  return words.length >= 1 && words.length <= 6;
}

function createReaderCrystalSvg(filled) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '15');
  svg.setAttribute('height', '15');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  if (filled) {
    const defs = document.createElementNS(ns, 'defs');
    const g1 = document.createElementNS(ns, 'linearGradient');
    const gid = `rdCryst_${Math.random().toString(36).slice(2, 7)}`;
    g1.setAttribute('id', gid);
    g1.setAttribute('x1', '6');
    g1.setAttribute('y1', '2');
    g1.setAttribute('x2', '18');
    g1.setAttribute('y2', '22');
    g1.setAttribute('gradientUnits', 'userSpaceOnUse');
    [['0%', '#38BDF8'], ['52%', '#3B82F6'], ['100%', '#6366F1']].forEach(([off, col]) => {
      const s = document.createElementNS(ns, 'stop');
      s.setAttribute('offset', off);
      s.setAttribute('stop-color', col);
      g1.appendChild(s);
    });
    defs.appendChild(g1);
    svg.appendChild(defs);
    const body = document.createElementNS(ns, 'path');
    body.setAttribute('d', 'M12 2L17.8 7.3V16.7L12 22L6.2 16.7V7.3L12 2Z');
    body.setAttribute('fill', `url(#${gid})`);
    const facet = document.createElementNS(ns, 'path');
    facet.setAttribute('d', 'M12 6.5L14.7 8.6V15.4L12 17.4L9.3 15.4V8.6L12 6.5Z');
    facet.setAttribute('fill', '#FFFFFF');
    facet.setAttribute('fill-opacity', '0.32');
    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('cx', '9.6');
    dot.setAttribute('cy', '8.7');
    dot.setAttribute('r', '1.1');
    dot.setAttribute('fill', '#FFFFFF');
    dot.setAttribute('fill-opacity', '0.88');
    svg.append(body, facet, dot);
  } else {
    const outer = document.createElementNS(ns, 'path');
    outer.setAttribute('d', 'M12 2.4L17.6 7.5V16.5L12 21.6L6.4 16.5V7.5L12 2.4Z');
    outer.setAttribute('stroke', 'currentColor');
    outer.setAttribute('stroke-width', '1.65');
    outer.setAttribute('stroke-linejoin', 'round');
    const inner = document.createElementNS(ns, 'path');
    inner.setAttribute('d', 'M12 6.8L14.6 8.8V15.2L12 17.2L9.4 15.2V8.8L12 6.8Z');
    inner.setAttribute('stroke', 'currentColor');
    inner.setAttribute('stroke-width', '1.1');
    inner.setAttribute('stroke-opacity', '0.6');
    inner.setAttribute('stroke-linejoin', 'round');
    svg.append(outer, inner);
  }
  return svg;
}

function getCurrentExplainVocabCandidate() {
  if (!currentExplainState?.data) return null;
  const { data, params } = currentExplainState;
  const lookupWord = getExplainLookupEnglishWord(data, params);
  const candidates = [lookupWord, data.word, data.alignedSpan, params?.selectedText]
    .map((v) => String(v || '').trim())
    .filter(Boolean);
  const word = candidates.find((c) => isReaderVocabEligible(c)) || '';
  if (!word) return null;

  let translation = String(data.contextualMeaning || '').trim();
  if (!translation || normalizeReaderVocabKey(translation) === normalizeReaderVocabKey(word)) {
    const zhFallback = [params?.selectedText, data.alignedSpan, data.word]
      .map((v) => String(v || '').trim())
      .find((v) => v && READER_CJK_RE.test(v));
    translation = zhFallback || '';
  }

  const etymParts = Array.isArray(data.etymology?.parts)
    ? data.etymology.parts
        .map((p) => {
          const t = p.text || p.part || '';
          const g = p.gloss || p.meaning || '';
          return g ? `${t}(${g})` : t;
        })
        .filter(Boolean)
        .join(' + ')
    : '';
  const etymMnemonic = String(data.etymology?.mnemonic || '').trim().slice(0, 220);

  const sentenceA = String(params?.sentenceText || '').trim();
  const sentenceB = String(params?.pairedSentenceText || '').trim();
  let contextSentence = '';
  let contextSentenceZh = '';
  if (sentenceA && !READER_CJK_RE.test(sentenceA) && /[a-z]/i.test(sentenceA)) {
    contextSentence = sentenceA;
    if (sentenceB && READER_CJK_RE.test(sentenceB)) contextSentenceZh = sentenceB;
  } else if (sentenceB && !READER_CJK_RE.test(sentenceB) && /[a-z]/i.test(sentenceB)) {
    contextSentence = sentenceB;
    if (sentenceA && READER_CJK_RE.test(sentenceA)) contextSentenceZh = sentenceA;
  }
  if (!contextSentence && data.examples?.[0]?.en) {
    contextSentence = String(data.examples[0].en).trim();
    if (data.examples[0].zh) contextSentenceZh = String(data.examples[0].zh).trim();
  }
  const docTitle = (currentDoc?.name || currentDoc?.title || '双语文档阅读器').trim().slice(0, 120);
  return {
    word,
    translation: translation.slice(0, 320),
    phoneticUs: data.phoneticUs || '',
    phoneticUk: data.phoneticUk || '',
    etymologySummary: etymParts.slice(0, 220),
    etymologyMnemonic: etymMnemonic,
    contextSentence: contextSentence.slice(0, 320),
    contextSentenceZh: contextSentenceZh.slice(0, 320),
    sourceTitle: docTitle,
    sourceUrl: '',
    tags: ['文档精读']
  };
}

function updateExplainVocabButton() {
  if (!explainVocabBtn) return;
  const candidate = getCurrentExplainVocabCandidate();
  if (!candidate) {
    explainVocabBtn.style.display = 'none';
    return;
  }
  const key = normalizeReaderVocabKey(candidate.word);
  const favMeta = getReaderFavoriteBookMeta();
  let saved = false;
  if (favMeta.isCustom) {
    saved = Boolean(favMeta.wordSet && favMeta.wordSet.has(key));
  } else if (favMeta.isPreset) {
    const ov = readerPresetBookOverrides?.[favMeta.id];
    const removed = Array.isArray(ov?.removed) ? ov.removed : [];
    const added = Array.isArray(ov?.added) ? ov.added : [];
    if (removed.some((w) => normalizeReaderVocabKey(w) === key)) {
      saved = false;
    } else if (added.some((it) => normalizeReaderVocabKey(Array.isArray(it) ? it[0] : it) === key)) {
      saved = true;
    } else {
      const cacheKey = `${favMeta.id}:${key}`;
      if (readerPresetCheckCache.has(cacheKey)) {
        saved = Boolean(readerPresetCheckCache.get(cacheKey));
      } else {
        requestReaderPresetWordCheck(favMeta.id, key);
        saved = false;
      }
    }
  } else {
    saved = readerVocabMap.has(key);
  }
  explainVocabBtn.style.display = 'inline-flex';
  explainVocabBtn.setAttribute('aria-pressed', saved ? 'true' : 'false');
  explainVocabBtn.title = saved
    ? `已收入「${favMeta.name}」· 点击取消（快捷键 S）`
    : `收入「${favMeta.name}」并关联当前文档（快捷键 S）`;
  explainVocabBtn.style.background = saved ? 'rgba(56, 189, 248, 0.14)' : '';
  explainVocabBtn.replaceChildren(createReaderCrystalSvg(saved));
}

async function toggleExplainWordInVocab() {
  const candidate = getCurrentExplainVocabCandidate();
  if (!candidate) return;
  const favMeta = getReaderFavoriteBookMeta();
  const res = await sendRuntimeMessage({
    type: 'LUMINA_VOCAB_TOGGLE',
    payload: { ...candidate, bookId: favMeta.id }
  });
  if (!res?.ok) return;
  const key = normalizeReaderVocabKey(candidate.word);
  const bookId = res.data?.bookId || favMeta.id;
  const bookName = res.data?.bookName || favMeta.name || '我的生词本';
  if (bookId === 'my-favorites') {
    if (res.data?.saved && res.data.entry) {
      readerVocabMap.set(key, res.data.entry);
      showBanner(`已将「${candidate.word}」收入「${bookName}」并关联当前文档`);
    } else {
      readerVocabMap.delete(key);
      showBanner(`已将「${candidate.word}」移出「${bookName}」`);
    }
  } else if (res.data?.isPreset || getReaderPresetBookName(bookId)) {
    if (res.data?.override) {
      readerPresetBookOverrides = { ...readerPresetBookOverrides, [bookId]: res.data.override };
    } else {
      const nextOv = { ...readerPresetBookOverrides };
      delete nextOv[bookId];
      readerPresetBookOverrides = nextOv;
    }
    readerPresetCheckCache.set(`${bookId}:${key}`, Boolean(res.data?.saved));
    showBanner(
      res.data?.saved
        ? `已将「${candidate.word}」收入「${bookName}」`
        : `已将「${candidate.word}」移出「${bookName}」`
    );
  } else {
    const idx = readerCustomBooks.findIndex((b) => b && b.id === bookId);
    if (idx >= 0) {
      const curWords = Array.isArray(readerCustomBooks[idx].words) ? readerCustomBooks[idx].words : [];
      if (res.data?.saved) {
        const exists = curWords.some((it) => normalizeReaderVocabKey(Array.isArray(it) ? it[0] : it) === key);
        if (!exists) {
          readerCustomBooks[idx] = {
            ...readerCustomBooks[idx],
            words: [[candidate.word, candidate.sourceTitle || '文档精读'], ...curWords]
          };
        }
      } else {
        readerCustomBooks[idx] = {
          ...readerCustomBooks[idx],
          words: curWords.filter((it) => normalizeReaderVocabKey(Array.isArray(it) ? it[0] : it) !== key)
        };
      }
    }
    showBanner(
      res.data?.saved
        ? `已将「${candidate.word}」收入「${bookName}」`
        : `已将「${candidate.word}」移出「${bookName}」`
    );
  }
  updateExplainVocabButton();
}

explainVocabBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  void toggleExplainWordInVocab();
});

window.addEventListener('keydown', (e) => {
  if (!explainCard.classList.contains('is-open')) return;
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 's' || e.key === 'S')) {
    const candidate = getCurrentExplainVocabCandidate();
    if (candidate) {
      e.preventDefault();
      void toggleExplainWordInVocab();
    }
  }
});

// Pop-out / Dock toggle: detach current tab into a freely movable & resizable native OS popup window
async function syncPopoutButtonState() {
  if (!popoutWinBtn || !chrome.windows?.getCurrent) return;
  try {
    const win = await chrome.windows.getCurrent();
    const isPopup = win?.type === 'popup';
    popoutWinBtn.textContent = isPopup ? '还原标签页' : '独立浮窗';
    popoutWinBtn.title = isPopup
      ? '将对照窗口还原到主浏览器标签栏'
      : '分离为可自由移动和调整大小的独立浮窗';
  } catch {
    // ignore
  }
}

popoutWinBtn?.addEventListener('click', async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const curWin = await chrome.windows.getCurrent();
    if (!tab?.id) return;

    if (curWin?.type === 'popup') {
      const normalWins = await chrome.windows.getAll({ windowTypes: ['normal'] });
      if (normalWins.length > 0 && normalWins[0].id != null) {
        await chrome.tabs.move(tab.id, { windowId: normalWins[0].id, index: -1 });
        await chrome.tabs.update(tab.id, { active: true });
        await chrome.windows.update(normalWins[0].id, { focused: true });
      } else {
        await chrome.windows.create({ tabId: tab.id, type: 'normal', focused: true });
      }
    } else {
      const w = Math.min(1160, Math.max(760, Math.round(window.screen.availWidth * 0.72)));
      const h = Math.min(820, Math.max(580, Math.round(window.screen.availHeight * 0.78)));
      await chrome.windows.create({
        tabId: tab.id,
        type: 'popup',
        width: w,
        height: h,
        focused: true
      });
    }
    void syncPopoutButtonState();
  } catch {
    showBanner('切换独立窗口失败，请直接拖出标签页即可自由调整窗口位置与大小。');
  }
});

// Center column split ratio resizer (zero-jank CSS variable update)
splitResizer?.addEventListener('dblclick', () => {
  readerView.style.setProperty('--split-left', '50%');
  try {
    localStorage.setItem(SPLIT_RATIO_KEY, '50');
  } catch {
    // ignore
  }
});

splitResizer?.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  activePointerCleanup?.();
  const rect = readerView.getBoundingClientRect();
  let pct = 50;
  let rafId = null;
  splitResizer.classList.add('dragging');

  const flush = () => {
    rafId = null;
    readerView.style.setProperty('--split-left', `${pct.toFixed(2)}%`);
  };
  const onMove = (ev) => {
    const raw = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 100;
    pct = Math.max(25, Math.min(75, raw));
    if (rafId === null) rafId = requestAnimationFrame(flush);
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    window.removeEventListener('blur', onUp);
    splitResizer.classList.remove('dragging');
    if (rafId !== null) cancelAnimationFrame(rafId);
    activePointerCleanup = null;
    try {
      localStorage.setItem(SPLIT_RATIO_KEY, String(Math.round(pct * 10) / 10));
    } catch {
      // ignore
    }
  };
  activePointerCleanup = onUp;
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerup', onUp, { passive: true });
  window.addEventListener('pointercancel', onUp, { passive: true });
  window.addEventListener('blur', onUp, { passive: true });
});

// Workspace left/right edge width resizing (for full-tab mode)
[wsResizeLeft, wsResizeRight].forEach((edge, idx) => {
  if (!edge) return;
  const isLeft = idx === 0;
  edge.addEventListener('dblclick', () => {
    workspace.style.setProperty('--workspace-max-w', '1360px');
    try {
      localStorage.removeItem(WS_WIDTH_KEY);
    } catch {
      // ignore
    }
  });
  edge.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    activePointerCleanup?.();
    const startX = e.clientX;
    const startW = workspace.getBoundingClientRect().width;
    let nextW = Math.round(startW);
    let rafId = null;

    const flush = () => {
      rafId = null;
      workspace.style.setProperty('--workspace-max-w', `${nextW}px`);
    };
    const onMove = (ev) => {
      const dx = (ev.clientX - startX) * (isLeft ? -2 : 2);
      nextW = Math.max(680, Math.min(window.innerWidth - 16, Math.round(startW + dx)));
      if (rafId === null) rafId = requestAnimationFrame(flush);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);
      if (rafId !== null) cancelAnimationFrame(rafId);
      activePointerCleanup = null;
      try {
        localStorage.setItem(WS_WIDTH_KEY, String(nextW));
      } catch {
        // ignore
      }
    };
    activePointerCleanup = onUp;
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    window.addEventListener('pointercancel', onUp, { passive: true });
    window.addEventListener('blur', onUp, { passive: true });
  });
});

// Deep-Explain floating card drag (header)
explainHead?.addEventListener('pointerdown', (e) => {
  if (e.target.closest('button, a')) return;
  e.preventDefault();
  activePointerCleanup?.();
  const startX = e.clientX;
  const startY = e.clientY;
  const rect = explainCard.getBoundingClientRect();
  const origLeft = rect.left;
  const origTop = rect.top;
  const cardW = rect.width || explainSize.width;
  const cardH = rect.height || 260;
  let nextLeft = origLeft;
  let nextTop = origTop;
  let rafId = null;

  const flush = () => {
    rafId = null;
    explainCard.style.left = `${nextLeft}px`;
    explainCard.style.top = `${nextTop}px`;
  };
  const onMove = (ev) => {
    nextLeft = Math.max(12, Math.min(window.innerWidth - Math.min(cardW, window.innerWidth - 24) - 12, origLeft + (ev.clientX - startX)));
    nextTop = Math.max(12, Math.min(window.innerHeight - Math.min(cardH, window.innerHeight - 24) - 12, origTop + (ev.clientY - startY)));
    if (rafId === null) rafId = requestAnimationFrame(flush);
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    window.removeEventListener('blur', onUp);
    if (rafId !== null) cancelAnimationFrame(rafId);
    activePointerCleanup = null;
  };
  activePointerCleanup = onUp;
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerup', onUp, { passive: true });
  window.addEventListener('pointercancel', onUp, { passive: true });
  window.addEventListener('blur', onUp, { passive: true });
});

// Deep-Explain floating card edge & corner resize
explainCard.querySelectorAll('[data-dir]').forEach((handle) => {
  const dir = handle.dataset.dir || '';
  if (dir === 'se') {
    handle.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      explainSize = { width: 386, height: null };
      applyExplainSize();
      try {
        localStorage.setItem(EXPLAIN_SIZE_KEY, JSON.stringify(explainSize));
      } catch {
        // ignore
      }
    });
  }
  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    activePointerCleanup?.();
    const startX = e.clientX;
    const startY = e.clientY;
    const rect = explainCard.getBoundingClientRect();
    const startW = rect.width || explainSize.width;
    const startH = rect.height || explainSize.height || 300;
    const origLeft = rect.left;
    const maxW = Math.min(720, window.innerWidth - 24);
    const maxH = Math.min(720, window.innerHeight - 24);

    let nextW = Math.round(startW);
    let nextH = dir.includes('s') ? Math.round(startH) : explainSize.height;
    let nextLeft = origLeft;
    let rafId = null;

    const flush = () => {
      rafId = null;
      explainCard.style.width = `${nextW}px`;
      if (nextH !== null) {
        explainCard.style.height = `${nextH}px`;
        explainCard.classList.add('is-sized');
      }
      if (dir.includes('w')) explainCard.style.left = `${nextLeft}px`;
    };
    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (dir.includes('e')) {
        const maxEastW = Math.min(maxW, Math.round(window.innerWidth - origLeft - 12));
        nextW = Math.max(300, Math.min(maxEastW, Math.round(startW + dx)));
      }
      if (dir.includes('w')) {
        const rightEdge = origLeft + startW;
        const maxWestW = Math.min(maxW, Math.round(rightEdge - 12));
        const clampedW = Math.max(300, Math.min(maxWestW, Math.round(startW - dx)));
        nextLeft = Math.round(rightEdge - clampedW);
        nextW = clampedW;
      }
      if (dir.includes('s')) nextH = Math.max(200, Math.min(maxH, Math.round(startH + dy)));
      if (rafId === null) rafId = requestAnimationFrame(flush);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);
      if (rafId !== null) cancelAnimationFrame(rafId);
      activePointerCleanup = null;
      explainSize = { width: nextW, height: nextH };
      try {
        localStorage.setItem(EXPLAIN_SIZE_KEY, JSON.stringify(explainSize));
      } catch {
        // ignore
      }
    };
    activePointerCleanup = onUp;
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    window.addEventListener('pointercancel', onUp, { passive: true });
    window.addEventListener('blur', onUp, { passive: true });
  });
});

explainBackBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  stepBackExplainTrail();
});

explainCloseBtn.addEventListener('click', () => {
  explainCard.classList.remove('visible', 'is-open', 'is-loading');
  explainTrail = [];
  updateExplainBackBtn();
  stopAudio();
});

explainSpeakSelBtn.addEventListener('click', () => {
  const defaultEnAccent = settings.tts?.englishAccent === 'en-GB' ? 'en-GB' : 'en-US';
  const rawLang = currentExplainSelection.side === 'target' ? settings.targetLang : (currentDoc?.detectedLang || defaultEnAccent);
  const lang = rawLang && rawLang.startsWith('zh') ? 'zh-CN' : defaultEnAccent;
  void speakText(currentExplainSelection.text, lang);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    explainCard.classList.remove('visible', 'is-open', 'is-loading');
    explainTrail = [];
    updateExplainBackBtn();
    stopAudio();
    return;
  }
  if (explainCard.classList.contains('visible') && explainTrail.length > 0 && e.altKey && e.key === 'ArrowLeft') {
    e.preventDefault();
    stepBackExplainTrail();
  }
});

// Localized border spotlight + restrained <=2deg tilt ONLY on empty dropzone (ZERO tilt on readerView)
if (dropzone) {
  let spotRaf = null;
  let pendingX = 0;
  let pendingY = 0;
  const prefersReduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  dropzone.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    pendingX = e.clientX;
    pendingY = e.clientY;
    if (spotRaf !== null) return;
    spotRaf = requestAnimationFrame(() => {
      spotRaf = null;
      const rect = dropzone.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = pendingX - rect.left;
      const y = pendingY - rect.top;
      dropzone.style.setProperty('--mx', `${x.toFixed(1)}px`);
      dropzone.style.setProperty('--my', `${y.toFixed(1)}px`);
      dropzone.style.setProperty('--spot-opacity', '1');
      if (!prefersReduced()) {
        const nx = (x / rect.width - 0.5) * 2;
        const ny = (y / rect.height - 0.5) * 2;
        const rx = (-ny * 1.8).toFixed(2);
        const ry = (nx * 1.8).toFixed(2);
        dropzone.style.transform = `perspective(960px) rotateX(${rx}deg) rotateY(${ry}deg)`;
      }
    });
  }, { passive: true });
  dropzone.addEventListener('pointerleave', () => {
    if (spotRaf !== null) {
      cancelAnimationFrame(spotRaf);
      spotRaf = null;
    }
    dropzone.style.setProperty('--spot-opacity', '0');
    dropzone.style.transform = '';
  }, { passive: true });
}

// Full-window drag & drop support
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  dragOverlay.classList.add('visible');
  if (crystalPanel) crystalPanel.classList.add('is-drag');
});
window.addEventListener('dragover', (e) => {
  e.preventDefault();
});
window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    dragOverlay.classList.remove('visible');
    if (crystalPanel) crystalPanel.classList.remove('is-drag');
  }
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dragOverlay.classList.remove('visible');
  if (crystalPanel) crystalPanel.classList.remove('is-drag');
  const file = e.dataTransfer?.files?.[0];
  if (file) void handleFileObject(file);
});

// Boot: load user settings & check for pending file handoff or ?sourceUrl=
async function boot() {
  const stored = await chrome.storage.local.get([
    'luminaSettings',
    'luminaEtymologyExpanded',
    'luminaVocab',
    'luminaExtVocabPrefs',
    'luminaExtCustomBooks',
    'luminaExtPresetBookOverrides'
  ]);
  if (stored?.luminaSettings) {
    settings = {
      ...settings,
      ...stored.luminaSettings,
      models: { ...settings.models, ...(stored.luminaSettings.models || {}) },
      tts: { ...settings.tts, ...(stored.luminaSettings.tts || {}) }
    };
  }
  if (typeof stored?.luminaEtymologyExpanded === 'boolean') {
    etymologyExpanded = stored.luminaEtymologyExpanded;
  }
  if (Array.isArray(stored?.luminaVocab)) {
    readerVocabMap = new Map(stored.luminaVocab.filter((e) => e && e.id).map((e) => [e.id, e]));
  }
  if (stored?.luminaExtVocabPrefs && typeof stored.luminaExtVocabPrefs.defaultFavoriteBookId === 'string') {
    readerDefaultFavoriteBookId = stored.luminaExtVocabPrefs.defaultFavoriteBookId || 'my-favorites';
  }
  if (Array.isArray(stored?.luminaExtCustomBooks)) {
    readerCustomBooks = stored.luminaExtCustomBooks;
  }
  if (stored?.luminaExtPresetBookOverrides && typeof stored.luminaExtPresetBookOverrides === 'object') {
    readerPresetBookOverrides = stored.luminaExtPresetBookOverrides;
  }
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.luminaSettings?.newValue) {
        settings = {
          ...settings,
          ...changes.luminaSettings.newValue,
          models: { ...settings.models, ...(changes.luminaSettings.newValue.models || {}) },
          tts: { ...settings.tts, ...(changes.luminaSettings.newValue.tts || {}) }
        };
        updateToolbarState();
      }
      if (typeof changes.luminaEtymologyExpanded?.newValue === 'boolean') {
        etymologyExpanded = changes.luminaEtymologyExpanded.newValue;
        if (currentExplainState) {
          renderExplainCardBody(currentExplainState.data, currentExplainState.params);
        }
      }
      if (Array.isArray(changes.luminaVocab?.newValue)) {
        readerVocabMap = new Map(changes.luminaVocab.newValue.filter((e) => e && e.id).map((e) => [e.id, e]));
        if (currentExplainState) updateExplainVocabButton();
      }
      if (changes.luminaExtVocabPrefs?.newValue) {
        const nextId = changes.luminaExtVocabPrefs.newValue.defaultFavoriteBookId;
        readerDefaultFavoriteBookId = typeof nextId === 'string' && nextId.trim() ? nextId.trim() : 'my-favorites';
        if (currentExplainState) updateExplainVocabButton();
      }
      if (changes.luminaExtCustomBooks) {
        readerCustomBooks = Array.isArray(changes.luminaExtCustomBooks.newValue)
          ? changes.luminaExtCustomBooks.newValue
          : [];
        if (currentExplainState) updateExplainVocabButton();
      }
      if (changes.luminaExtPresetBookOverrides) {
        readerPresetBookOverrides =
          changes.luminaExtPresetBookOverrides.newValue &&
          typeof changes.luminaExtPresetBookOverrides.newValue === 'object'
            ? changes.luminaExtPresetBookOverrides.newValue
            : {};
        readerPresetCheckCache.clear();
        if (currentExplainState) updateExplainVocabButton();
      }
    });
  } catch {
    // ignore
  }
  updateToolbarState();
  void syncPopoutButtonState();

  const params = new URLSearchParams(window.location.search);
  if (params.get('pending') === '1') {
    const pending = await globalThis.LuminaDocParser.takePendingFile();
    if (pending?.buffer) {
      await loadDocumentFromBuffer(pending.buffer, pending.name || 'document.txt', pending.type || '');
      return;
    }
  }

  const sourceUrl = params.get('sourceUrl');
  if (sourceUrl) {
    try {
      const parsedSourceUrl = new URL(sourceUrl);
      if (!['http:', 'https:', 'file:'].includes(parsedSourceUrl.protocol)) {
        throw new Error('仅支持读取 http / https / file 协议文档');
      }
      dropTitle.textContent = '正在读取页面文档…';
      const resp = await fetch(parsedSourceUrl.href);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = await resp.arrayBuffer();
      const ct = resp.headers.get('content-type') || '';
      const urlName = decodeURIComponent(parsedSourceUrl.pathname.split('/').pop() || 'document.pdf');
      await loadDocumentFromBuffer(buf, urlName, ct);
    } catch (err) {
      dropTitle.textContent = '无法自动读取该本地文件，请直接把文件拖到本页面即可打开';
      dropSubtitle.textContent = '如需一键读取 Chrome 打开的本地 file:// 文件，可在 chrome://extensions 中为 Lumina 开启「允许访问文件网址」。';
      showBanner(`读取源文档失败：${err?.message || '权限不足'}`);
    }
  }
}

void boot();
