(() => {
  // Cleanly tear down any older injected instance (e.g. after extension reload/update)
  if (typeof window.__LUMINA_CLEANUP__ === 'function') {
    try {
      window.__LUMINA_CLEANUP__();
    } catch {
      // ignore cleanup errors from invalidated context
    }
  }
  const staleHost = document.getElementById('lumina-translate-shadow-host');
  if (staleHost) staleHost.remove();

  let settings = {
    provider: 'deepseek',
    targetLang: 'zh-CN',
    style: 'natural',
    triggerMode: 'icon',
    theme: 'adaptive',
    popoverFontSize: 14
  };
  let settingsLoaded = false;

  let hostEl = null;
  let shadow = null;
  let triggerBtn = null;
  let cardEl = null;
  let currentAudio = null;
  let currentBlobUrl = null;
  let audioCtx = null;
  let currentSourceNode = null;
  let activeOffscreenPlaybackId = null;
  let speechRequestSeq = 0;
  let translateRequestSeq = 0;
  let activeAudioRole = null;
  let activeUtterances = [];
  let isPinned = false;
  let lastSelectionText = '';
  let lastRect = null;
  let mouseUpTimer = null;
  let activeDragCleanup = null;
  let savedCardSize = { width: 376, height: null };
  let etymologyExpanded = true;
  let wordInsightsSeq = 0;
  let activeStreamPortRef = null;
  const LOOKUP_HISTORY_MAX = 25;
  function getLookupHistoryApi() {
    const core = globalThis.LuminaCore && globalThis.LuminaCore.lookupHistory;
    if (core) return core;
    const norm = (t) => String(t || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const preview = (t, max = 16) => {
      const c = String(t || '').trim().replace(/\s+/g, ' ');
      const arr = Array.from(c);
      return arr.length <= max ? c : `${arr.slice(0, max).join('')}…`;
    };
    return {
      createLookupHistory: (maxSize = LOOKUP_HISTORY_MAX) => ({ entries: [], index: -1, maxSize }),
      pushLookupHistory: (st, sourceText, snapshot, now = Date.now()) => {
        const clean = String(sourceText || '').trim();
        const key = norm(clean);
        if (!key) return st;
        const cur = st.index >= 0 && st.index < st.entries.length ? st.entries[st.index] : null;
        if (cur && cur.key === key) {
          const next = st.entries.slice();
          next[st.index] = { key, sourceText: clean, snapshot, updatedAt: now };
          return { ...st, entries: next };
        }
        const head = st.index >= 0 ? st.entries.slice(0, st.index + 1) : [];
        head.push({ key, sourceText: clean, snapshot, updatedAt: now });
        const trimmed = head.length > st.maxSize ? head.slice(head.length - st.maxSize) : head;
        return { ...st, entries: trimmed, index: trimmed.length - 1 };
      },
      updateLookupHistorySnapshot: (st, sourceText, updater, now = Date.now()) => {
        const key = norm(sourceText);
        if (!key || st.index < 0 || st.index >= st.entries.length) return st;
        const cur = st.entries[st.index];
        if (!cur || cur.key !== key) return st;
        const next = st.entries.slice();
        next[st.index] = { ...cur, snapshot: updater(cur.snapshot), updatedAt: now };
        return { ...st, entries: next };
      },
      stepLookupHistory: (st, delta) => {
        const idx = st.index + delta;
        if (idx < 0 || idx >= st.entries.length) return { state: st, entry: null };
        const next = { ...st, index: idx };
        return { state: next, entry: next.entries[idx] || null };
      },
      getLookupHistoryMeta: (st) => {
        const size = st.entries.length;
        const idx = st.index;
        const canBack = idx > 0 && idx < size;
        const canForward = idx >= 0 && idx < size - 1;
        const prevEntry = canBack ? st.entries[idx - 1] : null;
        const nextEntry = canForward ? st.entries[idx + 1] : null;
        return {
          canBack,
          canForward,
          prevEntry,
          nextEntry,
          currentEntry: idx >= 0 && idx < size ? st.entries[idx] : null,
          backPreview: prevEntry ? preview(prevEntry.sourceText) : '',
          forwardPreview: nextEntry ? preview(nextEntry.sourceText) : '',
          size,
          index: idx
        };
      }
    };
  }
  let lookupHistoryState = getLookupHistoryApi().createLookupHistory(LOOKUP_HISTORY_MAX);
  let currentWordInsights = {
    word: '',
    fromTarget: false,
    phoneticUs: '',
    phoneticUk: '',
    quickTranslation: '',
    exampleSentence: '',
    exampleSentenceZh: '',
    dictInfo: null,
    etymology: null,
    loadingEtymology: false
  };
  let currentHotLookupCount = 0;
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
    }
  } catch {
    // ignore
  }
  let currentState = {
    sourceText: '',
    translatedText: '',
    sourceLang: 'en-US',
    targetLang: 'zh-CN',
    provider: 'deepseek'
  };
  let vocabEntries = [];
  let vocabMap = new Map();
  let defaultFavoriteBookId = 'my-favorites';
  let customBooksList = [];
  let presetBookOverrides = {};
  const presetWordCheckCache = new Map(); // key `${bookId}:${wordKey}` -> boolean
  const presetWordCheckPending = new Set();
  const PRESET_WORDBOOK_NAMES = {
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
  let vocabSettings = { highlightEnabled: true, disabledHosts: [] };
  let lastSelectionContext = '';

  function getActiveFavoriteBookMeta() {
    if (defaultFavoriteBookId && defaultFavoriteBookId !== 'my-favorites') {
      const book = customBooksList.find((b) => b && b.id === defaultFavoriteBookId);
      if (book) {
        const wordSet = new Set();
        const rawWords = Array.isArray(book.words) ? book.words : [];
        for (const item of rawWords) {
          const w = Array.isArray(item) ? item[0] : item;
          const k = normalizeVocabKey(w);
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
      if (PRESET_WORDBOOK_NAMES[defaultFavoriteBookId]) {
        return {
          id: defaultFavoriteBookId,
          name: PRESET_WORDBOOK_NAMES[defaultFavoriteBookId],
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

  function requestPresetBookWordCheck(bookId, key) {
    if (!bookId || !key) return;
    const cacheKey = `${bookId}:${key}`;
    if (presetWordCheckCache.has(cacheKey) || presetWordCheckPending.has(cacheKey)) return;
    presetWordCheckPending.add(cacheKey);
    safeSendMessage(
      { type: 'LUMINA_CHECK_BOOK_WORD', payload: { bookId, word: key } },
      (res) => {
        presetWordCheckPending.delete(cacheKey);
        if (res?.ok && res.data && typeof res.data.saved === 'boolean') {
          presetWordCheckCache.set(cacheKey, res.data.saved);
          updateVocabButtonUI(false);
        }
      }
    );
  }

  function isWordSavedInDefaultBook(key) {
    if (!key) return false;
    const meta = getActiveFavoriteBookMeta();
    if (meta.isCustom) {
      return Boolean(meta.wordSet && meta.wordSet.has(key));
    }
    if (meta.isPreset) {
      const ov = presetBookOverrides?.[meta.id];
      if (ov && typeof ov === 'object') {
        const removed = Array.isArray(ov.removed) ? ov.removed : [];
        if (removed.some((w) => normalizeVocabKey(w) === key)) return false;
        const added = Array.isArray(ov.added) ? ov.added : [];
        if (added.some((it) => normalizeVocabKey(Array.isArray(it) ? it[0] : it) === key)) return true;
      }
      const cacheKey = `${meta.id}:${key}`;
      if (presetWordCheckCache.has(cacheKey)) {
        return Boolean(presetWordCheckCache.get(cacheKey));
      }
      const inBooks = currentWordInsights?.dictInfo?.inBooks;
      if (
        Array.isArray(inBooks) &&
        normalizeVocabKey(currentWordInsights?.word) === key
      ) {
        return inBooks.some((b) => b && b.id === meta.id);
      }
      requestPresetBookWordCheck(meta.id, key);
      return false;
    }
    return vocabMap.has(key);
  }
  let vocabStyleEl = null;
  let highlightScanTimer = null;
  let highlightIdleId = null;
  let vocabMutationObserver = null;
  let isScanningVocabMarks = false;
  let recallHideTimer = null;
  let activeRecallKey = '';

  function normalizeVocabKey(text) {
    return String(text || '')
      .trim()
      .replace(/^[\s"'`“”‘’.,!?;:()[\]{}<>]+|[\s"'`“”‘’.,!?;:()[\]{}<>]+$/g, '')
      .replace(/\s+/g, ' ')
      .toLowerCase();
  }

  const VOCAB_CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]/;

  function cleanEnglishVocabTerm(text) {
    return String(text || '')
      .trim()
      .replace(/^[\s"'`“”‘’.,!?;:()[\]{}<>]+|[\s"'`“”‘’.,!?;:()[\]{}<>]+$/g, '')
      .replace(/\s+/g, ' ')
      .slice(0, 64);
  }

  function isEnglishVocabTerm(text) {
    const cleaned = cleanEnglishVocabTerm(text);
    if (!cleaned || cleaned.length < 2 || cleaned.length > 64 || /[\r\n]/.test(cleaned)) return false;
    if (VOCAB_CJK_RE.test(cleaned) || !/[a-zA-Z]/.test(cleaned) || /:\/\/|@/.test(cleaned)) return false;
    const words = cleaned.split(/\s+/).filter(Boolean);
    return words.length >= 1 && words.length <= 6;
  }

  function resolveCurrentEnglishVocab() {
    const src = String(currentState.sourceText || '').trim().replace(/\s+/g, ' ');
    const trans = String(currentState.translatedText || '').trim().replace(/\s+/g, ' ');
    const ctx = String(lastSelectionContext || '').trim().slice(0, 260);
    if (isEnglishVocabTerm(src)) {
      const word = cleanEnglishVocabTerm(src);
      const translation =
        (trans && trans.toLowerCase() !== word.toLowerCase() ? trans : '') ||
        currentWordInsights.quickTranslation ||
        '';
      const enCtx = ctx && !VOCAB_CJK_RE.test(ctx) ? ctx : (currentWordInsights.exampleSentence || '');
      const zhCtx = enCtx === currentWordInsights.exampleSentence ? (currentWordInsights.exampleSentenceZh || '') : '';
      return { word, translation, contextSentence: enCtx, contextSentenceZh: zhCtx };
    }
    if (VOCAB_CJK_RE.test(src) && isEnglishVocabTerm(trans)) {
      const word = cleanEnglishVocabTerm(trans);
      const insightsMatch =
        currentWordInsights.word &&
        normalizeVocabKey(currentWordInsights.word) === normalizeVocabKey(word);
      return {
        word,
        translation: src.slice(0, 320),
        contextSentence: insightsMatch ? currentWordInsights.exampleSentence || '' : '',
        contextSentenceZh: insightsMatch ? currentWordInsights.exampleSentenceZh || '' : ''
      };
    }
    return null;
  }

  function isVocabEligible(text, translatedText) {
    const src = String(text || '').trim();
    if (isEnglishVocabTerm(src)) return true;
    if (VOCAB_CJK_RE.test(src) && isEnglishVocabTerm(translatedText || '')) return true;
    return false;
  }

  function extractContextSentenceFromRange(range, selectedText) {
    try {
      const target = String(selectedText || '').trim();
      if (!range || !target) return '';
      let node = range.commonAncestorContainer;
      if (node.nodeType === 3) node = node.parentElement;
      const blockEl = node?.closest?.('p, li, blockquote, td, th, dd, dt, figcaption, h1, h2, h3, h4, article, section, div');
      const rawBlock = String((blockEl || node)?.textContent || '').replace(/\s+/g, ' ').trim();
      if (!rawBlock || rawBlock.length <= target.length + 4) return '';
      const lowerBlock = rawBlock.toLowerCase();
      const idx = lowerBlock.indexOf(target.toLowerCase());
      if (idx < 0) return rawBlock.slice(0, 220);
      let start = idx;
      while (start > 0 && idx - start < 160) {
        const ch = rawBlock[start - 1];
        if (ch === '.' || ch === '!' || ch === '?' || ch === '。' || ch === '！' || ch === '？' || ch === '\n') break;
        start -= 1;
      }
      let end = idx + target.length;
      while (end < rawBlock.length && end - idx < 200) {
        const ch = rawBlock[end];
        end += 1;
        if (ch === '.' || ch === '!' || ch === '?' || ch === '。' || ch === '！' || ch === '？') break;
      }
      return rawBlock.slice(start, end).trim().slice(0, 260);
    } catch {
      return '';
    }
  }

  function extractLookupEnglishWord(raw) {
    const cleaned = String(raw || '').trim().replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
    if (!cleaned || cleaned.length < 2 || cleaned.length > 36) return '';
    return /^[A-Za-z]+(?:-[A-Za-z]+)?$/.test(cleaned) ? cleaned : '';
  }

  function extractTranslatedEnglishWord(raw) {
    const direct = extractLookupEnglishWord(raw);
    if (direct) return direct;
    const stripped = String(raw || '')
      .trim()
      .replace(/^[\s"'`“”‘’()[\]{}<>,.;:!?—–·]+|[\s"'`“”‘’()[\]{}<>,.;:!?—–·]+$/g, '')
      .replace(/\s+/g, ' ');
    const articleMatch = /^(?:a|an|the|to)\s+([A-Za-z]+(?:-[A-Za-z]+)?)$/i.exec(stripped);
    if (articleMatch && articleMatch[1] && articleMatch[1].length >= 2 && articleMatch[1].length <= 36) {
      return articleMatch[1];
    }
    return '';
  }

  function isContextValid() {
    try {
      return Boolean(typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function safeSendMessage(message, callback) {
    if (!isContextValid()) {
      callback?.({ ok: false, contextInvalidated: true, error: 'Lumina 插件已更新，请刷新当前网页（F5）后继续使用。' });
      return;
    }
    try {
      chrome.runtime.sendMessage(message, (res) => {
        try {
          if (chrome.runtime.lastError) {
            const msg = chrome.runtime.lastError.message || '';
            const invalidated = /invalidated|receiving end does not exist/i.test(msg);
            callback?.({
              ok: false,
              contextInvalidated: invalidated,
              error: invalidated
                ? 'Lumina 插件已更新，请刷新当前网页（F5）后继续使用。'
                : msg || '扩展通信失败'
            });
            return;
          }
          callback?.(res);
        } catch {
          callback?.({ ok: false, contextInvalidated: true, error: 'Lumina 插件已更新，请刷新当前网页（F5）后继续使用。' });
        }
      });
    } catch {
      callback?.({ ok: false, contextInvalidated: true, error: 'Lumina 插件已更新，请刷新当前网页（F5）后继续使用。' });
    }
  }

  function rebuildVocabIndex(entries) {
    vocabEntries = Array.isArray(entries) ? entries.filter((e) => e && e.id && e.word) : [];
    vocabMap = new Map();
    for (const item of vocabEntries) {
      vocabMap.set(item.id, item);
    }
    updateVocabButtonUI();
    scheduleVocabHighlightScan();
  }

  function loadSettings() {
    if (!isContextValid()) return;
    try {
      chrome.storage.local.get(
        [
          'luminaSettings',
          'luminaCardSize',
          'luminaEtymologyExpanded',
          'luminaVocab',
          'luminaVocabSettings',
          'luminaProviderOrder',
          'luminaExtVocabPrefs',
          'luminaExtCustomBooks',
          'luminaExtPresetBookOverrides'
        ],
        (res) => {
          if (chrome.runtime.lastError) return;
          settingsLoaded = true;
          if (res?.luminaSettings) {
            settings = { ...settings, ...res.luminaSettings };
            applyTheme();
          }
          if (Array.isArray(res?.luminaProviderOrder) && res.luminaProviderOrder.length > 0) {
            providerOrder = normalizeProviderOrder(res.luminaProviderOrder);
          } else if (settings.provider && PROVIDER_META[settings.provider]) {
            providerOrder = normalizeProviderOrder([settings.provider, ...DEFAULT_PROVIDER_ORDER]);
          }
          if (providerSwitchEl) {
            syncPinnedProviderOrder();
            updateProviderButtons(false);
          }
          if (typeof res?.luminaEtymologyExpanded === 'boolean') {
            etymologyExpanded = res.luminaEtymologyExpanded;
            renderWordEtymologySection();
          }
          if (res?.luminaCardSize && typeof res.luminaCardSize === 'object') {
            const w = Number(res.luminaCardSize.width);
            const h = res.luminaCardSize.height == null ? null : Number(res.luminaCardSize.height);
            savedCardSize = {
              width: Number.isFinite(w) ? Math.max(300, Math.min(760, Math.round(w))) : 376,
              height: h !== null && Number.isFinite(h) ? Math.max(185, Math.min(760, Math.round(h))) : null
            };
            applySavedCardSize();
          }
          if (res?.luminaVocabSettings && typeof res.luminaVocabSettings === 'object') {
            vocabSettings = {
              highlightEnabled: res.luminaVocabSettings.highlightEnabled !== false,
              disabledHosts: Array.isArray(res.luminaVocabSettings.disabledHosts)
                ? res.luminaVocabSettings.disabledHosts
                : []
            };
          }
          if (res?.luminaExtVocabPrefs && typeof res.luminaExtVocabPrefs.defaultFavoriteBookId === 'string') {
            defaultFavoriteBookId = res.luminaExtVocabPrefs.defaultFavoriteBookId || 'my-favorites';
          }
          if (Array.isArray(res?.luminaExtCustomBooks)) {
            customBooksList = res.luminaExtCustomBooks;
          }
          if (res?.luminaExtPresetBookOverrides && typeof res.luminaExtPresetBookOverrides === 'object') {
            presetBookOverrides = res.luminaExtPresetBookOverrides;
          }
          rebuildVocabIndex(Array.isArray(res?.luminaVocab) ? res.luminaVocab : []);
        }
      );
    } catch {
      // ignore invalidated context
    }
  }

  function persistEtymologyExpanded(val) {
    etymologyExpanded = Boolean(val);
    if (!isContextValid()) return;
    try {
      chrome.storage.local.set({ luminaEtymologyExpanded: etymologyExpanded });
    } catch {
      // ignore
    }
  }

  function applySavedCardSize() {
    if (!cardEl) return;
    cardEl.style.width = `${savedCardSize.width}px`;
    if (savedCardSize.height) {
      cardEl.style.height = `${savedCardSize.height}px`;
      cardEl.classList.add('is-sized');
    } else {
      cardEl.style.height = '';
      cardEl.classList.remove('is-sized');
    }
  }

  function persistCardSize() {
    if (!isContextValid()) return;
    try {
      chrome.storage.local.set({ luminaCardSize: savedCardSize });
    } catch {
      // ignore
    }
  }

  const handleStorageChange = (changes, area) => {
    if (area !== 'local') return;
    if (changes.luminaSettings?.newValue) {
      settingsLoaded = true;
      settings = { ...settings, ...changes.luminaSettings.newValue };
      applyTheme();
    }
    if (Array.isArray(changes.luminaProviderOrder?.newValue)) {
      providerOrder = normalizeProviderOrder(changes.luminaProviderOrder.newValue);
      if (providerSwitchEl) {
        syncPinnedProviderOrder();
        updateProviderButtons(false);
      }
    }
    if (changes.luminaExtVocabPrefs?.newValue) {
      const nextId = changes.luminaExtVocabPrefs.newValue.defaultFavoriteBookId;
      defaultFavoriteBookId = typeof nextId === 'string' && nextId.trim() ? nextId.trim() : 'my-favorites';
      updateVocabButtonUI(false);
    }
    if (changes.luminaExtCustomBooks) {
      customBooksList = Array.isArray(changes.luminaExtCustomBooks.newValue)
        ? changes.luminaExtCustomBooks.newValue
        : [];
      updateVocabButtonUI(false);
    }
    if (changes.luminaExtPresetBookOverrides) {
      presetBookOverrides =
        changes.luminaExtPresetBookOverrides.newValue &&
        typeof changes.luminaExtPresetBookOverrides.newValue === 'object'
          ? changes.luminaExtPresetBookOverrides.newValue
          : {};
      presetWordCheckCache.clear();
      updateVocabButtonUI(false);
    }
    if (changes.luminaVocabSettings?.newValue) {
      const next = changes.luminaVocabSettings.newValue;
      vocabSettings = {
        highlightEnabled: next.highlightEnabled !== false,
        disabledHosts: Array.isArray(next.disabledHosts) ? next.disabledHosts : []
      };
      scheduleVocabHighlightScan();
    }
    if (changes.luminaVocab) {
      rebuildVocabIndex(Array.isArray(changes.luminaVocab.newValue) ? changes.luminaVocab.newValue : []);
    }
    if (typeof changes.luminaEtymologyExpanded?.newValue === 'boolean') {
      etymologyExpanded = changes.luminaEtymologyExpanded.newValue;
      renderWordEtymologySection();
    }
  };
  try {
    chrome.storage.onChanged.addListener(handleStorageChange);
  } catch {
    // ignore
  }

  function isDarkMode() {
    if (settings.theme === 'dark') return true;
    if (settings.theme === 'light') return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  const STYLES = `
    :host {
      all: initial;
      position: fixed;
      top: 0;
      left: 0;
      z-index: 2147483647;
      pointer-events: none;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
      -webkit-font-smoothing: antialiased;
    }

    * { box-sizing: border-box; }

    .lumina-root {
      --glass-grad: linear-gradient(160deg, rgba(255, 255, 255, 0.88) 0%, rgba(246, 250, 255, 0.76) 54%, rgba(238, 246, 255, 0.84) 100%);
      --trigger-grad: linear-gradient(155deg, rgba(255, 255, 255, 0.94) 0%, rgba(240, 247, 255, 0.84) 100%);
      --glass-border: rgba(255, 255, 255, 0.92);
      --glass-stroke: rgba(15, 23, 42, 0.1);
      --glass-highlight: rgba(255, 255, 255, 0.99);
      --glass-sheen: linear-gradient(180deg, rgba(255, 255, 255, 0.54) 0%, rgba(255, 255, 255, 0.08) 18%, transparent 42%);
      --footer-tint: rgba(255, 255, 255, 0.34);
      --text-primary: #0f172a;
      --text-secondary: #475569;
      --text-muted: #5d6a7f;
      --accent: #0071e3;
      --accent-soft: rgba(0, 113, 227, 0.13);
      --divider: rgba(15, 23, 42, 0.08);
      --shadow: 0 28px 68px -18px rgba(15, 23, 42, 0.28), 0 8px 22px -6px rgba(15, 23, 42, 0.1);
      --btn-hover: rgba(15, 23, 42, 0.06);
    }

    .lumina-root.dark {
      --glass-grad: linear-gradient(160deg, rgba(32, 39, 54, 0.86) 0%, rgba(20, 25, 36, 0.8) 54%, rgba(15, 19, 29, 0.88) 100%);
      --trigger-grad: linear-gradient(155deg, rgba(40, 48, 66, 0.9) 0%, rgba(22, 27, 39, 0.86) 100%);
      --glass-border: rgba(255, 255, 255, 0.19);
      --glass-stroke: rgba(255, 255, 255, 0.08);
      --glass-highlight: rgba(255, 255, 255, 0.28);
      --glass-sheen: linear-gradient(180deg, rgba(255, 255, 255, 0.13) 0%, rgba(255, 255, 255, 0.02) 18%, transparent 40%);
      --footer-tint: rgba(255, 255, 255, 0.025);
      --text-primary: #f8fafc;
      --text-secondary: #cbd5e1;
      --text-muted: #94a3b8;
      --accent: #4ea5ff;
      --accent-soft: rgba(78, 165, 255, 0.22);
      --divider: rgba(255, 255, 255, 0.1);
      --shadow: 0 32px 76px -16px rgba(0, 0, 0, 0.78), 0 8px 24px -6px rgba(0, 0, 0, 0.52);
      --btn-hover: rgba(255, 255, 255, 0.1);
    }

    .lumina-trigger {
      position: fixed;
      pointer-events: auto;
      display: none;
      align-items: center;
      justify-content: center;
      width: 36px;
      height: 36px;
      border-radius: 13px;
      border: 1px solid var(--glass-border);
      outline: 0.5px solid var(--glass-stroke);
      background: var(--trigger-grad);
      backdrop-filter: blur(30px) saturate(215%);
      -webkit-backdrop-filter: blur(30px) saturate(215%);
      box-shadow: inset 0 1.5px 0 var(--glass-highlight), 0 14px 30px -8px rgba(15, 23, 42, 0.28);
      color: var(--text-primary);
      cursor: pointer;
      opacity: 0;
      transform: translate3d(0, 4px, 0) scale(0.9);
      transition: opacity 150ms cubic-bezier(0.16, 1, 0.3, 1), transform 180ms cubic-bezier(0.16, 1, 0.3, 1), color 140ms ease;
    }

    .lumina-trigger.visible {
      display: flex;
      opacity: 1;
      transform: translate3d(0, 0, 0) scale(1);
    }

    .lumina-trigger:hover {
      transform: translate3d(0, -1px, 0) scale(1.05);
      color: var(--accent);
    }

    .lumina-card {
      position: fixed;
      pointer-events: auto;
      display: none;
      flex-direction: column;
      width: 376px;
      min-width: 300px;
      max-width: calc(100vw - 24px);
      max-height: calc(100vh - 24px);
      border-radius: 23px;
      background: var(--glass-grad);
      backdrop-filter: blur(42px) saturate(225%);
      -webkit-backdrop-filter: blur(42px) saturate(225%);
      border: 1px solid var(--glass-border);
      outline: 0.5px solid var(--glass-stroke);
      box-shadow:
        inset 0 1.5px 0 var(--glass-highlight),
        inset 0 -1px 0 rgba(15, 23, 42, 0.05),
        var(--shadow);
      color: var(--text-primary);
      overflow: visible;
      opacity: 0;
      transform: translate3d(0, 6px, 0) scale(0.93);
      transition: opacity 180ms cubic-bezier(0.22, 1, 0.36, 1), transform 250ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .lumina-card::before {
      content: "";
      position: absolute;
      inset: 0;
      border-radius: inherit;
      pointer-events: none;
      background: var(--glass-sheen);
      z-index: 0;
    }

    .lumina-card > * {
      position: relative;
      z-index: 1;
    }

    .lumina-card.is-open {
      display: flex;
    }

    .lumina-card.visible {
      display: flex;
      opacity: 1;
      transform: translate3d(0, 0, 0) scale(1);
    }

    /* State-driven Orbiting Border Beam (active ONLY while translating/loading; paused at idle) */
    .lumina-beam-wrap {
      position: absolute !important;
      inset: 0;
      border-radius: inherit;
      pointer-events: none;
      z-index: 3 !important;
      opacity: 0;
      transition: opacity 280ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .lumina-card.is-loading .lumina-beam-wrap {
      opacity: 1;
    }

    .lumina-beam-ring {
      position: absolute;
      inset: -1px;
      border-radius: inherit;
      padding: 1.5px;
      background: conic-gradient(
        from var(--lumina-beam-angle, 0deg),
        transparent 0deg,
        transparent 252deg,
        rgba(56, 189, 248, 0.28) 288deg,
        rgba(0, 113, 227, 0.92) 326deg,
        rgba(129, 140, 248, 0.85) 346deg,
        transparent 360deg
      );
      -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
      -webkit-mask-composite: xor;
      mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
      mask-composite: exclude;
      animation: luminaBeamOrbit 2.4s linear infinite;
      animation-play-state: paused;
    }

    .lumina-beam-halo {
      position: absolute;
      inset: -1px;
      border-radius: inherit;
      padding: 2px;
      background: conic-gradient(
        from var(--lumina-beam-angle, 0deg),
        transparent 0deg,
        transparent 268deg,
        rgba(56, 189, 248, 0.36) 320deg,
        rgba(129, 140, 248, 0.32) 346deg,
        transparent 360deg
      );
      -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
      -webkit-mask-composite: xor;
      mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
      mask-composite: exclude;
      filter: blur(5px);
      opacity: 0.72;
      animation: luminaBeamOrbit 2.4s linear infinite;
      animation-play-state: paused;
    }

    .lumina-card.is-loading .lumina-beam-ring,
    .lumina-card.is-loading .lumina-beam-halo {
      animation-play-state: running;
    }

    @keyframes luminaBeamOrbit {
      from { --lumina-beam-angle: 0deg; }
      to { --lumina-beam-angle: 360deg; }
    }

    .lumina-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 8px 10px;
      border-radius: 22px 22px 0 0;
      border-bottom: 1px solid var(--divider);
      cursor: grab;
      user-select: none;
    }

    .lumina-header:active { cursor: grabbing; }

    .lumina-brand-group {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
      min-width: 0;
    }

    .lumina-brand {
      color: var(--text-primary);
      font-size: 12px;
      font-weight: 600;
      letter-spacing: -0.01em;
      white-space: nowrap;
      flex-shrink: 0;
    }

    .lumina-nav-group {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      margin-left: 2px;
      flex-shrink: 0;
    }

    .lumina-nav-btn {
      width: 18px;
      height: 20px;
      padding: 0;
      border: none;
      border-radius: 5px;
      background: transparent;
      color: var(--text-muted);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background 140ms ease, color 140ms ease, opacity 140ms ease;
    }

    .lumina-nav-btn:hover:not(:disabled) {
      background: var(--btn-hover);
      color: var(--accent);
    }

    .lumina-nav-btn:disabled {
      opacity: 0.22;
      cursor: default;
    }

    .lumina-lang-btn {
      border: none;
      background: transparent;
      color: var(--text-muted);
      font-size: 11px;
      font-weight: 500;
      height: 24px;
      padding: 0 6px;
      border-radius: 6px;
      cursor: pointer;
      white-space: nowrap;
      transition: background 140ms ease, color 140ms ease;
    }

    .lumina-lang-btn:hover {
      background: var(--btn-hover);
      color: var(--accent);
    }

    .lumina-actions {
      display: flex;
      align-items: center;
      gap: 2px;
      flex-shrink: 0;
    }

    .lumina-icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 24px;
      border: none;
      border-radius: 7px;
      background: transparent;
      color: var(--text-muted);
      cursor: pointer;
      transition: background 140ms ease, color 140ms ease, transform 120ms ease;
    }

    .lumina-icon-btn:hover {
      background: var(--btn-hover);
      color: var(--text-primary);
    }

    .lumina-icon-btn.active {
      background: var(--accent-soft);
      color: var(--accent);
    }

    .lumina-youdao-btn {
      display: inline-flex;
      background: rgba(225, 29, 72, 0.09);
      color: #e11d48;
      text-decoration: none;
    }

    .lumina-youdao-btn:hover {
      background: rgba(225, 29, 72, 0.18);
      color: #be123c;
    }

    .lumina-root.dark .lumina-youdao-btn {
      background: rgba(251, 113, 133, 0.14);
      color: #fb7185;
    }

    .lumina-root.dark .lumina-youdao-btn:hover {
      background: rgba(251, 113, 133, 0.24);
      color: #fda4af;
    }

    .lumina-crystal-btn {
      display: none;
      color: var(--text-secondary);
      transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1), background 140ms ease, color 140ms ease;
    }

    .lumina-crystal-btn.visible {
      display: inline-flex;
    }

    .lumina-crystal-btn:hover {
      background: rgba(56, 189, 248, 0.14);
      color: #0284c7;
    }

    .lumina-crystal-btn.saved {
      background: rgba(56, 189, 248, 0.13);
      color: #0284c7;
    }

    .lumina-root.dark .lumina-crystal-btn:hover,
    .lumina-root.dark .lumina-crystal-btn.saved {
      background: rgba(56, 189, 248, 0.18);
      color: #38bdf8;
    }

    .lumina-crystal-btn.pop {
      animation: luminaCrystalPop 300ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .lumina-crystal-btn.hot-hint {
      color: #0284c7;
      animation: luminaCrystalBreath 2.1s ease-in-out infinite;
    }

    .lumina-root.dark .lumina-crystal-btn.hot-hint {
      color: #38bdf8;
    }

    @keyframes luminaCrystalPop {
      0% { transform: scale(1); }
      42% { transform: scale(1.24); }
      100% { transform: scale(1); }
    }

    @keyframes luminaCrystalBreath {
      0%, 100% { box-shadow: 0 0 0 0 rgba(56, 189, 248, 0.0); }
      50% { box-shadow: 0 0 0 4px rgba(56, 189, 248, 0.28); }
    }

    .lumina-lookup-count {
      display: none;
      font-size: 11px;
      color: var(--text-secondary);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .lumina-lookup-count.visible {
      display: inline;
    }

    .lumina-recall-card {
      position: fixed;
      z-index: 2147483647;
      width: 284px;
      max-width: calc(100vw - 24px);
      padding: 11px 13px;
      border-radius: 16px;
      background: var(--glass-bg);
      backdrop-filter: blur(28px) saturate(210%);
      -webkit-backdrop-filter: blur(28px) saturate(210%);
      border: 1px solid var(--glass-border);
      box-shadow: var(--card-shadow);
      color: var(--text-primary);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
      opacity: 0;
      pointer-events: none;
      transform: translate3d(0, 4px, 0) scale(0.98);
      transition: opacity 140ms ease, transform 160ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .lumina-recall-card.visible {
      opacity: 1;
      pointer-events: auto;
      transform: translate3d(0, 0, 0) scale(1);
    }

    .lumina-recall-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
    }

    .lumina-recall-word {
      font-size: 14px;
      font-weight: 600;
      letter-spacing: -0.01em;
      color: var(--text-primary);
      word-break: break-word;
    }

    .lumina-recall-meta {
      font-size: 11px;
      color: var(--text-secondary);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      flex-shrink: 0;
    }

    .lumina-recall-phonetic {
      margin-top: 2px;
      font-size: 11.5px;
      color: var(--text-secondary);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }

    .lumina-recall-trans {
      margin-top: 6px;
      font-size: 13px;
      line-height: 1.5;
      color: var(--text-primary);
      word-break: break-word;
    }

    .lumina-recall-actions {
      margin-top: 9px;
      padding-top: 8px;
      border-top: 1px solid var(--divider);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }

    .lumina-recall-btn-group {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .lumina-recall-btn {
      border: 1px solid var(--divider);
      background: var(--chip-bg);
      color: var(--text-secondary);
      font-size: 11.5px;
      font-weight: 500;
      padding: 4px 8px;
      border-radius: 8px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
    }

    .lumina-recall-btn:hover {
      background: var(--hover-bg);
      color: var(--text-primary);
    }

    .lumina-recall-btn.primary {
      border-color: rgba(14, 165, 233, 0.32);
      background: rgba(56, 189, 248, 0.12);
      color: #0284c7;
    }

    .lumina-root.dark .lumina-recall-btn.primary {
      color: #38bdf8;
      background: rgba(56, 189, 248, 0.16);
    }

    .lumina-recall-btn.primary:hover {
      background: rgba(56, 189, 248, 0.22);
    }

    .lumina-recall-btn.quiet {
      border-color: transparent;
      background: transparent;
      padding: 4px 5px;
      font-size: 11px;
    }

    .lumina-reload-btn {
      margin-top: 8px;
      border: 1px solid var(--accent);
      background: var(--accent-soft);
      color: var(--accent);
      border-radius: 8px;
      padding: 4px 10px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
    }

    .lumina-body {
      padding: 14px 16px 15px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      flex: 1 1 auto;
      min-height: 84px;
      max-height: 360px;
      overflow-y: auto;
    }

    .lumina-card.is-sized .lumina-body {
      max-height: none;
    }

    .lumina-block {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
    }

    .lumina-source-col {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .lumina-source-text {
      font-size: calc(var(--lumina-fs, 14px) - 0.5px);
      line-height: 1.55;
      color: var(--text-secondary);
      word-break: break-word;
    }

    .lumina-phonetic-row {
      display: none;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      margin-top: 1px;
    }

    .lumina-phonetic-row.visible {
      display: flex;
    }

    .lumina-phonetic-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      border: none;
      background: transparent;
      color: var(--text-muted);
      font-size: 11.5px;
      line-height: 1.3;
      padding: 1px 4px;
      margin-left: -4px;
      border-radius: 6px;
      cursor: pointer;
      transition: background 140ms ease, color 140ms ease;
    }

    .lumina-phonetic-btn:hover,
    .lumina-phonetic-btn.active {
      background: var(--btn-hover);
      color: var(--accent);
    }

    .lumina-phonetic-tag {
      font-weight: 600;
      font-size: 10.5px;
      opacity: 0.9;
    }

    .lumina-phonetic-ipa {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11.5px;
    }

    .lumina-etym-box {
      display: none;
      flex-direction: column;
      gap: 6px;
      padding-top: 8px;
      border-top: 1px solid var(--divider);
    }

    .lumina-etym-box.visible {
      display: flex;
    }

    .lumina-etym-toggle {
      width: 100%;
      border: none;
      background: transparent;
      color: var(--text-muted);
      font-size: 11.5px;
      font-weight: 500;
      padding: 2px 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      cursor: pointer;
      text-align: left;
      transition: color 140ms ease;
    }

    .lumina-etym-toggle:hover {
      color: var(--text-primary);
    }

    .lumina-etym-toggle-left {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .lumina-etym-caret {
      font-size: 10px;
      opacity: 0.72;
      transition: transform 140ms ease;
      flex-shrink: 0;
    }

    .lumina-etym-toggle.expanded .lumina-etym-caret {
      transform: rotate(180deg);
    }

    .lumina-etym-collapse {
      display: grid;
      grid-template-rows: 0fr;
      opacity: 0;
      transition: grid-template-rows 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .lumina-etym-collapse.is-open {
      grid-template-rows: 1fr;
      opacity: 1;
    }

    .lumina-etym-collapse-inner {
      overflow: hidden;
      min-height: 0;
    }

    .lumina-etym-body {
      display: flex;
      flex-direction: column;
      gap: 5px;
      padding: 4px 0 0 2px;
    }

    .lumina-etym-formula {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 4px;
      font-size: 12px;
      line-height: 1.5;
      color: var(--text-secondary);
    }

    .lumina-etym-part-root {
      color: var(--text-primary);
      font-weight: 600;
      text-decoration: underline;
      text-decoration-color: var(--accent);
      text-underline-offset: 3px;
      text-decoration-thickness: 1.5px;
    }

    .lumina-etym-gloss {
      font-size: 11px;
      color: var(--text-muted);
    }

    .lumina-etym-plus {
      color: var(--text-muted);
      opacity: 0.6;
      padding: 0 2px;
    }

    .lumina-etym-mnemonic {
      font-size: 12px;
      line-height: 1.55;
      color: var(--text-secondary);
    }

    .lumina-cognate-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      font-size: 11.5px;
      color: var(--text-muted);
      padding-top: 2px;
    }

    .lumina-cognate-btn {
      border: none;
      background: transparent;
      color: var(--accent);
      font-size: 11.5px;
      font-weight: 500;
      padding: 1px 4px;
      border-radius: 5px;
      cursor: pointer;
      transition: background 140ms ease;
    }

    .lumina-cognate-btn:hover {
      background: var(--accent-soft);
      text-decoration: underline;
      text-underline-offset: 2px;
    }

    .lumina-cognate-gloss {
      color: var(--text-muted);
      font-weight: 400;
      margin-left: 2px;
    }

    .lumina-divider {
      height: 1px;
      background: var(--divider);
      width: 100%;
    }

    .lumina-target-text {
      flex: 1;
      font-size: calc(var(--lumina-fs, 14px) + 0.5px);
      line-height: 1.6;
      font-weight: 500;
      color: var(--text-primary);
      word-break: break-word;
      white-space: pre-wrap;
    }

    .lumina-dict-block {
      display: none;
      flex-direction: column;
      gap: 4px;
      padding-top: 7px;
      border-top: 1px solid var(--divider);
      font-size: calc(var(--lumina-fs, 14px) - 1.5px);
      line-height: 1.55;
      color: var(--text-secondary);
    }

    .lumina-dict-block.visible {
      display: flex;
    }

    .lumina-dict-meta {
      font-size: 11px;
      color: var(--text-muted);
    }

    .lumina-dict-line {
      display: flex;
      align-items: baseline;
      gap: 5px;
    }

    .lumina-dict-pos {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.88em;
      font-weight: 600;
      color: var(--accent);
      flex-shrink: 0;
    }

    .lumina-dict-en {
      font-size: 0.92em;
      color: var(--text-muted);
    }

    .lumina-example-block {
      display: none;
      flex-direction: column;
      gap: 3px;
      padding-top: 7px;
      border-top: 1px solid var(--divider);
      font-size: calc(var(--lumina-fs, 14px) - 1.5px);
      line-height: 1.55;
    }

    .lumina-example-block.visible {
      display: flex;
    }

    .lumina-example-label {
      font-size: 11px;
      color: var(--text-muted);
    }

    .lumina-example-row {
      display: flex;
      align-items: flex-start;
      gap: 6px;
    }

    .lumina-example-en {
      flex: 1;
      min-width: 0;
      color: var(--text-primary);
      word-break: break-word;
    }

    .lumina-example-zh {
      flex: 1;
      min-width: 0;
      color: var(--text-muted);
      font-size: 0.93em;
      word-break: break-word;
    }

    .lumina-example-speak {
      flex-shrink: 0;
      width: 22px;
      height: 22px;
      margin-top: 1px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: var(--text-muted);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background 140ms ease, color 140ms ease;
    }

    .lumina-example-speak:hover,
    .lumina-example-speak.active {
      background: var(--accent-soft);
      color: var(--accent);
    }

    .lumina-error {
      font-size: 12.5px;
      line-height: 1.5;
      color: #dc2626;
    }

    .lumina-root.dark .lumina-error { color: #f87171; }

    .lumina-skeleton {
      height: 14px;
      border-radius: 6px;
      background: linear-gradient(90deg, var(--divider) 25%, var(--btn-hover) 50%, var(--divider) 75%);
      background-size: 200% 100%;
      animation: luminaShimmer 1.1s ease-in-out infinite;
    }

    .lumina-footer {
      position: relative;
      z-index: 8;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 9px 18px 9px 14px;
      border-radius: 0 0 22px 22px;
      border-top: 1px solid var(--divider);
      background: var(--footer-tint);
      font-size: 11.5px;
      color: var(--text-muted);
      flex-shrink: 0;
    }

    .lumina-resize-e {
      position: absolute;
      top: 16px;
      right: 0;
      bottom: 16px;
      width: 6px;
      cursor: ew-resize;
      z-index: 6;
    }

    .lumina-resize-w {
      position: absolute;
      top: 16px;
      left: 0;
      bottom: 16px;
      width: 6px;
      cursor: ew-resize;
      z-index: 6;
    }

    .lumina-resize-s {
      position: absolute;
      left: 16px;
      right: 16px;
      bottom: 0;
      height: 6px;
      cursor: ns-resize;
      z-index: 6;
    }

    .lumina-resize-sw {
      position: absolute;
      left: 0;
      bottom: 0;
      width: 14px;
      height: 14px;
      cursor: nesw-resize;
      z-index: 7;
    }

    .lumina-resize-se {
      position: absolute;
      right: 0;
      bottom: 0;
      width: 14px;
      height: 14px;
      cursor: nwse-resize;
      z-index: 7;
    }

    .lumina-body::-webkit-scrollbar {
      width: 5px;
      height: 5px;
    }

    .lumina-body::-webkit-scrollbar-button {
      display: none;
      width: 0;
      height: 0;
    }

    .lumina-body::-webkit-scrollbar-track,
    .lumina-body::-webkit-scrollbar-corner {
      background: transparent;
    }

    .lumina-body::-webkit-scrollbar-thumb {
      background: rgba(100, 116, 139, 0.28);
      border-radius: 999px;
    }

    .lumina-body::-webkit-scrollbar-thumb:hover {
      background: rgba(100, 116, 139, 0.45);
    }

    .lumina-provider-switch {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: 2px;
      flex-shrink: 0;
    }

    .lumina-provider-pill {
      position: absolute;
      top: 0;
      left: 0;
      z-index: 0;
      box-sizing: border-box;
      border-radius: 7px;
      pointer-events: none;
      opacity: 0;
      background: var(--accent-soft);
      border: 1px solid rgba(0, 113, 227, 0.16);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.55);
      transform-origin: center center;
      will-change: transform, width;
      transition:
        transform 340ms cubic-bezier(0.34, 1.56, 0.64, 1),
        width 280ms cubic-bezier(0.22, 1, 0.36, 1),
        height 280ms cubic-bezier(0.22, 1, 0.36, 1),
        opacity 180ms ease;
    }

    .lumina-root.dark .lumina-provider-pill {
      border-color: rgba(125, 211, 252, 0.22);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18);
    }

    .lumina-provider-btn {
      position: relative;
      z-index: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 24px;
      border: none;
      background: transparent;
      color: var(--text-muted);
      font-size: 11.5px;
      line-height: 1;
      font-weight: 500;
      padding: 0 7px;
      border-radius: 7px;
      cursor: pointer;
      white-space: nowrap;
      transition: background 140ms ease, color 140ms ease;
    }

    .lumina-provider-btn:hover {
      background: var(--btn-hover);
      color: var(--text-primary);
    }

    .lumina-provider-btn.active {
      background: transparent;
      color: var(--accent);
    }

    .lumina-provider-btn.active:hover {
      background: transparent;
      color: var(--accent);
    }

    .lumina-more-trigger {
      display: inline-flex;
      align-items: center;
      gap: 2px;
    }

    .lumina-more-caret {
      font-size: 9.5px;
      line-height: 1;
      opacity: 0.78;
      transition: transform 140ms ease;
    }

    .lumina-more-trigger.open .lumina-more-caret {
      transform: rotate(180deg);
    }

    .lumina-more-menu {
      position: absolute;
      left: 0;
      bottom: calc(100% + 10px);
      width: 248px;
      padding: 8px;
      border-radius: 16px;
      background: var(--glass-grad);
      backdrop-filter: blur(42px) saturate(225%);
      -webkit-backdrop-filter: blur(42px) saturate(225%);
      border: 1px solid var(--glass-border);
      outline: 0.5px solid var(--glass-stroke);
      box-shadow: inset 0 1px 0 var(--glass-highlight), 0 18px 40px -12px rgba(15, 23, 42, 0.34);
      display: none;
      flex-direction: column;
      gap: 7px;
      z-index: 30;
    }

    .lumina-more-menu.open {
      display: flex;
    }

    .lumina-more-group-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 6px 3px;
      font-size: 10px;
      font-weight: 500;
      color: var(--text-muted);
      opacity: 0.85;
    }

    .lumina-more-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px;
    }

    .lumina-more-item {
      border: none;
      background: transparent;
      color: var(--text-primary);
      font-size: 11.5px;
      font-weight: 500;
      padding: 6px 8px;
      border-radius: 8px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      white-space: nowrap;
      transition: background 140ms ease, color 140ms ease;
    }

    .lumina-more-item:hover {
      background: var(--btn-hover);
    }

    .lumina-more-item.active {
      background: var(--accent-soft);
      color: var(--accent);
    }

    .lumina-more-key {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10px;
      color: var(--text-muted);
      opacity: 0.78;
    }

    .lumina-more-sep {
      height: 1px;
      background: var(--divider);
      margin: 1px 2px;
    }

    .lumina-footer-links {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      flex-shrink: 0;
    }

    .lumina-wordbook-link {
      font-size: 11px;
      color: var(--text-muted);
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      user-select: none;
    }

    @keyframes luminaShimmer {
      0% { background-position: 200% 0; }
      100% { background-position: -200% 0; }
    }

    @media (prefers-reduced-motion: reduce) {
      .lumina-card,
      .lumina-trigger,
      .lumina-provider-pill,
      .lumina-etym-collapse {
        transition-duration: 0.01ms !important;
      }
      .lumina-beam-ring,
      .lumina-beam-halo {
        animation: none !important;
      }
    }
  `;

  function createSvg(pathD, size = 15) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.9');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    pathD.forEach((d) => {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
    });
    return svg;
  }

  const ICONS = {
    translate: ['M5 8l6 6', 'M4 14l6-6 2-3', 'M2 5h12', 'M7 2h1', 'M22 22l-5-10-5 10', 'M14 18h6'],
    speaker: ['M11 5L6 9H2v6h4l5 4V5z', 'M15.54 8.46a5 5 0 0 1 0 7.07', 'M19.07 4.93a10 10 0 0 1 0 14.14'],
    stop: ['M6 6h12v12H6z'],
    copy: ['M9 9h11v11H9z', 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'],
    check: ['M20 6L9 17l-5-5'],
    pin: ['M12 17v5', 'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1h1V4H7v2h1a1 1 0 0 1 1 1v3.76z'],
    settings: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z'],
    book: ['M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z', 'M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z'],
    back: ['M19 12H5', 'M12 19l-7-7 7-7'],
    close: ['M18 6L6 18', 'M6 6l12 12']
  };

  let rootEl, navBackBtn, navForwardBtn, langMetaEl, lookupMetaEl, sourceColEl, targetColEl, sourceTextEl, phoneticRowEl, dictInfoEl, etymBoxEl, exampleBoxEl, targetContainerEl, sourceSpeakBtn, targetSpeakBtn, copyBtn, pinBtn, vocabBtn, youdaoDictLink, ttsHintEl, moreTriggerBtn, moreTriggerLabelEl, moreMenuEl, providerSwitchEl, providerPillEl;
  let recallCardEl, recallWordEl, recallMetaEl, recallPhoneticEl, recallTransEl, recallSpeakBtn, recallMasterBtn, recallMuteSiteBtn;
  let providerBtns = {};
  let moreMenuBtns = {};
  let moreMenuOpen = false;
  let lastPillX = null;
  let pillStretchTimer = null;
  let cardOpenRaf = null;
  let crystalSvgSeq = 0;

  function createCrystalBookmarkSvg(saved, size = 16) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');

    if (saved) {
      const uid = `lc${++crystalSvgSeq}`;
      const defs = document.createElementNS(ns, 'defs');

      const grad = document.createElementNS(ns, 'linearGradient');
      grad.setAttribute('id', `${uid}g`);
      grad.setAttribute('x1', '6');
      grad.setAttribute('y1', '2');
      grad.setAttribute('x2', '18');
      grad.setAttribute('y2', '22');
      grad.setAttribute('gradientUnits', 'userSpaceOnUse');
      [
        ['0%', '#38BDF8', '1'],
        ['52%', '#3B82F6', '1'],
        ['100%', '#6366F1', '1']
      ].forEach(([offset, color, opacity]) => {
        const stop = document.createElementNS(ns, 'stop');
        stop.setAttribute('offset', offset);
        stop.setAttribute('stop-color', color);
        stop.setAttribute('stop-opacity', opacity);
        grad.appendChild(stop);
      });

      const tableGrad = document.createElementNS(ns, 'linearGradient');
      tableGrad.setAttribute('id', `${uid}t`);
      tableGrad.setAttribute('x1', '9');
      tableGrad.setAttribute('y1', '6.5');
      tableGrad.setAttribute('x2', '15');
      tableGrad.setAttribute('y2', '17.5');
      tableGrad.setAttribute('gradientUnits', 'userSpaceOnUse');
      [
        ['0%', '#FFFFFF', '0.65'],
        ['100%', '#FFFFFF', '0.08']
      ].forEach(([offset, color, opacity]) => {
        const stop = document.createElementNS(ns, 'stop');
        stop.setAttribute('offset', offset);
        stop.setAttribute('stop-color', color);
        stop.setAttribute('stop-opacity', opacity);
        tableGrad.appendChild(stop);
      });

      defs.append(grad, tableGrad);
      svg.appendChild(defs);

      const addPath = (d, attrs) => {
        const p = document.createElementNS(ns, 'path');
        p.setAttribute('d', d);
        Object.entries(attrs).forEach(([k, v]) => p.setAttribute(k, String(v)));
        svg.appendChild(p);
      };
      addPath('M12 2L17.8 7.3V16.7L12 22L6.2 16.7V7.3L12 2Z', { fill: `url(#${uid}g)` });
      addPath('M12 2L6.2 7.3L9.3 8.6L12 6.5V2Z', { fill: '#FFFFFF', 'fill-opacity': '0.34' });
      addPath('M17.8 16.7L12 22V17.4L14.7 15.4L17.8 16.7Z', { fill: '#0F172A', 'fill-opacity': '0.22' });
      addPath('M12 6.5L14.7 8.6V15.4L12 17.4L9.3 15.4V8.6L12 6.5Z', {
        fill: `url(#${uid}t)`,
        stroke: '#FFFFFF',
        'stroke-opacity': '0.42',
        'stroke-width': '0.65'
      });
      const glint = document.createElementNS(ns, 'circle');
      glint.setAttribute('cx', '9.6');
      glint.setAttribute('cy', '8.7');
      glint.setAttribute('r', '1.15');
      glint.setAttribute('fill', '#FFFFFF');
      glint.setAttribute('fill-opacity', '0.88');
      svg.appendChild(glint);
    } else {
      const addStrokePath = (d, sw, op) => {
        const p = document.createElementNS(ns, 'path');
        p.setAttribute('d', d);
        p.setAttribute('stroke', 'currentColor');
        p.setAttribute('stroke-width', String(sw));
        p.setAttribute('stroke-linecap', 'round');
        p.setAttribute('stroke-linejoin', 'round');
        if (op !== undefined) p.setAttribute('opacity', String(op));
        svg.appendChild(p);
      };
      addStrokePath('M12 2.2L17.6 7.4V16.6L12 21.8L6.4 16.6V7.4L12 2.2Z', 1.75);
      addStrokePath('M12 2.4V6.6M12 17.4V21.6M9.3 8.6L12 6.6L14.7 8.6V15.4L12 17.4L9.3 15.4V8.6Z', 1.35, 0.72);
      addStrokePath('M6.6 7.5L9.3 8.6M17.4 7.5L14.7 8.6M6.6 16.5L9.3 15.4M17.4 16.5L14.7 15.4', 1.2, 0.52);
    }
    return svg;
  }

  const PROVIDER_META = {
    deepseek: { id: 'deepseek', label: 'DeepSeek', shortLabel: 'DeepSeek' },
    youdao: { id: 'youdao', label: '有道翻译', shortLabel: '有道' },
    bing: { id: 'bing', label: '必应翻译', shortLabel: '必应' },
    gemini: { id: 'gemini', label: 'Gemini', shortLabel: 'Gemini' },
    qwen: { id: 'qwen', label: 'Qwen', shortLabel: 'Qwen' },
    google: { id: 'google', label: 'Google 翻译', shortLabel: 'Google' },
    'custom-openai': { id: 'custom-openai', label: '自定义 OpenAI', shortLabel: '自定义' }
  };
  const DEFAULT_PROVIDER_ORDER = ['deepseek', 'youdao', 'bing', 'gemini', 'qwen', 'google', 'custom-openai'];
  let providerOrder = [...DEFAULT_PROVIDER_ORDER];

  function normalizeProviderOrder(raw) {
    const out = [];
    const seen = new Set();
    if (Array.isArray(raw)) {
      for (const id of raw) {
        if (typeof id === 'string' && PROVIDER_META[id] && !seen.has(id)) {
          seen.add(id);
          out.push(id);
        }
      }
    }
    for (const id of DEFAULT_PROVIDER_ORDER) {
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  }

  function syncPinnedProviderOrder() {
    if (!providerSwitchEl || !moreTriggerBtn) return;
    const pinnedIds = providerOrder.slice(0, 3);
    const overflowIds = providerOrder.slice(3);

    // Detach buttons that moved to overflow
    Object.entries(providerBtns).forEach(([id, btn]) => {
      if (!pinnedIds.includes(id) && btn.parentNode === providerSwitchEl) {
        btn.remove();
      }
    });

    // Re-insert the 3 MRU pinned buttons in exact order before moreTriggerBtn
    pinnedIds.forEach((id, idx) => {
      const btn = providerBtns[id];
      const meta = PROVIDER_META[id];
      if (!btn || !meta) return;
      btn.title = `${meta.label}（快捷键 ${idx + 1} · 最近使用自动靠左）`;
      providerSwitchEl.insertBefore(btn, moreTriggerBtn);
    });

    // Update overflow trigger tooltip & menu shortcut hints (1–6)
    moreTriggerBtn.title = `更多引擎：${overflowIds.map((id) => PROVIDER_META[id]?.shortLabel || id).join(' · ')}（快捷键 1–6）`;
    Object.entries(moreMenuBtns).forEach(([id, btn]) => {
      const keyHint = btn.querySelector('.lumina-more-key');
      const idx = providerOrder.indexOf(id);
      if (keyHint && idx >= 0) {
        keyHint.textContent = String(idx + 1);
      }
    });
  }

  function promoteProviderToFront(providerId, persist = true) {
    if (!PROVIDER_META[providerId]) return;
    providerOrder = [providerId, ...providerOrder.filter((id) => id !== providerId)];
    syncPinnedProviderOrder();
    if (persist && isContextValid()) {
      try {
        chrome.storage.local.set({ luminaProviderOrder: providerOrder });
      } catch {
        // ignore
      }
    }
  }

  function closeMoreMenu() {
    moreMenuOpen = false;
    if (moreMenuEl) moreMenuEl.classList.remove('open');
    if (moreTriggerBtn) {
      moreTriggerBtn.classList.remove('open');
      moreTriggerBtn.setAttribute('aria-expanded', 'false');
    }
  }

  function selectProviderFromUI(providerId) {
    closeMoreMenu();
    currentState.provider = providerId;
    settings.provider = providerId;
    settingsLoaded = true;
    promoteProviderToFront(providerId, true);
    updateProviderButtons(true);
    safeSendMessage({ type: 'LUMINA_UPDATE_PREF', payload: { provider: providerId } });
    if (currentState.sourceText) {
      runTranslation(currentState.sourceText, providerId);
    }
  }

  function ensureUI() {
    if (hostEl) return;
    try {
      if (typeof CSS !== 'undefined' && typeof CSS.registerProperty === 'function') {
        CSS.registerProperty({
          name: '--lumina-beam-angle',
          syntax: '<angle>',
          inherits: false,
          initialValue: '0deg'
        });
      }
    } catch {
      // Property may already be registered
    }

    hostEl = document.createElement('div');
    hostEl.id = 'lumina-translate-shadow-host';
    shadow = hostEl.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = STYLES;
    shadow.appendChild(styleEl);

    rootEl = document.createElement('div');
    rootEl.className = 'lumina-root';
    shadow.appendChild(rootEl);

    // Floating micro trigger
    triggerBtn = document.createElement('button');
    triggerBtn.className = 'lumina-trigger';
    triggerBtn.title = 'Lumina 翻译';
    triggerBtn.appendChild(createSvg(ICONS.translate, 16));
    triggerBtn.addEventListener('mousedown', (e) => e.stopPropagation());
    triggerBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const tr = triggerBtn.getBoundingClientRect();
      const origin = tr && tr.width > 0 ? { x: tr.left + tr.width / 2, y: tr.top + tr.height / 2 } : null;
      hideTrigger();
      openCardAtRect(lastRect, lastSelectionText, origin);
    });
    rootEl.appendChild(triggerBtn);

    // Main Translation Popover Card
    cardEl = document.createElement('div');
    cardEl.className = 'lumina-card';
    cardEl.addEventListener('mousedown', (e) => e.stopPropagation());

    // State-driven Orbiting Border Beam (active strictly while loading)
    const beamWrap = document.createElement('div');
    beamWrap.className = 'lumina-beam-wrap';
    beamWrap.setAttribute('aria-hidden', 'true');
    const beamHalo = document.createElement('div');
    beamHalo.className = 'lumina-beam-halo';
    const beamRing = document.createElement('div');
    beamRing.className = 'lumina-beam-ring';
    beamWrap.append(beamHalo, beamRing);
    cardEl.appendChild(beamWrap);

    // Header (Flat, single-deck compact toolbar)
    const header = document.createElement('div');
    header.className = 'lumina-header';

    const brandGroup = document.createElement('div');
    brandGroup.className = 'lumina-brand-group';

    const brand = document.createElement('span');
    brand.className = 'lumina-brand';
    brand.textContent = 'Lumina';

    const createTriangleSvg = (dir) => {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('width', '7.5');
      svg.setAttribute('height', '7.5');
      svg.setAttribute('viewBox', '0 0 8 8');
      svg.setAttribute('fill', 'currentColor');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(ns, 'path');
      path.setAttribute(
        'd',
        dir === 'left'
          ? 'M5.75 1.35a.55.55 0 0 1 .85.46v4.38a.55.55 0 0 1-.85.46L1.95 4.46a.55.55 0 0 1 0-.92l3.8-2.19Z'
          : 'M2.25 1.35a.55.55 0 0 0-.85.46v4.38a.55.55 0 0 0 .85.46l3.8-2.19a.55.55 0 0 0 0-.92l-3.8-2.19Z'
      );
      svg.appendChild(path);
      return svg;
    };

    const navGroup = document.createElement('span');
    navGroup.className = 'lumina-nav-group';
    navGroup.setAttribute('role', 'group');
    navGroup.setAttribute('aria-label', '查询历史导航');

    navBackBtn = document.createElement('button');
    navBackBtn.type = 'button';
    navBackBtn.className = 'lumina-nav-btn';
    navBackBtn.disabled = true;
    navBackBtn.title = '暂无上一个查询';
    navBackBtn.setAttribute('aria-label', '暂无上一个查询');
    navBackBtn.appendChild(createTriangleSvg('left'));
    navBackBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      navigateLookupHistory(-1);
    });

    navForwardBtn = document.createElement('button');
    navForwardBtn.type = 'button';
    navForwardBtn.className = 'lumina-nav-btn';
    navForwardBtn.disabled = true;
    navForwardBtn.title = '暂无下一个查询';
    navForwardBtn.setAttribute('aria-label', '暂无下一个查询');
    navForwardBtn.appendChild(createTriangleSvg('right'));
    navForwardBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      navigateLookupHistory(1);
    });

    navGroup.append(navBackBtn, navForwardBtn);
    brandGroup.append(brand, navGroup);

    const actions = document.createElement('div');
    actions.className = 'lumina-actions';

    langMetaEl = document.createElement('button');
    langMetaEl.className = 'lumina-lang-btn';
    langMetaEl.title = '点击快速切换中英文翻译方向';
    langMetaEl.textContent = 'EN ⇄ 中文';
    langMetaEl.addEventListener('click', () => {
      const nextTarget = (currentState.targetLang || settings.targetLang || 'zh-CN').startsWith('zh') ? 'en-US' : 'zh-CN';
      settings.targetLang = nextTarget;
      safeSendMessage({ type: 'LUMINA_UPDATE_PREF', payload: { targetLang: nextTarget } });
      const nextText = currentState.translatedText || currentState.sourceText;
      if (nextText) runTranslation(nextText, currentState.provider, nextTarget);
    });

    lookupMetaEl = document.createElement('span');
    lookupMetaEl.className = 'lumina-lookup-count';
    lookupMetaEl.style.display = 'none';

    vocabBtn = document.createElement('button');
    vocabBtn.type = 'button';
    vocabBtn.className = 'lumina-icon-btn lumina-crystal-btn';
    vocabBtn.title = '收藏到单词本（快捷键 S）';
    vocabBtn.setAttribute('aria-label', '收藏到单词本');
    vocabBtn.setAttribute('aria-pressed', 'false');
    vocabBtn.appendChild(createCrystalBookmarkSvg(false, 15));
    vocabBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleCurrentWordInVocab();
    });

    youdaoDictLink = document.createElement('a');
    youdaoDictLink.className = 'lumina-icon-btn lumina-youdao-btn';
    youdaoDictLink.href = 'https://dict.youdao.com/';
    youdaoDictLink.title = '前往网页版有道词典查询';
    youdaoDictLink.setAttribute('aria-label', '前往网页版有道词典查询');
    youdaoDictLink.target = '_blank';
    youdaoDictLink.rel = 'noopener noreferrer';
    youdaoDictLink.appendChild(createSvg(ICONS.book, 13));

    pinBtn = document.createElement('button');
    pinBtn.className = 'lumina-icon-btn';
    pinBtn.title = '固定窗口';
    pinBtn.appendChild(createSvg(ICONS.pin, 13));
    pinBtn.addEventListener('click', () => {
      isPinned = !isPinned;
      pinBtn.classList.toggle('active', isPinned);
    });

    copyBtn = document.createElement('button');
    copyBtn.className = 'lumina-icon-btn';
    copyBtn.title = '复制译文';
    copyBtn.appendChild(createSvg(ICONS.copy, 13));
    copyBtn.addEventListener('click', async () => {
      if (!currentState.translatedText) return;
      await navigator.clipboard.writeText(currentState.translatedText).catch(() => {});
      copyBtn.replaceChildren(createSvg(ICONS.check, 13));
      copyBtn.classList.add('active');
      setTimeout(() => {
        copyBtn.replaceChildren(createSvg(ICONS.copy, 13));
        copyBtn.classList.remove('active');
      }, 1200);
    });

    const settingsBtn = document.createElement('button');
    settingsBtn.className = 'lumina-icon-btn';
    settingsBtn.title = '打开扩展设置';
    settingsBtn.appendChild(createSvg(ICONS.settings, 13));
    settingsBtn.addEventListener('click', () => {
      safeSendMessage({ type: 'LUMINA_OPEN_OPTIONS' });
    });

    const closeBtn = document.createElement('button');
    closeBtn.className = 'lumina-icon-btn';
    closeBtn.title = '关闭';
    closeBtn.appendChild(createSvg(ICONS.close, 13));
    closeBtn.addEventListener('click', () => hideCard(true));

    actions.append(langMetaEl, vocabBtn, youdaoDictLink, pinBtn, copyBtn, settingsBtn, closeBtn);
    header.append(brandGroup, lookupMetaEl, actions);
    makeDraggable(header, cardEl);

    // Lightweight 0ms Hover Recall Mini-Card for In-Page Vocabulary Underlines
    recallCardEl = document.createElement('div');
    recallCardEl.className = 'lumina-recall-card';
    recallCardEl.addEventListener('mousedown', (e) => e.stopPropagation());
    recallCardEl.addEventListener('mouseenter', () => {
      if (recallHideTimer !== null) {
        clearTimeout(recallHideTimer);
        recallHideTimer = null;
      }
    });
    recallCardEl.addEventListener('mouseleave', () => {
      scheduleHideRecallCard(180);
    });

    const recallHead = document.createElement('div');
    recallHead.className = 'lumina-recall-head';
    recallWordEl = document.createElement('span');
    recallWordEl.className = 'lumina-recall-word';
    recallMetaEl = document.createElement('span');
    recallMetaEl.className = 'lumina-recall-meta';
    recallHead.append(recallWordEl, recallMetaEl);

    recallPhoneticEl = document.createElement('div');
    recallPhoneticEl.className = 'lumina-recall-phonetic';
    recallTransEl = document.createElement('div');
    recallTransEl.className = 'lumina-recall-trans';

    const recallActions = document.createElement('div');
    recallActions.className = 'lumina-recall-actions';
    const recallGroup = document.createElement('div');
    recallGroup.className = 'lumina-recall-btn-group';

    recallSpeakBtn = document.createElement('button');
    recallSpeakBtn.type = 'button';
    recallSpeakBtn.className = 'lumina-recall-btn';
    recallSpeakBtn.append(createSvg(ICONS.speaker, 12), document.createTextNode('朗读'));
    recallSpeakBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const entry = vocabMap.get(activeRecallKey);
      if (!entry) return;
      const accent = settings.tts?.englishAccent === 'en-GB' ? 'en-GB' : 'en-US';
      speakAccentWord(entry.word, accent, recallSpeakBtn);
    });

    recallMasterBtn = document.createElement('button');
    recallMasterBtn.type = 'button';
    recallMasterBtn.className = 'lumina-recall-btn primary';
    recallMasterBtn.append(createSvg(ICONS.check, 12), document.createTextNode('已掌握'));
    recallMasterBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const key = activeRecallKey;
      if (!key) return;
      hideRecallCard();
      unwrapAllVocabMarks(key);
      const existing = vocabMap.get(key);
      if (existing) {
        vocabMap.set(key, { ...existing, status: 'mastered' });
      }
      safeSendMessage({ type: 'LUMINA_VOCAB_UPDATE', payload: { id: key, status: 'mastered' } });
    });

    recallGroup.append(recallSpeakBtn, recallMasterBtn);

    recallMuteSiteBtn = document.createElement('button');
    recallMuteSiteBtn.type = 'button';
    recallMuteSiteBtn.className = 'lumina-recall-btn quiet';
    recallMuteSiteBtn.textContent = '关闭本站高亮';
    recallMuteSiteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const host = String(window.location.hostname || '').toLowerCase();
      hideRecallCard();
      unwrapAllVocabMarks(null);
      if (host && !vocabSettings.disabledHosts.includes(host)) {
        vocabSettings.disabledHosts.push(host);
      }
      safeSendMessage({ type: 'LUMINA_VOCAB_SET_HIGHLIGHT', payload: { disableHost: host } });
    });

    recallActions.append(recallGroup, recallMuteSiteBtn);
    recallCardEl.append(recallHead, recallPhoneticEl, recallTransEl, recallActions);
    rootEl.appendChild(recallCardEl);

    // Body
    const body = document.createElement('div');
    body.className = 'lumina-body';

    const sourceBlock = document.createElement('div');
    sourceBlock.className = 'lumina-block';
    sourceColEl = document.createElement('div');
    sourceColEl.className = 'lumina-source-col';
    sourceTextEl = document.createElement('div');
    sourceTextEl.className = 'lumina-source-text';
    phoneticRowEl = document.createElement('div');
    phoneticRowEl.className = 'lumina-phonetic-row';
    sourceColEl.append(sourceTextEl, phoneticRowEl);

    sourceSpeakBtn = document.createElement('button');
    sourceSpeakBtn.className = 'lumina-icon-btn';
    sourceSpeakBtn.title = '朗读原文（微软神经语音）';
    sourceSpeakBtn.appendChild(createSvg(ICONS.speaker, 15));
    sourceSpeakBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      speakText('source');
    });
    sourceBlock.append(sourceColEl, sourceSpeakBtn);

    const divider = document.createElement('div');
    divider.className = 'lumina-divider';

    const targetBlock = document.createElement('div');
    targetBlock.className = 'lumina-block';
    targetColEl = document.createElement('div');
    targetColEl.className = 'lumina-source-col';
    targetContainerEl = document.createElement('div');
    targetContainerEl.className = 'lumina-target-text';
    targetColEl.appendChild(targetContainerEl);
    targetSpeakBtn = document.createElement('button');
    targetSpeakBtn.className = 'lumina-icon-btn';
    targetSpeakBtn.title = '朗读译文（微软神经语音）';
    targetSpeakBtn.appendChild(createSvg(ICONS.speaker, 15));
    targetSpeakBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      speakText('target');
    });
    targetBlock.append(targetColEl, targetSpeakBtn);

    dictInfoEl = document.createElement('div');
    dictInfoEl.className = 'lumina-dict-block';

    etymBoxEl = document.createElement('div');
    etymBoxEl.className = 'lumina-etym-box';

    exampleBoxEl = document.createElement('div');
    exampleBoxEl.className = 'lumina-example-block';

    body.append(sourceBlock, divider, targetBlock, dictInfoEl, etymBoxEl, exampleBoxEl);

    // Footer (Plan A Quick Provider Switcher: 3 Pinned + Smart Overflow Menu)
    const footer = document.createElement('div');
    footer.className = 'lumina-footer';

    providerSwitchEl = document.createElement('div');
    providerSwitchEl.className = 'lumina-provider-switch';

    providerPillEl = document.createElement('div');
    providerPillEl.className = 'lumina-provider-pill';
    providerPillEl.setAttribute('aria-hidden', 'true');
    providerSwitchEl.appendChild(providerPillEl);

    DEFAULT_PROVIDER_ORDER.forEach((id) => {
      const p = PROVIDER_META[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lumina-provider-btn';
      btn.textContent = p.shortLabel;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        selectProviderFromUI(p.id);
      });
      providerBtns[p.id] = btn;
    });

    // 4th Smart Overflow Trigger
    moreTriggerBtn = document.createElement('button');
    moreTriggerBtn.type = 'button';
    moreTriggerBtn.className = 'lumina-provider-btn lumina-more-trigger';
    moreTriggerBtn.title = '更多引擎（快捷键 1–6）';
    moreTriggerBtn.setAttribute('aria-expanded', 'false');
    moreTriggerLabelEl = document.createElement('span');
    moreTriggerLabelEl.textContent = '更多';
    const caret = document.createElement('span');
    caret.className = 'lumina-more-caret';
    caret.textContent = '▾';
    moreTriggerBtn.append(moreTriggerLabelEl, caret);
    moreTriggerBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      moreMenuOpen = !moreMenuOpen;
      moreMenuEl.classList.toggle('open', moreMenuOpen);
      moreTriggerBtn.classList.toggle('open', moreMenuOpen);
      moreTriggerBtn.setAttribute('aria-expanded', String(moreMenuOpen));
    });
    providerSwitchEl.appendChild(moreTriggerBtn);

    // Upward 2-column engine menu (symmetric 2x2 free + 2x2 AI)
    moreMenuEl = document.createElement('div');
    moreMenuEl.className = 'lumina-more-menu';
    moreMenuEl.addEventListener('mousedown', (e) => e.stopPropagation());

    const buildMenuGroup = (titleLeft, titleRight, entries) => {
      const group = document.createElement('div');
      const head = document.createElement('div');
      head.className = 'lumina-more-group-head';
      const l = document.createElement('span');
      l.textContent = titleLeft;
      const r = document.createElement('span');
      r.textContent = titleRight;
      head.append(l, r);

      const grid = document.createElement('div');
      grid.className = 'lumina-more-grid';
      entries.forEach((item) => {
        const itemBtn = document.createElement('button');
        itemBtn.type = 'button';
        itemBtn.className = 'lumina-more-item';
        const lbl = document.createElement('span');
        lbl.textContent = item.label;
        const keyHint = document.createElement('span');
        keyHint.className = 'lumina-more-key';
        keyHint.textContent = String(item.shortcut);
        itemBtn.append(lbl, keyHint);
        itemBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          selectProviderFromUI(item.id);
        });
        moreMenuBtns[item.id] = itemBtn;
        grid.appendChild(itemBtn);
      });
      group.append(head, grid);
      return group;
    };

    const freeGroup = buildMenuGroup('免配置免费', '免 Key', [
      { id: 'bing', label: '必应', shortcut: 3 },
      { id: 'google', label: 'Google', shortcut: 6 }
    ]);
    const sep = document.createElement('div');
    sep.className = 'lumina-more-sep';
    const aiGroup = buildMenuGroup('AI 与词典引擎', '按 1–6 秒切', [
      { id: 'deepseek', label: 'DeepSeek', shortcut: 1 },
      { id: 'youdao', label: '有道', shortcut: 2 },
      { id: 'gemini', label: 'Gemini', shortcut: 4 },
      { id: 'qwen', label: 'Qwen', shortcut: 5 }
    ]);
    moreMenuEl.append(freeGroup, sep, aiGroup);
    providerSwitchEl.appendChild(moreMenuEl);
    syncPinnedProviderOrder();

    ttsHintEl = document.createElement('span');
    ttsHintEl.className = 'lumina-wordbook-link';
    ttsHintEl.setAttribute('role', 'link');
    ttsHintEl.setAttribute('tabindex', '0');
    ttsHintEl.textContent = '单词本';
    const openWordbookTarget = () => {
      const targetWord =
        currentWordInsights.dictInfo?.canonicalWord ||
        currentWordInsights.word ||
        currentState.sourceText.trim();
      if (window.location.protocol === 'chrome-extension:' && /\/vocab\.html$/i.test(window.location.pathname)) {
        hideCard(true);
        if (targetWord) {
          window.dispatchEvent(new CustomEvent('lumina:jump-wordbook', { detail: { word: targetWord } }));
        }
        return;
      }
      safeSendMessage({ type: 'LUMINA_OPEN_VOCAB', payload: { word: targetWord } });
    };
    ttsHintEl.addEventListener('click', (e) => {
      e.stopPropagation();
      openWordbookTarget();
    });
    ttsHintEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openWordbookTarget();
      }
    });

    const readerHintEl = document.createElement('span');
    readerHintEl.className = 'lumina-wordbook-link';
    readerHintEl.setAttribute('role', 'link');
    readerHintEl.setAttribute('tabindex', '0');
    readerHintEl.textContent = '文档阅读';
    readerHintEl.title = '打开文档双语对照工作台';
    const openReaderTarget = () => {
      if (window.location.protocol === 'chrome-extension:' && /\/reader\.html$/i.test(window.location.pathname)) {
        hideCard(true);
        return;
      }
      safeSendMessage({ type: 'LUMINA_OPEN_READER' });
    };
    readerHintEl.addEventListener('click', (e) => {
      e.stopPropagation();
      openReaderTarget();
    });
    readerHintEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openReaderTarget();
      }
    });

    const footerLinksEl = document.createElement('div');
    footerLinksEl.className = 'lumina-footer-links';
    footerLinksEl.append(ttsHintEl, readerHintEl);
    footer.append(providerSwitchEl, footerLinksEl);

    cardEl.append(header, body, footer);
    cardEl.addEventListener('mousedown', (e) => {
      if (moreMenuOpen && providerSwitchEl && !providerSwitchEl.contains(e.target)) {
        closeMoreMenu();
      }
    });
    attachCardResizeHandles(cardEl);
    applySavedCardSize();
    rootEl.appendChild(cardEl);
    document.documentElement.appendChild(hostEl);
    applyTheme();
  }

  function updateTtsHint(fallbackNotice) {
    const engine = settings.tts?.engine || 'edge-tts';
    const label =
      engine === 'edge-tts'
        ? '微软神经语音（免 Key）'
        : engine === 'google-free-tts'
          ? 'Google 免费云端语音'
          : engine === 'baidu-free-tts'
            ? '百度免费云端语音'
            : engine === 'gemini-tts'
              ? 'Gemini-TTS'
              : 'Google Cloud TTS';
    if (ttsHintEl) {
      ttsHintEl.textContent = '单词本';
      ttsHintEl.title = fallbackNotice || `直达单词本对应词条 · ${label}`;
    }
    if (sourceSpeakBtn) sourceSpeakBtn.title = `${label} 朗读原文`;
    if (targetSpeakBtn) targetSpeakBtn.title = `${label} 朗读译文`;
  }

  function applyTheme() {
    if (!rootEl) return;
    rootEl.classList.toggle('dark', isDarkMode());
    const fs = Math.min(20, Math.max(12, Math.round(Number(settings.popoverFontSize) || 14)));
    rootEl.style.setProperty('--lumina-fs', `${fs}px`);
    updateTtsHint();
  }

  function measureOffsetInTrack(track, target) {
    let x = 0;
    let y = 0;
    let el = target;
    let reached = false;
    while (el && el !== track) {
      x += el.offsetLeft;
      y += el.offsetTop;
      const parent = el.offsetParent;
      if (parent === track) {
        reached = true;
        break;
      }
      if (parent) {
        x += parent.clientLeft - parent.scrollLeft;
        y += parent.clientTop - parent.scrollTop;
      }
      el = parent;
    }
    if (reached) {
      return {
        x: Math.round(x - track.scrollLeft),
        y: Math.round(y - track.scrollTop),
        w: Math.round(target.offsetWidth),
        h: Math.round(target.offsetHeight)
      };
    }
    const trackRect = track.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const sx = track.offsetWidth > 0 ? trackRect.width / track.offsetWidth : 1;
    const sy = track.offsetHeight > 0 ? trackRect.height / track.offsetHeight : 1;
    const safeSx = sx > 0.05 ? sx : 1;
    const safeSy = sy > 0.05 ? sy : 1;
    return {
      x: Math.round((targetRect.left - trackRect.left) / safeSx),
      y: Math.round((targetRect.top - trackRect.top) / safeSy),
      w: Math.round(targetRect.width / safeSx),
      h: Math.round(targetRect.height / safeSy)
    };
  }

  function syncProviderPill(animate = true) {
    if (!providerPillEl || !providerSwitchEl || !cardEl) return;
    const active = currentState.provider || settings.provider || 'deepseek';
    const pinnedIds = providerOrder.slice(0, 3);
    const target = (pinnedIds.includes(active) && providerBtns[active]) || moreTriggerBtn;
    if (!target) return;
    const { x, y, w, h } = measureOffsetInTrack(providerSwitchEl, target);
    if (!w || !h) return;
    const prevX = lastPillX;
    lastPillX = x;

    providerPillEl.style.width = `${w}px`;
    providerPillEl.style.height = `${h}px`;
    providerPillEl.style.opacity = '1';

    if (pillStretchTimer !== null) {
      clearTimeout(pillStretchTimer);
      pillStretchTimer = null;
    }

    const prefersReduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!animate || prevX === null || Math.abs(x - prevX) < 2 || prefersReduced) {
      providerPillEl.style.transform = `translate3d(${x}px, ${y}px, 0) scaleX(1)`;
      return;
    }

    const stretch = Math.min(1.14, 1 + Math.abs(x - prevX) / 420);
    providerPillEl.style.transform = `translate3d(${x}px, ${y}px, 0) scaleX(${stretch.toFixed(3)})`;
    pillStretchTimer = setTimeout(() => {
      pillStretchTimer = null;
      if (providerPillEl) {
        providerPillEl.style.transform = `translate3d(${x}px, ${y}px, 0) scaleX(1)`;
      }
    }, 105);
  }

  function updateProviderButtons(animate = true) {
    const active = currentState.provider || settings.provider || 'deepseek';
    const pinnedIds = providerOrder.slice(0, 3);
    const isOverflowActive = !pinnedIds.includes(active) && Boolean(PROVIDER_META[active]);
    Object.entries(providerBtns).forEach(([id, btn]) => {
      btn.classList.toggle('active', id === active);
    });
    Object.entries(moreMenuBtns).forEach(([id, btn]) => {
      btn.classList.toggle('active', id === active);
    });
    if (moreTriggerBtn && moreTriggerLabelEl) {
      moreTriggerLabelEl.textContent = isOverflowActive ? PROVIDER_META[active].shortLabel : '更多';
      moreTriggerBtn.classList.toggle('active', isOverflowActive);
    }
    if (youdaoDictLink) {
      const q = (currentState.sourceText || '').trim();
      youdaoDictLink.href = q
        ? `https://dict.youdao.com/w/${encodeURIComponent(q)}/`
        : 'https://dict.youdao.com/';
    }
    requestAnimationFrame(() => syncProviderPill(animate));
  }

  function makeDraggable(handle, target) {
    handle.style.touchAction = 'none';
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (e.target.closest('button, a')) return;
      if (activeDragCleanup) activeDragCleanup();

      const startX = e.clientX;
      const startY = e.clientY;
      const rect = target.getBoundingClientRect();
      const origLeft = rect.left;
      const origTop = rect.top;
      const cardW = target.offsetWidth || 376;
      const cardH = target.offsetHeight || 220;
      let pendingLeft = origLeft;
      let pendingTop = origTop;
      let rafId = null;
      target.style.willChange = 'left, top';

      const flush = () => {
        rafId = null;
        target.style.left = `${pendingLeft}px`;
        target.style.top = `${pendingTop}px`;
      };

      const onMove = (ev) => {
        pendingLeft = Math.max(12, Math.min(window.innerWidth - cardW - 12, origLeft + (ev.clientX - startX)));
        pendingTop = Math.max(12, Math.min(window.innerHeight - cardH - 12, origTop + (ev.clientY - startY)));
        if (rafId === null) {
          rafId = window.requestAnimationFrame(flush);
        }
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', cleanup);
        window.removeEventListener('pointercancel', cleanup);
        window.removeEventListener('blur', cleanup);
        target.style.willChange = '';
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        activeDragCleanup = null;
      };

      activeDragCleanup = cleanup;
      window.addEventListener('pointermove', onMove, { passive: true });
      window.addEventListener('pointerup', cleanup, { passive: true });
      window.addEventListener('pointercancel', cleanup, { passive: true });
      window.addEventListener('blur', cleanup, { passive: true });
    });
  }

  function attachCardResizeHandles(target) {
    const dirs = [
      { dir: 'e', cls: 'lumina-resize-e', title: '拖动调整宽度' },
      { dir: 'w', cls: 'lumina-resize-w', title: '拖动调整宽度' },
      { dir: 's', cls: 'lumina-resize-s', title: '拖动调整高度' },
      { dir: 'sw', cls: 'lumina-resize-sw', title: '拖动调整窗口大小' },
      { dir: 'se', cls: 'lumina-resize-se', title: '拖动调整大小（双击还原默认尺寸）' }
    ];

    dirs.forEach(({ dir, cls, title }) => {
      const handle = document.createElement('div');
      handle.className = cls;
      handle.title = title;
      handle.style.touchAction = 'none';
      if (dir === 'se') {
        handle.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          savedCardSize = { width: 376, height: null };
          applySavedCardSize();
          persistCardSize();
        });
      }
      handle.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        if (activeDragCleanup) activeDragCleanup();

        const startX = e.clientX;
        const startY = e.clientY;
        const rect = target.getBoundingClientRect();
        const startW = rect.width || savedCardSize.width || 376;
        const startH = rect.height || savedCardSize.height || 240;
        const origLeft = rect.left;
        const maxW = Math.min(760, window.innerWidth - 24);
        const maxH = Math.min(760, window.innerHeight - 24);

        let nextW = Math.round(startW);
        let nextH = dir.includes('s') ? Math.round(startH) : savedCardSize.height;
        let nextLeft = origLeft;
        let rafId = null;

        const flush = () => {
          rafId = null;
          target.style.width = `${nextW}px`;
          if (nextH !== null) {
            target.style.height = `${nextH}px`;
            target.classList.add('is-sized');
          }
          if (dir.includes('w')) {
            target.style.left = `${nextLeft}px`;
          }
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
          if (dir.includes('s')) {
            nextH = Math.max(185, Math.min(maxH, Math.round(startH + dy)));
          }
          if (rafId === null) {
            rafId = window.requestAnimationFrame(flush);
          }
        };

        const cleanup = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', cleanup);
          window.removeEventListener('pointercancel', cleanup);
          window.removeEventListener('blur', cleanup);
          if (rafId !== null) {
            window.cancelAnimationFrame(rafId);
            rafId = null;
          }
          activeDragCleanup = null;
          savedCardSize = { width: nextW, height: nextH };
          persistCardSize();
        };

        activeDragCleanup = cleanup;
        window.addEventListener('pointermove', onMove, { passive: true });
        window.addEventListener('pointerup', cleanup, { passive: true });
        window.addEventListener('pointercancel', cleanup, { passive: true });
        window.addEventListener('blur', cleanup, { passive: true });
      });
      target.appendChild(handle);
    });
  }

  function base64ToUint8Array(b64) {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  function unlockAudioContextSync() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!audioCtx || audioCtx.state === 'closed') {
        audioCtx = new AudioCtx();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    } catch {
      return null;
    }
  }

  function showTtsStatusHint(message) {
    if (ttsHintEl && message) {
      ttsHintEl.title = message;
    }
  }

  function stopAudio() {
    speechRequestSeq += 1;
    if (currentSourceNode) {
      currentSourceNode.onended = null;
      try {
        currentSourceNode.stop();
        currentSourceNode.disconnect();
      } catch {
        // ignore
      }
      currentSourceNode = null;
    }
    if (currentAudio) {
      currentAudio.onended = null;
      currentAudio.onerror = null;
      try {
        currentAudio.pause();
      } catch {
        // ignore
      }
      currentAudio = null;
    }
    if (currentBlobUrl) {
      try {
        URL.revokeObjectURL(currentBlobUrl);
      } catch {
        // ignore
      }
      currentBlobUrl = null;
    }
    if (activeOffscreenPlaybackId) {
      activeOffscreenPlaybackId = null;
      safeSendMessage({ type: 'LUMINA_STOP_OFFSCREEN_AUDIO' });
    }
    activeUtterances = [];
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    if (sourceSpeakBtn) {
      sourceSpeakBtn.classList.remove('active');
      sourceSpeakBtn.replaceChildren(createSvg(ICONS.speaker, 15));
    }
    if (targetSpeakBtn) {
      targetSpeakBtn.classList.remove('active');
      targetSpeakBtn.replaceChildren(createSvg(ICONS.speaker, 15));
    }
    if (phoneticRowEl) {
      phoneticRowEl.querySelectorAll('.lumina-phonetic-btn.active').forEach((b) => b.classList.remove('active'));
    }
    if (exampleBoxEl) {
      exampleBoxEl.querySelectorAll('.lumina-example-speak.active').forEach((b) => b.classList.remove('active'));
    }
    if (recallSpeakBtn) {
      recallSpeakBtn.classList.remove('active');
    }
    activeAudioRole = null;
  }

  async function playViaWebAudio(audioContent, reqId, playbackRate = 1.0) {
    const ctx = unlockAudioContextSync();
    if (!ctx) throw new Error('Web Audio API 不可用');
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (ctx.state !== 'running') {
      throw new Error('页面音频上下文被暂停');
    }
    const bytes = base64ToUint8Array(audioContent);
    const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
    if (reqId !== speechRequestSeq) return;
    const source = ctx.createBufferSource();
    source.buffer = decoded;
    if (typeof playbackRate === 'number' && Number.isFinite(playbackRate) && playbackRate > 0) {
      source.playbackRate.value = Math.min(2.0, Math.max(0.6, playbackRate));
    }
    source.connect(ctx.destination);
    currentSourceNode = source;
    source.onended = () => {
      if (currentSourceNode === source) {
        stopAudio();
      }
    };
    source.start(0);
  }

  async function playViaOffscreen(audioContent, mimeType, reqId, playbackRate = 1.0) {
    const playbackId = `lumina-${Date.now()}-${reqId}`;
    return new Promise((resolve, reject) => {
      safeSendMessage(
        {
          type: 'LUMINA_PLAY_OFFSCREEN_AUDIO',
          payload: { audioContent, mimeType, playbackId, playbackRate }
        },
        (res) => {
          if (reqId !== speechRequestSeq) {
            safeSendMessage({ type: 'LUMINA_STOP_OFFSCREEN_AUDIO' });
            resolve();
            return;
          }
          if (!res?.ok) {
            reject(new Error(res?.error || 'Offscreen 播放失败'));
            return;
          }
          activeOffscreenPlaybackId = playbackId;
          resolve();
        }
      );
    });
  }

  async function playViaBlobAudio(audioContent, mimeType, reqId, playbackRate = 1.0) {
    const safeMime = mimeType === 'audio/mp3' ? 'audio/mpeg' : (mimeType || 'audio/mpeg');
    const bytes = base64ToUint8Array(audioContent);
    const blob = new Blob([bytes], { type: safeMime });
    const blobUrl = URL.createObjectURL(blob);
    if (reqId !== speechRequestSeq) {
      URL.revokeObjectURL(blobUrl);
      return;
    }
    const audio = new Audio(blobUrl);
    if (typeof playbackRate === 'number' && Number.isFinite(playbackRate) && playbackRate > 0) {
      audio.playbackRate = Math.min(2.0, Math.max(0.6, playbackRate));
    }
    currentAudio = audio;
    currentBlobUrl = blobUrl;
    audio.onended = () => stopAudio();
    await new Promise((resolve, reject) => {
      let settled = false;
      const done = (err) => {
        if (settled) return;
        settled = true;
        if (err) {
          stopAudio();
          reject(err);
        } else {
          resolve();
        }
      };
      audio.onerror = () => done(new Error('Blob audio decode/playback failed'));
      const p = audio.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          audio.onerror = () => stopAudio();
          done();
        }).catch((err) => done(err));
      } else {
        audio.onerror = () => stopAudio();
        done();
      }
    });
  }

  async function playSynthesizedAudio(audioContent, mimeType, reqId, playbackRate = 1.0) {
    // Layer 1: Chrome MV3 Offscreen Document (runs in extension origin — 100% immune to host webpage CSP & autoplay policies)
    try {
      await playViaOffscreen(audioContent, mimeType, reqId, playbackRate);
      return;
    } catch {
      if (reqId !== speechRequestSeq) return;
    }

    // Layer 2: Gesture-unlocked Web Audio API (decodes ArrayBuffer in memory — also immune to CSP media-src)
    try {
      await playViaWebAudio(audioContent, reqId, playbackRate);
      return;
    } catch {
      if (reqId !== speechRequestSeq) return;
    }

    // Layer 3: Standard Blob Audio fallback
    await playViaBlobAudio(audioContent, mimeType, reqId, playbackRate);
  }

  function speakWithSystemTts(text, lang, meta, reqId) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      stopAudio();
      showTtsStatusHint('当前浏览器不支持系统自带语音朗读', true);
      return;
    }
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
    queue.forEach((seg, idx) => {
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
      utter.onend = () => {
        activeUtterances = activeUtterances.filter((u) => u !== utter);
        if (idx === queue.length - 1 && reqId === speechRequestSeq) stopAudio();
      };
      utter.onerror = () => {
        activeUtterances = activeUtterances.filter((u) => u !== utter);
        if (reqId === speechRequestSeq) stopAudio();
      };
      activeUtterances.push(utter);
      window.speechSynthesis.speak(utter);
    });
  }

  async function speakText(role) {
    const text = role === 'source' ? currentState.sourceText : currentState.translatedText;
    const rawLang = role === 'source' ? currentState.sourceLang : currentState.targetLang;
    const defaultEnAccent = settings.tts?.englishAccent === 'en-GB' ? 'en-GB' : 'en-US';
    const lang = rawLang && rawLang.startsWith('zh') ? 'zh-CN' : defaultEnAccent;
    if (!text) return;

    if (activeAudioRole === role) {
      stopAudio();
      return;
    }

    stopAudio();
    // Unlock Web Audio synchronously inside user click gesture so fallback Layer 2 is always armed
    unlockAudioContextSync();
    const reqId = speechRequestSeq;
    const btn = role === 'source' ? sourceSpeakBtn : targetSpeakBtn;
    activeAudioRole = role;
    btn.classList.add('active');
    btn.replaceChildren(createSvg(ICONS.stop, 13));

    safeSendMessage(
      { type: 'LUMINA_TTS', payload: { text, lang, englishAccent: defaultEnAccent } },
      async (response) => {
        if (reqId !== speechRequestSeq) return;
        if (!response?.ok) {
          if (response?.contextInvalidated) {
            stopAudio();
            showInlineError(response.error || 'Lumina 插件已更新，请刷新当前网页（F5）后继续使用。', true);
            return;
          }
          speakWithSystemTts(text, lang, null, reqId);
          showTtsStatusHint('云端语音暂不可用，已降级为系统语音', false);
          return;
        }
        if (response.data?.fallbackToSystemTts || !response.data?.audioContent) {
          speakWithSystemTts(text, lang, response.data, reqId);
          return;
        }
        try {
          await playSynthesizedAudio(
            response.data.audioContent,
            response.data.mimeType,
            reqId,
            response.data.playbackRate
          );
        } catch {
          speakWithSystemTts(text, lang, null, reqId);
        }
      }
    );
  }

  async function speakAccentWord(word, accent, btnEl, roleOverride) {
    if (!word) return;
    const roleKey = roleOverride || `accent-${accent}`;
    if (activeAudioRole === roleKey) {
      stopAudio();
      return;
    }
    stopAudio();
    unlockAudioContextSync();
    const reqId = speechRequestSeq;
    activeAudioRole = roleKey;
    if (btnEl) btnEl.classList.add('active');

    const englishAccent = accent === 'en-GB' ? 'en-GB' : settings.tts?.englishAccent === 'en-GB' ? 'en-GB' : 'en-US';
    safeSendMessage(
      { type: 'LUMINA_TTS', payload: { text: word, lang: accent, englishAccent } },
      async (response) => {
        if (reqId !== speechRequestSeq) return;
        if (!response?.ok) {
          speakWithSystemTts(word, accent, null, reqId);
          return;
        }
        if (response.data?.fallbackToSystemTts || !response.data?.audioContent) {
          speakWithSystemTts(word, accent, response.data, reqId);
          return;
        }
        try {
          await playSynthesizedAudio(
            response.data.audioContent,
            response.data.mimeType,
            reqId,
            response.data.playbackRate
          );
        } catch {
          speakWithSystemTts(word, accent, null, reqId);
        }
      }
    );
  }

  function showInlineError(message, showReloadAction = false) {
    if (!targetContainerEl) return;
    const wrap = document.createElement('div');
    const err = document.createElement('div');
    err.className = 'lumina-error';
    err.textContent = message;
    wrap.appendChild(err);
    if (showReloadAction) {
      const reloadBtn = document.createElement('button');
      reloadBtn.className = 'lumina-reload-btn';
      reloadBtn.textContent = '刷新当前页面';
      reloadBtn.addEventListener('click', () => window.location.reload());
      wrap.appendChild(reloadBtn);
    } else if (/尚未配置|API Key|应用 ID/.test(String(message || ''))) {
      const switchFreeBtn = document.createElement('button');
      switchFreeBtn.className = 'lumina-reload-btn';
      switchFreeBtn.textContent = '切换免 Key 必应翻译';
      switchFreeBtn.addEventListener('click', () => selectProviderFromUI('bing'));
      wrap.appendChild(switchFreeBtn);
    }
    targetContainerEl.replaceChildren(wrap);
  }

  function showLoadingSkeleton() {
    const wrap = document.createElement('div');
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    wrap.style.gap = '8px';
    const line1 = document.createElement('div');
    line1.className = 'lumina-skeleton';
    line1.style.width = '92%';
    const line2 = document.createElement('div');
    line2.className = 'lumina-skeleton';
    line2.style.width = '68%';
    wrap.append(line1, line2);
    targetContainerEl.replaceChildren(wrap);
  }

  function cloneWordInsightsSnapshot(wi) {
    if (!wi) {
      return {
        word: '',
        fromTarget: false,
        phoneticUs: '',
        phoneticUk: '',
        quickTranslation: '',
        exampleSentence: '',
        exampleSentenceZh: '',
        dictInfo: null,
        etymology: null,
        loadingEtymology: false
      };
    }
    return {
      word: wi.word || '',
      fromTarget: Boolean(wi.fromTarget),
      phoneticUs: wi.phoneticUs || '',
      phoneticUk: wi.phoneticUk || '',
      quickTranslation: wi.quickTranslation || '',
      exampleSentence: wi.exampleSentence || '',
      exampleSentenceZh: wi.exampleSentenceZh || '',
      dictInfo: wi.dictInfo ? { ...wi.dictInfo } : null,
      etymology: wi.etymology ? { ...wi.etymology } : null,
      loadingEtymology: false
    };
  }

  function updateHistoryNavButtons() {
    if (!navBackBtn || !navForwardBtn) return;
    const meta = getLookupHistoryApi().getLookupHistoryMeta(lookupHistoryState);
    navBackBtn.disabled = !meta.canBack;
    navBackBtn.title = meta.canBack ? `返回：${meta.backPreview} (Alt+←)` : '暂无上一个查询';
    navBackBtn.setAttribute(
      'aria-label',
      meta.canBack ? `返回上一个查询：${meta.backPreview}` : '暂无上一个查询'
    );
    navForwardBtn.disabled = !meta.canForward;
    navForwardBtn.title = meta.canForward ? `前进：${meta.forwardPreview} (Alt+→)` : '暂无下一个查询';
    navForwardBtn.setAttribute(
      'aria-label',
      meta.canForward ? `前进下一个查询：${meta.forwardPreview}` : '暂无下一个查询'
    );
  }

  function pushLookupHistoryRecord(text, snapshot) {
    lookupHistoryState = getLookupHistoryApi().pushLookupHistory(lookupHistoryState, text, snapshot);
    updateHistoryNavButtons();
  }

  function patchActiveLookupHistoryRecord(text, updater) {
    lookupHistoryState = getLookupHistoryApi().updateLookupHistorySnapshot(lookupHistoryState, text, updater);
  }

  function navigateLookupHistory(delta) {
    const res = getLookupHistoryApi().stepLookupHistory(lookupHistoryState, delta);
    if (!res || !res.entry) return;
    lookupHistoryState = res.state;
    updateHistoryNavButtons();

    translateRequestSeq += 1;
    wordInsightsSeq += 1;
    if (activeStreamPortRef) {
      try { activeStreamPortRef.disconnect(); } catch { /* ignore */ }
      activeStreamPortRef = null;
    }
    if (cardEl) cardEl.classList.remove('is-loading');
    stopAudio();

    const entry = res.entry;
    const snap = entry.snapshot || {};
    currentState.sourceText = entry.sourceText;
    currentState.translatedText = snap.translatedText || '';
    currentState.sourceLang = snap.sourceLang || 'en-US';
    currentState.targetLang = snap.targetLang || settings.targetLang || 'zh-CN';
    if (snap.provider) {
      currentState.provider = snap.provider;
    }

    sourceTextEl.textContent = entry.sourceText;
    if (langMetaEl) {
      const sLbl = currentState.sourceLang.startsWith('zh')
        ? '中文'
        : currentState.sourceLang.split('-')[0].toUpperCase();
      const tLbl = currentState.targetLang.startsWith('zh')
        ? '中文'
        : currentState.targetLang.split('-')[0].toUpperCase();
      langMetaEl.textContent = `${sLbl} ⇄ ${tLbl}`;
    }
    updateProviderButtons(false);
    updateTtsHint(snap.fallbackNotice || '');
    currentHotLookupCount = 0;

    if (snap.translatedText) {
      targetContainerEl.textContent = snap.translatedText;
      currentWordInsights = cloneWordInsightsSnapshot(snap.wordInsights);
      renderPhoneticStrip();
      renderWordDictAndExample();
      renderWordEtymologySection();
      if (youdaoDictLink) {
        const linkWord =
          extractLookupEnglishWord(entry.sourceText) ||
          (currentState.targetLang.startsWith('en') ? extractTranslatedEnglishWord(snap.translatedText) : '');
        youdaoDictLink.href = linkWord
          ? `https://dict.youdao.com/w/${encodeURIComponent(linkWord)}/`
          : 'https://dict.youdao.com/';
      }
      updateVocabButtonUI(false);
    } else {
      runTranslation(entry.sourceText, snap.provider, snap.targetLang, { fromHistory: true });
    }
  }

  function jumpToCognateWord(nextWord) {
    const clean = extractLookupEnglishWord(nextWord);
    if (!clean) return;
    runTranslation(clean, undefined, 'zh-CN');
  }

  function renderPhoneticStrip() {
    if (!phoneticRowEl) return;
    const hostCol = currentWordInsights.fromTarget && targetColEl ? targetColEl : sourceColEl;
    if (hostCol && phoneticRowEl.parentElement !== hostCol) {
      hostCol.appendChild(phoneticRowEl);
    }
    const { word, phoneticUs, phoneticUk } = currentWordInsights;
    if (!word || (!phoneticUs && !phoneticUk)) {
      phoneticRowEl.textContent = '';
      phoneticRowEl.classList.remove('visible');
      return;
    }
    phoneticRowEl.textContent = '';
    // US FIRST, UK SECOND (explicit user requirement)
    const items = [];
    if (phoneticUs) items.push({ label: '美', accent: 'en-US', ipa: phoneticUs });
    if (phoneticUk) items.push({ label: '英', accent: 'en-GB', ipa: phoneticUk });
    items.forEach((item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lumina-phonetic-btn';
      btn.title = `点击朗读${item.label}式发音 (${item.accent})`;
      const tag = document.createElement('span');
      tag.className = 'lumina-phonetic-tag';
      tag.textContent = item.label;
      const ipa = document.createElement('span');
      ipa.className = 'lumina-phonetic-ipa';
      ipa.textContent = item.ipa;
      btn.append(createSvg(ICONS.speaker, 12), tag, ipa);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        speakAccentWord(word, item.accent, btn);
      });
      phoneticRowEl.appendChild(btn);
    });
    phoneticRowEl.classList.add('visible');
  }

  function renderWordEtymologySection(animateOpen = false) {
    if (!etymBoxEl) return;
    const word = currentWordInsights.word;
    if (!word) {
      etymBoxEl.textContent = '';
      etymBoxEl.classList.remove('visible');
      return;
    }
    etymBoxEl.textContent = '';
    etymBoxEl.classList.add('visible');

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = `lumina-etym-toggle${etymologyExpanded ? ' expanded' : ''}`;
    toggle.setAttribute('aria-expanded', etymologyExpanded ? 'true' : 'false');

    const left = document.createElement('span');
    left.className = 'lumina-etym-toggle-left';
    const previewFormula =
      currentWordInsights.etymology?.parts?.length > 0
        ? currentWordInsights.etymology.parts.map((p) => p.text).join(' + ')
        : '';
    left.textContent = etymologyExpanded
      ? '词根词缀记忆法'
      : previewFormula
        ? `词根词缀 · ${previewFormula}`
        : '词根词缀记忆法 · 点击展开';

    const caret = document.createElement('span');
    caret.className = 'lumina-etym-caret';
    caret.textContent = '▾';
    toggle.append(left, caret);
    toggle.addEventListener('click', (e) => {
      e.stopPropagation();
      const nextExpanded = !etymologyExpanded;
      persistEtymologyExpanded(nextExpanded);
      if (nextExpanded) {
        if (!currentWordInsights.etymology && !currentWordInsights.loadingEtymology) {
          fetchWordInsightsForCard(word, true, currentWordInsights.fromTarget);
        } else {
          renderWordEtymologySection(true);
        }
      } else {
        const existingCollapse = etymBoxEl.querySelector('.lumina-etym-collapse');
        toggle.classList.remove('expanded');
        toggle.setAttribute('aria-expanded', 'false');
        left.textContent = previewFormula ? `词根词缀 · ${previewFormula}` : '词根词缀记忆法 · 点击展开';
        if (existingCollapse) {
          existingCollapse.classList.remove('is-open');
        } else {
          renderWordEtymologySection(false);
        }
      }
    });
    etymBoxEl.appendChild(toggle);

    const collapse = document.createElement('div');
    collapse.className = `lumina-etym-collapse${etymologyExpanded && !animateOpen ? ' is-open' : ''}`;
    const collapseInner = document.createElement('div');
    collapseInner.className = 'lumina-etym-collapse-inner';

    if (etymologyExpanded) {
      const body = document.createElement('div');
      body.className = 'lumina-etym-body';

      if (currentWordInsights.loadingEtymology && !currentWordInsights.etymology) {
        const sk = document.createElement('div');
        sk.className = 'lumina-skeleton';
        sk.style.width = '76%';
        body.appendChild(sk);
      } else if (currentWordInsights.etymology) {
        const etym = currentWordInsights.etymology;
        if (Array.isArray(etym.parts) && etym.parts.length > 0) {
          const formula = document.createElement('div');
          formula.className = 'lumina-etym-formula';
          etym.parts.forEach((part, idx) => {
            if (idx > 0) {
              const plus = document.createElement('span');
              plus.className = 'lumina-etym-plus';
              plus.textContent = '+';
              formula.appendChild(plus);
            }
            const span = document.createElement('span');
            if (part.kind === 'root') span.className = 'lumina-etym-part-root';
            span.textContent = part.text;
            formula.appendChild(span);
            if (part.gloss) {
              const g = document.createElement('span');
              g.className = 'lumina-etym-gloss';
              g.textContent = `(${part.gloss})`;
              formula.appendChild(g);
            }
          });
          body.appendChild(formula);
        }
        if (etym.mnemonic) {
          const mn = document.createElement('div');
          mn.className = 'lumina-etym-mnemonic';
          mn.textContent = etym.mnemonic;
          body.appendChild(mn);
        }
        if (Array.isArray(etym.cognates) && etym.cognates.length > 0) {
          const cogRow = document.createElement('div');
          cogRow.className = 'lumina-cognate-row';
          const lbl = document.createElement('span');
          lbl.textContent = '同根';
          cogRow.appendChild(lbl);
          etym.cognates.forEach((cog) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'lumina-cognate-btn';
            btn.title = `点击跳转到同根词 ${cog.word}`;
            btn.appendChild(document.createTextNode(cog.word));
            if (cog.gloss) {
              const g = document.createElement('span');
              g.className = 'lumina-cognate-gloss';
              g.textContent = cog.gloss;
              btn.appendChild(g);
            }
            btn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              jumpToCognateWord(cog.word);
            });
            cogRow.appendChild(btn);
          });
          body.appendChild(cogRow);
        }
      } else {
        const empty = document.createElement('div');
        empty.className = 'lumina-etym-mnemonic';
        empty.textContent = '暂未获取到词根拆解，请稍后重试。';
        body.appendChild(empty);
      }

      collapseInner.appendChild(body);
    }

    collapse.appendChild(collapseInner);
    etymBoxEl.appendChild(collapse);
    if (etymologyExpanded && animateOpen) {
      requestAnimationFrame(() => collapse.classList.add('is-open'));
    }
  }

  function renderWordDictAndExample() {
    if (dictInfoEl) {
      const di = currentWordInsights.dictInfo;
      dictInfoEl.textContent = '';
      if (!di || (!di.translation && !di.definition && !di.pos)) {
        dictInfoEl.classList.remove('visible');
      } else {
        const metaParts = [];
        if (di.matchedViaLemma && di.canonicalWord) metaParts.push(`原形 ${di.canonicalWord}`);
        if (di.pos) metaParts.push(di.pos);
        if (di.tag) metaParts.push(String(di.tag).toUpperCase().split(/\s+/).slice(0, 4).join(' / '));
        if (metaParts.length > 0) {
          const metaEl = document.createElement('div');
          metaEl.className = 'lumina-dict-meta';
          metaEl.textContent = metaParts.join(' · ');
          dictInfoEl.appendChild(metaEl);
        }
        const zhLines = String(di.translation || '')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(0, 5);
        zhLines.forEach((line) => {
          const row = document.createElement('div');
          row.className = 'lumina-dict-line';
          const m = /^([a-zA-Z]+\.)\s*(.*)$/.exec(line);
          if (m) {
            const posSpan = document.createElement('span');
            posSpan.className = 'lumina-dict-pos';
            posSpan.textContent = m[1];
            const txtSpan = document.createElement('span');
            txtSpan.textContent = m[2];
            row.append(posSpan, txtSpan);
          } else {
            row.textContent = line;
          }
          dictInfoEl.appendChild(row);
        });
        const enLines = String(di.definition || '')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(0, 2);
        enLines.forEach((line) => {
          const enRow = document.createElement('div');
          enRow.className = 'lumina-dict-en';
          enRow.textContent = line;
          dictInfoEl.appendChild(enRow);
        });
        dictInfoEl.classList.add('visible');
      }
    }

    if (exampleBoxEl) {
      exampleBoxEl.textContent = '';
      if (!currentWordInsights.exampleSentence) {
        exampleBoxEl.classList.remove('visible');
      } else {
        const lbl = document.createElement('div');
        lbl.className = 'lumina-example-label';
        lbl.textContent = '例句';

        const enRow = document.createElement('div');
        enRow.className = 'lumina-example-row';
        const en = document.createElement('div');
        en.className = 'lumina-example-en';
        en.textContent = currentWordInsights.exampleSentence;
        const enSpeakBtn = document.createElement('button');
        enSpeakBtn.type = 'button';
        enSpeakBtn.className = 'lumina-example-speak';
        enSpeakBtn.title = '朗读英文例句';
        enSpeakBtn.setAttribute('aria-label', '朗读英文例句');
        enSpeakBtn.appendChild(createSvg(ICONS.speaker, 13));
        const exEnText = currentWordInsights.exampleSentence;
        enSpeakBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const enAccent = settings.tts?.englishAccent === 'en-GB' ? 'en-GB' : 'en-US';
          speakAccentWord(exEnText, enAccent, enSpeakBtn, 'example-en');
        });
        enRow.append(en, enSpeakBtn);
        exampleBoxEl.append(lbl, enRow);

        if (currentWordInsights.exampleSentenceZh) {
          const zhRow = document.createElement('div');
          zhRow.className = 'lumina-example-row';
          const zh = document.createElement('div');
          zh.className = 'lumina-example-zh';
          zh.textContent = currentWordInsights.exampleSentenceZh;
          const zhSpeakBtn = document.createElement('button');
          zhSpeakBtn.type = 'button';
          zhSpeakBtn.className = 'lumina-example-speak';
          zhSpeakBtn.title = '朗读中文例句';
          zhSpeakBtn.setAttribute('aria-label', '朗读中文例句');
          zhSpeakBtn.appendChild(createSvg(ICONS.speaker, 13));
          const exZhText = currentWordInsights.exampleSentenceZh;
          zhSpeakBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            speakAccentWord(exZhText, 'zh-CN', zhSpeakBtn, 'example-zh');
          });
          zhRow.append(zh, zhSpeakBtn);
          exampleBoxEl.appendChild(zhRow);
        }
        exampleBoxEl.classList.add('visible');
      }
    }
  }

  function clearWordInsights() {
    wordInsightsSeq += 1;
    currentWordInsights = {
      word: '',
      fromTarget: false,
      phoneticUs: '',
      phoneticUk: '',
      quickTranslation: '',
      exampleSentence: '',
      exampleSentenceZh: '',
      dictInfo: null,
      etymology: null,
      loadingEtymology: false
    };
    renderPhoneticStrip();
    renderWordDictAndExample();
    renderWordEtymologySection();
  }

  function fetchWordInsightsForCard(word, forceEtymology = false, fromTarget = false) {
    const clean = extractLookupEnglishWord(word);
    if (!clean) {
      clearWordInsights();
      return;
    }
    const wantEtymology = forceEtymology || etymologyExpanded;
    if (
      currentWordInsights.word.toLowerCase() === clean.toLowerCase() &&
      (!wantEtymology || currentWordInsights.etymology)
    ) {
      currentWordInsights.fromTarget = Boolean(fromTarget);
      renderPhoneticStrip();
      renderWordDictAndExample();
      renderWordEtymologySection();
      patchActiveLookupHistoryRecord(currentState.sourceText, (prev) => ({
        ...prev,
        wordInsights: cloneWordInsightsSnapshot(currentWordInsights)
      }));
      return;
    }

    const reqId = ++wordInsightsSeq;
    const isSameWord = currentWordInsights.word.toLowerCase() === clean.toLowerCase();
    currentWordInsights = {
      word: clean,
      fromTarget: Boolean(fromTarget),
      phoneticUs: isSameWord ? currentWordInsights.phoneticUs : '',
      phoneticUk: isSameWord ? currentWordInsights.phoneticUk : '',
      quickTranslation: isSameWord ? currentWordInsights.quickTranslation : '',
      exampleSentence: isSameWord ? currentWordInsights.exampleSentence : '',
      exampleSentenceZh: isSameWord ? currentWordInsights.exampleSentenceZh : '',
      dictInfo: isSameWord ? currentWordInsights.dictInfo : null,
      etymology: isSameWord ? currentWordInsights.etymology : null,
      loadingEtymology: wantEtymology && !(isSameWord && currentWordInsights.etymology)
    };
    renderPhoneticStrip();
    renderWordDictAndExample();
    renderWordEtymologySection();

    safeSendMessage(
      {
        type: 'LUMINA_WORD_INSIGHTS',
        payload: {
          word: clean,
          includeEtymology: wantEtymology,
          provider: currentState.provider || settings.provider
        }
      },
      (res) => {
        if (reqId !== wordInsightsSeq) return;
        currentWordInsights.loadingEtymology = false;
        if (res?.ok && res.data) {
          currentWordInsights.phoneticUs = res.data.phoneticUs || currentWordInsights.phoneticUs;
          currentWordInsights.phoneticUk = res.data.phoneticUk || currentWordInsights.phoneticUk;
          currentWordInsights.quickTranslation = res.data.quickTranslation || currentWordInsights.quickTranslation;
          currentWordInsights.exampleSentence = res.data.exampleSentence || currentWordInsights.exampleSentence;
          currentWordInsights.exampleSentenceZh = res.data.exampleSentenceZh || currentWordInsights.exampleSentenceZh;
          if (res.data.dictInfo) {
            currentWordInsights.dictInfo = res.data.dictInfo;
          }
          if (res.data.etymology) {
            currentWordInsights.etymology = res.data.etymology;
          }
          renderWordDictAndExample();
          // Backfill saved English vocabulary entry immediately if user already bookmarked this word
          const candidate = resolveCurrentEnglishVocab();
          const key = candidate ? normalizeVocabKey(candidate.word) : '';
          if (key && vocabMap.has(key)) {
            safeSendMessage(
              {
                type: 'LUMINA_VOCAB_RECORD_LOOKUP',
                payload: {
                  word: candidate.word,
                  incrementLookup: false,
                  translation: candidate.translation || currentWordInsights.quickTranslation || '',
                  phoneticUs: currentWordInsights.phoneticUs || '',
                  phoneticUk: currentWordInsights.phoneticUk || '',
                  etymologySummary: buildCurrentEtymologySummary(),
                  etymologyMnemonic: buildCurrentEtymologyMnemonic(),
                  contextSentence: candidate.contextSentence || '',
                  contextSentenceZh: candidate.contextSentenceZh || ''
                }
              },
              (recRes) => {
                if (recRes?.ok && recRes.data?.entry) {
                  vocabMap.set(key, recRes.data.entry);
                }
              }
            );
          }
        }
        renderPhoneticStrip();
        renderWordEtymologySection();
        updateVocabButtonUI(false);
        patchActiveLookupHistoryRecord(currentState.sourceText, (prev) => ({
          ...prev,
          wordInsights: cloneWordInsightsSnapshot(currentWordInsights)
        }));
      }
    );
  }

  function updateVocabButtonUI(animatePop = false) {
    if (!vocabBtn) return;
    const candidate = resolveCurrentEnglishVocab();
    const eligible = Boolean(candidate);
    vocabBtn.classList.toggle('visible', eligible);
    if (!eligible) {
      vocabBtn.classList.remove('hot-hint');
      if (lookupMetaEl) {
        lookupMetaEl.textContent = '';
        lookupMetaEl.classList.remove('visible');
      }
      return;
    }
    const key = normalizeVocabKey(candidate.word);
    const favMeta = getActiveFavoriteBookMeta();
    const savedEntry = favMeta.isCustom || favMeta.isPreset ? null : vocabMap.get(key);
    const isSaved = isWordSavedInDefaultBook(key);
    const showHotHint = !isSaved && currentHotLookupCount >= 3;
    vocabBtn.classList.toggle('saved', isSaved);
    vocabBtn.classList.toggle('hot-hint', showHotHint);
    vocabBtn.setAttribute('aria-pressed', isSaved ? 'true' : 'false');
    vocabBtn.title = isSaved
      ? `已收入「${favMeta.name}」（${candidate.word}）· 点击取消（快捷键 S）`
      : showHotHint
        ? `7 天内已查 ${currentHotLookupCount} 次 · 点击收入「${favMeta.name}」（快捷键 S）`
        : `收藏英文「${candidate.word}」到「${favMeta.name}」（快捷键 S）`;
    vocabBtn.replaceChildren(createCrystalBookmarkSvg(isSaved, 16));
    if (animatePop && isSaved) {
      vocabBtn.classList.remove('pop');
      void vocabBtn.offsetWidth;
      vocabBtn.classList.add('pop');
    }
    if (lookupMetaEl) {
      if (savedEntry && savedEntry.lookupCount > 1) {
        lookupMetaEl.textContent = `· 已查 ${savedEntry.lookupCount} 次`;
        lookupMetaEl.classList.add('visible');
      } else if (showHotHint) {
        lookupMetaEl.textContent = `· 7天查了 ${currentHotLookupCount} 次`;
        lookupMetaEl.classList.add('visible');
      } else {
        lookupMetaEl.textContent = '';
        lookupMetaEl.classList.remove('visible');
      }
    }
  }

  function buildCurrentEtymologySummary() {
    const etym = currentWordInsights?.etymology;
    if (!etym) return '';
    if (Array.isArray(etym.parts) && etym.parts.length > 0) {
      return etym.parts
        .map((p) => {
          const token = p.text || p.part || '';
          const gloss = p.gloss || p.meaning || '';
          return gloss ? `${token}(${gloss})` : token;
        })
        .filter(Boolean)
        .join(' + ');
    }
    return '';
  }

  function buildCurrentEtymologyMnemonic() {
    const etym = currentWordInsights?.etymology;
    if (!etym || !etym.mnemonic) return '';
    return String(etym.mnemonic).trim().slice(0, 220);
  }

  function toggleCurrentWordInVocab() {
    const candidate = resolveCurrentEnglishVocab();
    if (!candidate) return;
    const favMeta = getActiveFavoriteBookMeta();
    const insightsMatch =
      currentWordInsights.word &&
      normalizeVocabKey(currentWordInsights.word) === normalizeVocabKey(candidate.word);
    const payload = {
      word: candidate.word,
      bookId: favMeta.id,
      translation: candidate.translation,
      phoneticUs: insightsMatch ? currentWordInsights.phoneticUs || '' : '',
      phoneticUk: insightsMatch ? currentWordInsights.phoneticUk || '' : '',
      etymologySummary: insightsMatch ? buildCurrentEtymologySummary() : '',
      etymologyMnemonic: insightsMatch ? buildCurrentEtymologyMnemonic() : '',
      contextSentence: candidate.contextSentence || '',
      contextSentenceZh: candidate.contextSentenceZh || '',
      sourceTitle: String(document.title || '').trim().slice(0, 120),
      sourceUrl: window.location.href,
      lookupCount: currentHotLookupCount >= 2 ? currentHotLookupCount : 1
    };
    safeSendMessage({ type: 'LUMINA_VOCAB_TOGGLE', payload }, (res) => {
      if (!res?.ok) return;
      const key = normalizeVocabKey(candidate.word);
      const bookId = res.data?.bookId || favMeta.id;
      const bookName = res.data?.bookName || favMeta.name || '我的生词本';
      if (bookId === 'my-favorites') {
        if (res.data?.saved && res.data.entry) {
          vocabMap.set(key, res.data.entry);
          currentHotLookupCount = 0;
          updateVocabButtonUI(true);
          showTtsStatusHint(`已收入「${bookName}」· 自动补全中英双语例句`, false);
        } else {
          vocabMap.delete(key);
          unwrapAllVocabMarks(key);
          updateVocabButtonUI(false);
          showTtsStatusHint(`已从「${bookName}」移除`, false);
        }
      } else if (res.data?.isPreset || PRESET_WORDBOOK_NAMES[bookId]) {
        if (res.data?.override) {
          presetBookOverrides = { ...presetBookOverrides, [bookId]: res.data.override };
        } else {
          const nextOv = { ...presetBookOverrides };
          delete nextOv[bookId];
          presetBookOverrides = nextOv;
        }
        presetWordCheckCache.set(`${bookId}:${key}`, Boolean(res.data?.saved));
        if (res.data?.saved) {
          currentHotLookupCount = 0;
          updateVocabButtonUI(true);
          showTtsStatusHint(`已收入「${bookName}」（${candidate.word}）`, false);
        } else {
          updateVocabButtonUI(false);
          showTtsStatusHint(`已从「${bookName}」移除`, false);
        }
      } else {
        // Sync local customBooksList immediately so UI reflects toggle without waiting for storage event
        const idx = customBooksList.findIndex((b) => b && b.id === bookId);
        if (idx >= 0) {
          const curWords = Array.isArray(customBooksList[idx].words) ? customBooksList[idx].words : [];
          if (res.data?.saved) {
            const exists = curWords.some((it) => normalizeVocabKey(Array.isArray(it) ? it[0] : it) === key);
            if (!exists) {
              customBooksList[idx] = {
                ...customBooksList[idx],
                words: [[candidate.word, payload.sourceTitle || '划词收藏'], ...curWords]
              };
            }
          } else {
            customBooksList[idx] = {
              ...customBooksList[idx],
              words: curWords.filter((it) => normalizeVocabKey(Array.isArray(it) ? it[0] : it) !== key)
            };
          }
        }
        if (res.data?.saved) {
          currentHotLookupCount = 0;
          updateVocabButtonUI(true);
          showTtsStatusHint(`已收入「${bookName}」（${candidate.word}）`, false);
        } else {
          updateVocabButtonUI(false);
          showTtsStatusHint(`已从「${bookName}」移除`, false);
        }
      }
    });
  }

  function runTranslation(text, providerOverride, targetLangOverride, options = {}) {
    const reqSeq = ++translateRequestSeq;
    currentState.sourceText = text;
    currentState.translatedText = '';
    if (providerOverride) {
      settings.provider = providerOverride;
      settingsLoaded = true;
    }
    const resolvedProvider = providerOverride || (settingsLoaded ? settings.provider : undefined);
    currentState.provider = resolvedProvider || settings.provider || 'deepseek';
    const desiredTarget = targetLangOverride || (settingsLoaded ? settings.targetLang : undefined);
    const initialTarget = desiredTarget || settings.targetLang || 'zh-CN';
    if (!options.fromHistory) {
      pushLookupHistoryRecord(text, {
        translatedText: '',
        sourceLang: initialTarget.startsWith('zh') ? 'en-US' : 'zh-CN',
        targetLang: initialTarget,
        provider: currentState.provider,
        fallbackNotice: '',
        wordInsights: null
      });
    } else {
      updateHistoryNavButtons();
    }
    sourceTextEl.textContent = text;
    updateVocabButtonUI(false);
    updateProviderButtons(Boolean(providerOverride));
    updateTtsHint('');
    if (cardEl) cardEl.classList.add('is-loading');
    showLoadingSkeleton();
    stopAudio();

    const lookupWord = extractLookupEnglishWord(text);
    if (lookupWord) {
      fetchWordInsightsForCard(lookupWord, false, false);
    } else {
      clearWordInsights();
    }

    const payload = {
      text,
      style: settings.style
    };
    if (resolvedProvider) payload.provider = resolvedProvider;
    if (desiredTarget) payload.targetLang = desiredTarget;

    let streamRafId = null;
    let pendingStreamText = '';

    const dispatchBackgroundTranslate = (overridePayload, overrideFallbackNotice) => {
      const handleCompletedResponse = (response) => {
        if (reqSeq !== translateRequestSeq) return;
        if (streamRafId !== null) {
          cancelAnimationFrame(streamRafId);
          streamRafId = null;
        }
        if (cardEl) cardEl.classList.remove('is-loading');
        if (!response?.ok) {
          if (!lookupWord) clearWordInsights();
          showInlineError(response?.error || '翻译请求失败', Boolean(response?.contextInvalidated));
          return;
        }
        const d = response.data;
        currentState.translatedText = d.translatedText;
        currentState.sourceLang = d.sourceLang;
        currentState.targetLang = d.targetLang;
        if (d.provider && !d.fallbackFrom && !overrideFallbackNotice) {
          currentState.provider = d.provider;
          settings.provider = d.provider;
          settingsLoaded = true;
          updateProviderButtons(true);
        }
        const finalNotice = overrideFallbackNotice || d.fallbackNotice || '';
        updateTtsHint(finalNotice);
        langMetaEl.textContent = `${d.sourceLang.startsWith('zh') ? '中文' : d.sourceLang.split('-')[0].toUpperCase()} ⇄ ${d.targetLang.startsWith('zh') ? '中文' : d.targetLang.split('-')[0].toUpperCase()}`;
        targetContainerEl.textContent = d.translatedText;

        patchActiveLookupHistoryRecord(text, (prev) => ({
          ...prev,
          translatedText: d.translatedText,
          sourceLang: d.sourceLang,
          targetLang: d.targetLang,
          provider: currentState.provider,
          fallbackNotice: finalNotice,
          wordInsights:
            currentWordInsights.word ? cloneWordInsightsSnapshot(currentWordInsights) : prev.wordInsights
        }));

        if (!lookupWord) {
          const translatedWord =
            d.targetLang && d.targetLang.startsWith('en')
              ? extractTranslatedEnglishWord(d.translatedText)
              : '';
          if (translatedWord) {
            fetchWordInsightsForCard(translatedWord, false, true);
            if (youdaoDictLink) {
              youdaoDictLink.href = `https://dict.youdao.com/w/${encodeURIComponent(translatedWord)}/`;
            }
          } else {
            clearWordInsights();
          }
        }

        updateVocabButtonUI(false);

        const candidate = resolveCurrentEnglishVocab();
        if (candidate) {
          const key = normalizeVocabKey(candidate.word);
          const isFreshLookup = !providerOverride && !targetLangOverride && !options.fromHistory;
          const insightsMatch =
            currentWordInsights.word &&
            normalizeVocabKey(currentWordInsights.word) === key;
          if (vocabMap.has(key)) {
            safeSendMessage(
              {
                type: 'LUMINA_VOCAB_RECORD_LOOKUP',
                payload: {
                  word: candidate.word,
                  incrementLookup: isFreshLookup,
                  translation: candidate.translation,
                  phoneticUs: insightsMatch ? currentWordInsights.phoneticUs || '' : '',
                  phoneticUk: insightsMatch ? currentWordInsights.phoneticUk || '' : '',
                  etymologySummary: insightsMatch ? buildCurrentEtymologySummary() : '',
                  etymologyMnemonic: insightsMatch ? buildCurrentEtymologyMnemonic() : '',
                  contextSentence: candidate.contextSentence || '',
                  contextSentenceZh: candidate.contextSentenceZh || ''
                }
              },
              (recRes) => {
                if (recRes?.ok && recRes.data?.entry) {
                  vocabMap.set(key, recRes.data.entry);
                  updateVocabButtonUI(false);
                }
              }
            );
          } else if (isFreshLookup) {
            currentHotLookupCount = 0;
            safeSendMessage({ type: 'LUMINA_VOCAB_TRACK_LOOKUP', payload: { word: candidate.word } }, (trkRes) => {
              if (reqSeq !== translateRequestSeq) return;
              if (trkRes?.ok && trkRes.data) {
                currentHotLookupCount = Number(trkRes.data.recentCount) || 0;
                updateVocabButtonUI(false);
              }
            });
          }
        }
      };

      if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.connect === 'function') {
        try {
          if (activeStreamPortRef) {
            try { activeStreamPortRef.disconnect(); } catch { /* ignore */ }
          }
          const port = chrome.runtime.connect({ name: 'lumina-translate-stream' });
          activeStreamPortRef = port;
          let settled = false;

          port.onMessage.addListener((msg) => {
            if (reqSeq !== translateRequestSeq) {
              try { port.disconnect(); } catch { /* ignore */ }
              return;
            }
            if (msg?.type === 'delta') {
              pendingStreamText = msg.text || '';
              if (msg.sourceLang && msg.targetLang) {
                langMetaEl.textContent = `${msg.sourceLang.startsWith('zh') ? '中文' : msg.sourceLang.split('-')[0].toUpperCase()} ⇄ ${msg.targetLang.startsWith('zh') ? '中文' : msg.targetLang.split('-')[0].toUpperCase()}`;
              }
              if (streamRafId === null) {
                streamRafId = requestAnimationFrame(() => {
                  streamRafId = null;
                  if (reqSeq !== translateRequestSeq) return;
                  if (cardEl) cardEl.classList.remove('is-loading');
                  targetContainerEl.textContent = pendingStreamText;
                });
              }
              return;
            }
            if (msg?.type === 'done') {
              settled = true;
              try { port.disconnect(); } catch { /* ignore */ }
              handleCompletedResponse({ ok: true, data: msg.data });
              return;
            }
            if (msg?.type === 'error') {
              settled = true;
              try { port.disconnect(); } catch { /* ignore */ }
              handleCompletedResponse({ ok: false, error: msg.error || '翻译请求失败' });
            }
          });

          port.onDisconnect.addListener(() => {
            if (activeStreamPortRef === port) activeStreamPortRef = null;
            if (!settled && reqSeq === translateRequestSeq) {
              const lastErr = chrome.runtime?.lastError?.message || '';
              if (/invalidated/i.test(lastErr)) {
                handleCompletedResponse({ ok: false, error: '扩展已更新，请刷新当前网页', contextInvalidated: true });
              }
            }
          });

          port.postMessage({ type: 'LUMINA_STREAM_TRANSLATE', payload: overridePayload });
          return;
        } catch {
          // fallback to one-shot sendMessage below
        }
      }

      safeSendMessage(
        {
          type: 'LUMINA_TRANSLATE',
          payload: overridePayload
        },
        handleCompletedResponse
      );
    };

    dispatchBackgroundTranslate(payload, '');
  }

  function clampPosition(x, y, width, height) {
    const left = Math.max(12, Math.min(window.innerWidth - width - 12, x));
    const preferBelow = y + height + 16 < window.innerHeight;
    const top = preferBelow ? Math.max(12, y + 10) : Math.max(12, y - height - 14);
    return { left, top };
  }

  function showTrigger(rect) {
    ensureUI();
    const { left, top } = clampPosition(rect.right + 6, rect.bottom, 36, 36);
    triggerBtn.style.left = `${left}px`;
    triggerBtn.style.top = `${top}px`;
    triggerBtn.classList.add('visible');
  }

  function hideTrigger() {
    if (triggerBtn) triggerBtn.classList.remove('visible');
  }

  function openCardAtRect(rect, text, origin = null) {
    ensureUI();
    applySavedCardSize();
    const cardW = Math.min(savedCardSize.width || 376, window.innerWidth - 24);
    const cardH = savedCardSize.height || 240;
    const anchorRect = rect || { left: window.innerWidth / 2 - cardW / 2, bottom: 120, top: 100 };
    const { left, top } = clampPosition(anchorRect.left, anchorRect.bottom, cardW, cardH);
    cardEl.style.left = `${left}px`;
    cardEl.style.top = `${top}px`;

    // Morph smoothly out of the micro-trigger or selection midpoint
    const ox = origin?.x ?? (anchorRect.left + (anchorRect.width || 0) / 2);
    const oy = origin?.y ?? anchorRect.bottom;
    const relX = Math.max(18, Math.min(cardW - 18, Math.round(ox - left)));
    const relY = Math.max(12, Math.min(cardH - 12, Math.round(oy - top)));
    cardEl.style.transformOrigin = `${relX}px ${relY}px`;

    if (cardOpenRaf !== null) {
      cancelAnimationFrame(cardOpenRaf);
      cardOpenRaf = null;
    }
    const wasVisible = cardEl.classList.contains('visible');
    if (!wasVisible) {
      cardEl.classList.add('is-open');
      cardEl.classList.remove('visible');
      cardOpenRaf = requestAnimationFrame(() => {
        cardOpenRaf = null;
        if (cardEl) {
          cardEl.classList.add('visible');
          syncProviderPill(false);
        }
      });
    } else {
      cardEl.classList.add('is-open', 'visible');
      requestAnimationFrame(() => syncProviderPill(false));
    }

    updateHistoryNavButtons();
    runTranslation(text);
  }

  function hideCard(force = false) {
    closeMoreMenu();
    if (isPinned && !force) return;
    if (cardOpenRaf !== null) {
      cancelAnimationFrame(cardOpenRaf);
      cardOpenRaf = null;
    }
    if (cardEl) {
      cardEl.classList.remove('visible', 'is-open', 'is-loading');
    }
    stopAudio();
  }

  function getActiveEditableSelection(mouseEvent) {
    const active = document.activeElement;
    if (!active) return null;
    const tag = active.tagName;
    if (tag !== 'TEXTAREA' && tag !== 'INPUT') return null;
    if (tag === 'INPUT') {
      const type = String(active.type || 'text').toLowerCase();
      if (!['text', 'search', 'url', 'email', 'tel'].includes(type)) return null;
    }
    const start = typeof active.selectionStart === 'number' ? active.selectionStart : 0;
    const end = typeof active.selectionEnd === 'number' ? active.selectionEnd : 0;
    if (end <= start) return null;
    const text = String(active.value || '').slice(start, end).trim();
    if (!text) return null;
    const elRect = active.getBoundingClientRect();
    const x = mouseEvent && typeof mouseEvent.clientX === 'number' ? mouseEvent.clientX : elRect.left + elRect.width * 0.5;
    const y = mouseEvent && typeof mouseEvent.clientY === 'number' ? mouseEvent.clientY : elRect.top + 16;
    const rect = {
      left: Math.max(elRect.left, Math.min(elRect.right - 20, x - 16)),
      top: Math.max(elRect.top, Math.min(elRect.bottom - 18, y - 10)),
      right: Math.min(elRect.right, x + 16),
      bottom: Math.min(elRect.bottom, y + 12),
      width: 32,
      height: 22
    };
    const fullVal = String(active.value || '');
    const ctxStart = Math.max(0, start - 90);
    const ctxEnd = Math.min(fullVal.length, end + 90);
    const context = fullVal.slice(ctxStart, ctxEnd).replace(/\s+/g, ' ').trim();
    return { text, rect, context };
  }

  const handleMouseUp = (e) => {
    if (hostEl && hostEl.contains(e.target)) return;
    const altKey = e.altKey;
    if (mouseUpTimer !== null) {
      clearTimeout(mouseUpTimer);
      mouseUpTimer = null;
    }
    mouseUpTimer = setTimeout(() => {
      mouseUpTimer = null;
      const sel = window.getSelection();
      let text = sel ? sel.toString().trim() : '';
      let rect = null;
      let context = '';

      if (text && sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        const r = range.getBoundingClientRect();
        if (r && (r.width > 0 || r.height > 0)) {
          rect = r;
          context = extractContextSentenceFromRange(range, text);
        }
      }

      if (!text || !rect) {
        const editableSel = getActiveEditableSelection(e);
        if (editableSel) {
          text = editableSel.text;
          rect = editableSel.rect;
          context = editableSel.context;
        }
      }

      if (!text || text.length < 1 || !rect) {
        hideTrigger();
        return;
      }
      if (settings.triggerMode === 'alt' && !altKey) {
        hideTrigger();
        return;
      }

      lastSelectionText = text;
      lastRect = rect;
      lastSelectionContext = context;
      if (settings.triggerMode === 'instant') {
        hideTrigger();
        openCardAtRect(rect, text);
      } else {
        showTrigger(rect);
      }
    }, 15);
  };

  const handleMouseDown = (e) => {
    if (hostEl && hostEl.contains(e.target)) return;
    closeMoreMenu();
    hideTrigger();
    hideRecallCard();
    hideCard(false);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      if (moreMenuOpen) {
        closeMoreMenu();
        return;
      }
      hideTrigger();
      hideRecallCard();
      hideCard(true);
      return;
    }
    if (
      cardEl &&
      cardEl.classList.contains('visible') &&
      e.altKey &&
      !e.metaKey &&
      !e.ctrlKey &&
      (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
    ) {
      const target = e.target;
      const isEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );
      if (!isEditable) {
        const meta = getLookupHistoryApi().getLookupHistoryMeta(lookupHistoryState);
        if (e.key === 'ArrowLeft' && meta.canBack) {
          e.preventDefault();
          navigateLookupHistory(-1);
          return;
        }
        if (e.key === 'ArrowRight' && meta.canForward) {
          e.preventDefault();
          navigateLookupHistory(1);
          return;
        }
      }
    }
    if (
      cardEl &&
      cardEl.classList.contains('visible') &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      (e.key === 's' || e.key === 'S')
    ) {
      const target = e.target;
      if (
        !target ||
        (target.tagName !== 'INPUT' &&
          target.tagName !== 'TEXTAREA' &&
          target.tagName !== 'SELECT' &&
          !target.isContentEditable)
      ) {
        if (resolveCurrentEnglishVocab()) {
          e.preventDefault();
          toggleCurrentWordInVocab();
          return;
        }
      }
    }
    if (
      cardEl &&
      cardEl.classList.contains('visible') &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      e.key >= '1' &&
      e.key <= '7'
    ) {
      const target = e.target;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const nextProvider = providerOrder[Number(e.key) - 1];
      if (nextProvider) {
        e.preventDefault();
        selectProviderFromUI(nextProvider);
      }
    }
  };

  // ───────────────────────────────────────────────────────────────────────────
  // Zero-DOM-Mutation Vocabulary Highlighting (CSS Custom Highlight API)
  // + Single-Pass Lemmatized Scanner + caretRangeFromPoint Hover Recall Card
  // ───────────────────────────────────────────────────────────────────────────
  const SKIP_HIGHLIGHT_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION',
    'CODE', 'PRE', 'SVG', 'CANVAS', 'IFRAME', 'BUTTON', 'A'
  ]);
  const HIGHLIGHT_NAME = 'lumina-vocab';
  const SUPPORTS_CSS_HIGHLIGHTS =
    typeof CSS !== 'undefined' &&
    Boolean(CSS.highlights) &&
    typeof window.Highlight === 'function';

  // O(1) hover lookup index: TextNode -> Array<{ start, end, key, range }>
  let vocabHighlightIndex = new Map();
  let vocabIntersectionObserver = null;
  let pointerHoverRaf = null;
  let lastPointerPos = { x: 0, y: 0 };

  function ensureVocabMarkStyle() {
    if (vocabStyleEl && vocabStyleEl.isConnected) return;
    const existing = document.getElementById('lumina-vocab-mark-style');
    if (existing) {
      vocabStyleEl = existing;
      return;
    }
    vocabStyleEl = document.createElement('style');
    vocabStyleEl.id = 'lumina-vocab-mark-style';
    vocabStyleEl.textContent = `
      ::highlight(${HIGHLIGHT_NAME}) {
        text-decoration: underline dashed rgba(14, 165, 233, 0.78);
        text-decoration-thickness: 1.5px;
        text-underline-offset: 2px;
        background-color: rgba(56, 189, 248, 0.09);
      }
    `;
    (document.head || document.documentElement).appendChild(vocabStyleEl);
  }

  function isHostHighlightActive() {
    if (!vocabSettings.highlightEnabled) return false;
    const proto = String(window.location.protocol || '');
    if (proto !== 'http:' && proto !== 'https:') return false;
    const contentType = String(document.contentType || '').toLowerCase();
    if (contentType === 'application/pdf' || contentType === 'text/plain') return false;
    const host = String(window.location.hostname || '').toLowerCase();
    if (host && vocabSettings.disabledHosts.includes(host)) return false;
    return true;
  }

  function unwrapAllVocabMarks(targetKey = null) {
    if (!targetKey) {
      vocabHighlightIndex.clear();
      if (SUPPORTS_CSS_HIGHLIGHTS) {
        try {
          CSS.highlights.delete(HIGHLIGHT_NAME);
        } catch {
          // ignore
        }
      }
      return;
    }
    const remainingRanges = [];
    for (const [node, hits] of vocabHighlightIndex.entries()) {
      const kept = hits.filter((h) => h.key !== targetKey);
      if (kept.length === 0) {
        vocabHighlightIndex.delete(node);
      } else {
        vocabHighlightIndex.set(node, kept);
        for (const h of kept) remainingRanges.push(h.range);
      }
    }
    if (SUPPORTS_CSS_HIGHLIGHTS) {
      try {
        if (remainingRanges.length === 0) {
          CSS.highlights.delete(HIGHLIGHT_NAME);
        } else {
          CSS.highlights.set(HIGHLIGHT_NAME, new window.Highlight(...remainingRanges));
        }
      } catch {
        // ignore
      }
    }
  }

  function buildActiveVocabSets() {
    const singleWordSet = new Set();
    const phraseSet = new Set();
    for (const e of vocabEntries) {
      if (!e || e.status === 'mastered' || !e.word || e.word.length < 2) continue;
      if (!/[A-Za-z]/.test(e.word)) continue;
      const key = normalizeVocabKey(e.word);
      if (!key) continue;
      if (key.includes(' ')) {
        phraseSet.add(key);
      } else {
        singleWordSet.add(key);
      }
    }
    return { singleWordSet, phraseSet };
  }

  function runVocabHighlightScan() {
    if (!document.body || !SUPPORTS_CSS_HIGHLIGHTS) return;
    if (!isHostHighlightActive()) {
      unwrapAllVocabMarks(null);
      return;
    }
    const { singleWordSet, phraseSet } = buildActiveVocabSets();
    if (singleWordSet.size === 0 && phraseSet.size === 0) {
      unwrapAllVocabMarks(null);
      return;
    }

    ensureVocabMarkStyle();

    const nextIndex = new Map();
    const allRanges = [];
    const perWordCap = 12;
    const totalRangeCap = 600;
    const wordCounts = new Map();

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || node.nodeValue.trim().length < 2) return NodeFilter.FILTER_REJECT;
        if (!/[A-Za-z]/.test(node.nodeValue)) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (SKIP_HIGHLIGHT_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
        if (parent.isContentEditable) return NodeFilter.FILTER_REJECT;
        if (parent.closest('script, style, code, pre, textarea, input, button, a, [contenteditable="true"], #lumina-translate-shadow-host, #lumina-doc-reader-badge')) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    const scanner = globalThis.LuminaCore?.lemma?.scanTextForVocabMatches;
    if (typeof scanner !== 'function') return;

    let current;
    let inspected = 0;
    while ((current = walker.nextNode()) && inspected < 4500 && allRanges.length < totalRangeCap) {
      inspected += 1;
      const text = current.nodeValue;
      if (!text) continue;
      const matches = scanner(text, singleWordSet, { phraseSet, maxMatches: 24 });
      if (!matches.length) continue;

      const nodeHits = [];
      for (const m of matches) {
        if (allRanges.length >= totalRangeCap) break;
        const count = wordCounts.get(m.canonical) || 0;
        if (count >= perWordCap) continue;
        try {
          const range = document.createRange();
          range.setStart(current, m.start);
          range.setEnd(current, m.end);
          allRanges.push(range);
          nodeHits.push({ start: m.start, end: m.end, key: m.canonical, range });
          wordCounts.set(m.canonical, count + 1);
        } catch {
          // ignore detached node edge cases
        }
      }
      if (nodeHits.length > 0) {
        nextIndex.set(current, nodeHits);
      }
    }

    vocabHighlightIndex = nextIndex;
    try {
      if (allRanges.length === 0) {
        CSS.highlights.delete(HIGHLIGHT_NAME);
      } else {
        CSS.highlights.set(HIGHLIGHT_NAME, new window.Highlight(...allRanges));
      }
    } catch {
      // ignore unsupported highlight errors
    }
  }

  function scheduleVocabHighlightScan(delayMs = 320) {
    if (highlightScanTimer !== null) {
      clearTimeout(highlightScanTimer);
      highlightScanTimer = null;
    }
    highlightScanTimer = setTimeout(() => {
      highlightScanTimer = null;
      const exec = () => {
        highlightIdleId = null;
        isScanningVocabMarks = true;
        try {
          runVocabHighlightScan();
        } finally {
          isScanningVocabMarks = false;
        }
      };
      if (typeof window.requestIdleCallback === 'function') {
        highlightIdleId = window.requestIdleCallback(exec, { timeout: 1400 });
      } else {
        exec();
      }
    }, delayMs);
  }

  function ensureVocabMutationObserver() {
    if (vocabMutationObserver || !document.body || typeof MutationObserver === 'undefined') return;
    vocabMutationObserver = new MutationObserver((mutations) => {
      if (isScanningVocabMarks || !isHostHighlightActive() || vocabEntries.length === 0) return;
      let hasAddedContent = false;
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (!m.addedNodes || m.addedNodes.length === 0) continue;
        for (let j = 0; j < m.addedNodes.length; j++) {
          const n = m.addedNodes[j];
          if (n.nodeType === 1) {
            if (n.id === 'lumina-translate-shadow-host' || n.id === 'lumina-doc-reader-badge') {
              continue;
            }
            hasAddedContent = true;
            break;
          } else if (n.nodeType === 3 && n.nodeValue && n.nodeValue.trim().length >= 2) {
            hasAddedContent = true;
            break;
          }
        }
        if (hasAddedContent) break;
      }
      if (hasAddedContent) {
        scheduleVocabHighlightScan(1200);
      }
    });
    vocabMutationObserver.observe(document.body, { childList: true, subtree: true });

    // Viewport-incremental rescan observer for lazy-loaded SPA containers
    if (!vocabIntersectionObserver && typeof IntersectionObserver !== 'undefined') {
      vocabIntersectionObserver = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting) && isHostHighlightActive() && vocabEntries.length > 0) {
            scheduleVocabHighlightScan(500);
          }
        },
        { rootMargin: '200px 0px' }
      );
      const blocks = document.querySelectorAll('article, main, section');
      blocks.forEach((el, idx) => {
        if (idx < 24) vocabIntersectionObserver.observe(el);
      });
    }
  }

  function showRecallCardForHit(key, rect) {
    const entry = vocabMap.get(key);
    if (!entry || !rect) return;
    ensureUI();
    if (recallHideTimer !== null) {
      clearTimeout(recallHideTimer);
      recallHideTimer = null;
    }
    if (activeRecallKey === key && recallCardEl && recallCardEl.classList.contains('visible')) {
      return;
    }
    activeRecallKey = key;
    recallWordEl.textContent = entry.word;
    recallMetaEl.textContent = entry.lookupCount > 1 ? `已查 ${entry.lookupCount} 次` : '单词本';
    const ph = entry.phoneticUs ? `美 ${entry.phoneticUs}` : entry.phoneticUk ? `英 ${entry.phoneticUk}` : '';
    recallPhoneticEl.textContent = ph;
    recallPhoneticEl.style.display = ph ? 'block' : 'none';
    recallTransEl.textContent = entry.translation || '点击划词查看完整释义';

    const cardW = Math.min(284, window.innerWidth - 24);
    const estH = 128;
    const left = Math.max(12, Math.min(window.innerWidth - cardW - 12, rect.left));
    const preferAbove = rect.top > estH + 16;
    const top = preferAbove ? Math.max(12, rect.top - estH - 8) : Math.min(window.innerHeight - estH - 12, rect.bottom + 8);
    recallCardEl.style.left = `${left}px`;
    recallCardEl.style.top = `${top}px`;
    recallCardEl.classList.add('visible');
  }

  function hideRecallCard() {
    if (recallHideTimer !== null) {
      clearTimeout(recallHideTimer);
      recallHideTimer = null;
    }
    activeRecallKey = '';
    if (recallCardEl) recallCardEl.classList.remove('visible');
  }

  function scheduleHideRecallCard(delay = 220) {
    if (recallHideTimer !== null) clearTimeout(recallHideTimer);
    recallHideTimer = setTimeout(() => {
      recallHideTimer = null;
      hideRecallCard();
    }, delay);
  }

  function hitTestVocabHighlightAtPoint(x, y) {
    if (vocabHighlightIndex.size === 0) return null;
    let node = null;
    let offset = -1;
    if (typeof document.caretRangeFromPoint === 'function') {
      const range = document.caretRangeFromPoint(x, y);
      if (range && range.startContainer && range.startContainer.nodeType === 3) {
        node = range.startContainer;
        offset = range.startOffset;
      }
    } else if (typeof document.caretPositionFromPoint === 'function') {
      const pos = document.caretPositionFromPoint(x, y);
      if (pos && pos.offsetNode && pos.offsetNode.nodeType === 3) {
        node = pos.offsetNode;
        offset = pos.offset;
      }
    }
    if (!node || offset < 0) return null;
    const hits = vocabHighlightIndex.get(node);
    if (!hits || hits.length === 0) return null;
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      if (offset >= h.start && offset <= h.end) {
        const rect = h.range.getBoundingClientRect();
        if (
          rect.width > 0 &&
          x >= rect.left - 4 &&
          x <= rect.right + 4 &&
          y >= rect.top - 4 &&
          y <= rect.bottom + 4
        ) {
          return { key: h.key, rect };
        }
      }
    }
    return null;
  }

  const handleVocabPointerMove = (e) => {
    if (vocabHighlightIndex.size === 0) return;
    if (cardEl && cardEl.classList.contains('visible')) return;
    if (hostEl && hostEl.contains(e.target)) return;
    lastPointerPos.x = e.clientX;
    lastPointerPos.y = e.clientY;
    if (pointerHoverRaf !== null) return;
    pointerHoverRaf = requestAnimationFrame(() => {
      pointerHoverRaf = null;
      const hit = hitTestVocabHighlightAtPoint(lastPointerPos.x, lastPointerPos.y);
      if (hit) {
        showRecallCardForHit(hit.key, hit.rect);
      } else if (activeRecallKey) {
        scheduleHideRecallCard(240);
      }
    });
  };

  const handleRuntimeMessage = (message) => {
    if (message?.type === 'LUMINA_TRIGGER_SELECTION' && message.text) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        lastSelectionContext = extractContextSentenceFromRange(range, message.text.trim()) || lastSelectionContext;
      }
      openCardAtRect(lastRect, message.text.trim());
    }
    if (message?.type === 'LUMINA_COMMAND_TRANSLATE') {
      const sel = window.getSelection();
      let text = sel?.toString().trim() || '';
      let rect = lastRect;
      if (text && sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        rect = range.getBoundingClientRect() || lastRect;
        lastSelectionContext = extractContextSentenceFromRange(range, text) || lastSelectionContext;
      } else {
        const editableSel = getActiveEditableSelection(null);
        if (editableSel) {
          text = editableSel.text;
          rect = editableSel.rect;
          lastSelectionContext = editableSel.context;
        }
      }
      if (text) {
        openCardAtRect(rect, text);
      }
    }
    if (message?.type === 'LUMINA_OFFSCREEN_AUDIO_ENDED') {
      if (activeOffscreenPlaybackId && message.playbackId === activeOffscreenPlaybackId) {
        activeOffscreenPlaybackId = null;
        stopAudio();
      }
    }
  };

  document.addEventListener('mouseup', handleMouseUp);
  document.addEventListener('mousedown', handleMouseDown);
  document.addEventListener('keydown', handleKeyDown);
  document.addEventListener('pointermove', handleVocabPointerMove, { passive: true });
  try {
    chrome.runtime.onMessage.addListener(handleRuntimeMessage);
  } catch {
    // ignore
  }

  let docBannerHost = null;

  function maybeMountDocumentReaderBadge() {
    const contentType = String(document.contentType || '').toLowerCase();
    const pathname = String(window.location.pathname || '').toLowerCase();
    const isPdf = contentType === 'application/pdf' || pathname.endsWith('.pdf');
    const isTxt = contentType === 'text/plain' || pathname.endsWith('.txt') || pathname.endsWith('.md');
    if (!isPdf && !isTxt) return;

    docBannerHost = document.createElement('div');
    docBannerHost.id = 'lumina-doc-reader-badge';
    docBannerHost.style.cssText = 'position:fixed;right:20px;bottom:22px;z-index:2147483646;';
    const shadow = docBannerHost.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      .wrap {
        display: inline-flex; align-items: center; gap: 6px; padding: 6px 8px 6px 13px;
        border-radius: 16px;
        background: linear-gradient(155deg, rgba(255,255,255,0.88), rgba(242,248,255,0.78));
        backdrop-filter: blur(32px) saturate(215%);
        -webkit-backdrop-filter: blur(32px) saturate(215%);
        border: 1px solid rgba(255,255,255,0.92);
        box-shadow: inset 0 1px 0 rgba(255,255,255,0.95), 0 14px 34px -10px rgba(15,23,42,0.28);
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
        color: #0f172a; font-size: 12.5px; font-weight: 600;
      }
      @media (prefers-color-scheme: dark) {
        .wrap {
          background: linear-gradient(155deg, rgba(30,37,52,0.88), rgba(18,23,34,0.82));
          border-color: rgba(255,255,255,0.18); color: #f8fafc;
          box-shadow: inset 0 1px 0 rgba(255,255,255,0.22), 0 16px 36px -10px rgba(0,0,0,0.7);
        }
      }
      button {
        border: none; background: transparent; color: inherit; font: inherit;
        cursor: pointer; display: inline-flex; align-items: center; gap: 6px; padding: 2px 4px;
      }
      .launch:hover { color: #0071e3; }
      @media (prefers-color-scheme: dark) { .launch:hover { color: #4ea5ff; } }
      .close {
        width: 22px; height: 22px; border-radius: 8px; justify-content: center;
        opacity: 0.55; font-size: 13px;
      }
      .close:hover { opacity: 1; background: rgba(128,128,128,0.16); }
    `;
    const wrap = document.createElement('div');
    wrap.className = 'wrap';

    const launchBtn = document.createElement('button');
    launchBtn.className = 'launch';
    launchBtn.type = 'button';
    launchBtn.textContent = '用 Lumina 双语对照阅读';
    launchBtn.addEventListener('click', () => {
      safeSendMessage({
        type: 'LUMINA_OPEN_READER',
        payload: { sourceUrl: window.location.href }
      });
    });

    const closeBtn = document.createElement('button');
    closeBtn.className = 'close';
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.title = '隐藏提示';
    closeBtn.addEventListener('click', () => {
      docBannerHost?.remove();
      docBannerHost = null;
    });

    wrap.appendChild(launchBtn);
    wrap.appendChild(closeBtn);
    shadow.appendChild(style);
    shadow.appendChild(wrap);
    (document.body || document.documentElement).appendChild(docBannerHost);
  }

  window.__LUMINA_CLEANUP__ = () => {
    if (mouseUpTimer !== null) {
      clearTimeout(mouseUpTimer);
      mouseUpTimer = null;
    }
    if (pillStretchTimer !== null) {
      clearTimeout(pillStretchTimer);
      pillStretchTimer = null;
    }
    if (cardOpenRaf !== null) {
      cancelAnimationFrame(cardOpenRaf);
      cardOpenRaf = null;
    }
    if (activeDragCleanup) {
      activeDragCleanup();
    }
    translateRequestSeq += 1;
    wordInsightsSeq += 1;
    stopAudio();
    if (audioCtx && audioCtx.state !== 'closed') {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    if (highlightScanTimer !== null) {
      clearTimeout(highlightScanTimer);
      highlightScanTimer = null;
    }
    if (highlightIdleId !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(highlightIdleId);
      highlightIdleId = null;
    }
    if (vocabMutationObserver) {
      vocabMutationObserver.disconnect();
      vocabMutationObserver = null;
    }
    if (vocabIntersectionObserver) {
      vocabIntersectionObserver.disconnect();
      vocabIntersectionObserver = null;
    }
    if (pointerHoverRaf !== null) {
      cancelAnimationFrame(pointerHoverRaf);
      pointerHoverRaf = null;
    }
    if (recallHideTimer !== null) {
      clearTimeout(recallHideTimer);
      recallHideTimer = null;
    }
    unwrapAllVocabMarks(null);
    if (vocabStyleEl) {
      vocabStyleEl.remove();
      vocabStyleEl = null;
    }
    document.removeEventListener('mouseup', handleMouseUp);
    document.removeEventListener('mousedown', handleMouseDown);
    document.removeEventListener('keydown', handleKeyDown);
    document.removeEventListener('pointermove', handleVocabPointerMove);
    try {
      chrome.storage.onChanged.removeListener(handleStorageChange);
      chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
    } catch {
      // ignore
    }
    if (hostEl) {
      hostEl.remove();
      hostEl = null;
    }
    if (docBannerHost) {
      docBannerHost.remove();
      docBannerHost = null;
    }
  };

  loadSettings();
  ensureVocabMutationObserver();
  maybeMountDocumentReaderBadge();
})();
