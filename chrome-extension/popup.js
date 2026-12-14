let currentSettings = { ...globalThis.LUMINA_DEFAULTS };
let lastResult = null;
let audioPlayer = null;
let popupTranslateSeq = 0;
let activePopupStreamPort = null;

const POPUP_HISTORY_KEY = 'luminaPopupLookupHistory';
const POPUP_HISTORY_MAX = 25;

function getPopupHistoryApi() {
  const core = globalThis.LuminaCore && globalThis.LuminaCore.lookupHistory;
  if (core) return core;
  const norm = (t) => String(t || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const preview = (t, max = 16) => {
    const c = String(t || '').trim().replace(/\s+/g, ' ');
    const arr = Array.from(c);
    return arr.length <= max ? c : `${arr.slice(0, max).join('')}…`;
  };
  return {
    createLookupHistory: (maxSize = POPUP_HISTORY_MAX) => ({ entries: [], index: -1, maxSize }),
    restoreLookupHistory: (raw, maxSize = POPUP_HISTORY_MAX) => {
      if (!raw || !Array.isArray(raw.entries) || raw.entries.length === 0) {
        return { entries: [], index: -1, maxSize };
      }
      const entries = raw.entries.slice(-maxSize);
      const index = Math.max(0, Math.min(entries.length - 1, Number(raw.index) || entries.length - 1));
      return { entries, index, maxSize };
    },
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
    enterFreshLookupSlot: (st) => (st.entries.length > 0 ? { ...st, index: st.entries.length } : st),
    getLookupHistoryMeta: (st) => {
      const size = st.entries.length;
      const idx = st.index;
      const canBack = idx > 0 && idx <= size;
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

let popupHistoryState = getPopupHistoryApi().createLookupHistory(POPUP_HISTORY_MAX);

const fromLangLabel = document.getElementById('fromLangLabel');
const toLangLabel = document.getElementById('toLangLabel');
const swapLangBtn = document.getElementById('swapLangBtn');
const engineMeta = document.getElementById('engineMeta');
const sourceInput = document.getElementById('sourceInput');
const translateBtn = document.getElementById('translateBtn');
const resultBox = document.getElementById('resultBox');
const resultText = document.getElementById('resultText');
const statusMsg = document.getElementById('statusMsg');
const youdaoDictLink = document.getElementById('youdaoDictLink');
const popupPanel = document.getElementById('popupPanel');
const popupNavBack = document.getElementById('popupNavBack');
const popupNavForward = document.getElementById('popupNavForward');

function getPopupHistoryStorage() {
  if (typeof chrome !== 'undefined' && chrome.storage) {
    return chrome.storage.session || chrome.storage.local;
  }
  return null;
}

function persistPopupHistory() {
  const store = getPopupHistoryStorage();
  if (!store) return;
  try {
    store.set({ [POPUP_HISTORY_KEY]: popupHistoryState });
  } catch {
    // ignore storage errors
  }
}

function updatePopupHistoryButtons() {
  if (!popupNavBack || !popupNavForward) return;
  const meta = getPopupHistoryApi().getLookupHistoryMeta(popupHistoryState);
  popupNavBack.disabled = !meta.canBack;
  popupNavBack.title = meta.canBack ? `返回：${meta.backPreview} (Alt+←)` : '暂无上一个查询';
  popupNavBack.setAttribute(
    'aria-label',
    meta.canBack ? `返回上一个查询：${meta.backPreview}` : '暂无上一个查询'
  );
  popupNavForward.disabled = !meta.canForward;
  popupNavForward.title = meta.canForward ? `前进：${meta.forwardPreview} (Alt+→)` : '暂无下一个查询';
  popupNavForward.setAttribute(
    'aria-label',
    meta.canForward ? `前进下一个查询：${meta.forwardPreview}` : '暂无下一个查询'
  );
}

function recordPopupHistoryPush(sourceText, data) {
  popupHistoryState = getPopupHistoryApi().pushLookupHistory(popupHistoryState, sourceText, {
    translatedText: data?.translatedText || '',
    sourceLang: data?.sourceLang || (currentSettings.targetLang?.startsWith('zh') ? 'en-US' : 'zh-CN'),
    targetLang: data?.targetLang || currentSettings.targetLang || 'zh-CN',
    provider: data?.provider || currentSettings.provider || 'deepseek',
    fallbackNotice: data?.fallbackNotice || ''
  });
  updatePopupHistoryButtons();
  persistPopupHistory();
}

function navigatePopupHistory(delta) {
  const res = getPopupHistoryApi().stepLookupHistory(popupHistoryState, delta);
  if (!res || !res.entry) return;
  popupHistoryState = res.state;
  updatePopupHistoryButtons();
  persistPopupHistory();

  popupTranslateSeq += 1;
  if (activePopupStreamPort) {
    try { activePopupStreamPort.disconnect(); } catch { /* ignore */ }
    activePopupStreamPort = null;
  }
  translateBtn.textContent = '翻译';
  translateBtn.disabled = false;
  if (popupPanel) popupPanel.classList.remove('is-loading');
  stopPopupAudio();

  const entry = res.entry;
  const snap = entry.snapshot || {};
  sourceInput.value = entry.sourceText;
  updateYoudaoDictLink();

  if (snap.targetLang && snap.targetLang !== currentSettings.targetLang) {
    currentSettings.targetLang = snap.targetLang;
    renderDirection();
  }

  if (snap.translatedText) {
    lastResult = {
      translatedText: snap.translatedText,
      sourceLang: snap.sourceLang || 'en-US',
      targetLang: snap.targetLang || currentSettings.targetLang || 'zh-CN',
      provider: snap.provider || currentSettings.provider,
      fallbackNotice: snap.fallbackNotice || ''
    };
    resultText.textContent = snap.translatedText;
    resultBox.classList.add('visible');
    statusMsg.textContent = snap.fallbackNotice || '';
  } else {
    runQuickTranslate({ skipHistoryPush: true });
  }
}

(() => {
  const store = getPopupHistoryStorage();
  if (!store) return;
  try {
    store.get(POPUP_HISTORY_KEY, (res) => {
      const api = getPopupHistoryApi();
      const restored = api.restoreLookupHistory(res?.[POPUP_HISTORY_KEY], POPUP_HISTORY_MAX);
      if (restored.entries.length > 0) {
        popupHistoryState =
          typeof api.enterFreshLookupSlot === 'function' ? api.enterFreshLookupSlot(restored) : restored;
        updatePopupHistoryButtons();
      }
    });
  } catch {
    // ignore
  }
})();

const PROVIDER_NAMES = {
  gemini: 'Gemini',
  deepseek: 'DeepSeek',
  qwen: 'Qwen',
  youdao: '有道翻译',
  bing: '必应翻译',
  google: 'Google 翻译',
  'custom-openai': '自定义 OpenAI'
};

function updateYoudaoDictLink() {
  if (!youdaoDictLink) return;
  const q = sourceInput.value.trim();
  youdaoDictLink.href = q
    ? `https://dict.youdao.com/w/${encodeURIComponent(q)}/`
    : 'https://dict.youdao.com/';
}

function renderDirection() {
  const isToZh = (currentSettings.targetLang || 'zh-CN').startsWith('zh');
  fromLangLabel.textContent = isToZh ? 'English' : '简体中文';
  toLangLabel.textContent = isToZh ? '简体中文' : 'English';
  const pName = PROVIDER_NAMES[currentSettings.provider] || 'DeepSeek';
  engineMeta.textContent = `${pName} · ${isToZh ? '英译中' : '中译英'}`;
  updateYoudaoDictLink();
}

function mergePopupSettings(incoming) {
  const base = globalThis.LUMINA_DEFAULTS;
  return {
    ...base,
    ...currentSettings,
    ...(incoming || {}),
    tts: {
      ...(base?.tts || {}),
      ...(currentSettings?.tts || {}),
      ...(incoming?.tts || {}),
    },
  };
}

chrome.storage.local.get('luminaSettings', (res) => {
  if (res?.luminaSettings) {
    currentSettings = mergePopupSettings(res.luminaSettings);
  }
  renderDirection();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.luminaSettings?.newValue) {
    currentSettings = mergePopupSettings(changes.luminaSettings.newValue);
    renderDirection();
  }
});

function runQuickTranslate(options = {}) {
  const text = sourceInput.value.trim();
  if (!text) return;
  const reqSeq = ++popupTranslateSeq;
  if (activePopupStreamPort) {
    try { activePopupStreamPort.disconnect(); } catch { /* ignore */ }
    activePopupStreamPort = null;
  }
  stopPopupAudio();
  statusMsg.textContent = '';
  translateBtn.textContent = '翻译中…';
  translateBtn.disabled = true;
  if (popupPanel) popupPanel.classList.add('is-loading');

  const finishLoading = () => {
    if (reqSeq !== popupTranslateSeq) return;
    translateBtn.textContent = '翻译';
    translateBtn.disabled = false;
    if (popupPanel) popupPanel.classList.remove('is-loading');
  };

  const commitPopupResult = (data, notice) => {
    lastResult = data;
    resultText.textContent = data.translatedText || '';
    resultBox.classList.add('visible');
    if (notice) {
      statusMsg.textContent = notice;
    }
    if (!options.skipHistoryPush) {
      recordPopupHistoryPush(text, { ...data, fallbackNotice: notice || data?.fallbackNotice || '' });
    } else {
      popupHistoryState = getPopupHistoryApi().updateLookupHistorySnapshot(popupHistoryState, text, (prev) => ({
        ...prev,
        translatedText: data.translatedText || '',
        sourceLang: data.sourceLang || prev.sourceLang,
        targetLang: data.targetLang || prev.targetLang,
        provider: data.provider || prev.provider,
        fallbackNotice: notice || data?.fallbackNotice || ''
      }));
      persistPopupHistory();
    }
  };

  const dispatchBgFallback = (providerToUse, overrideNotice) => {
    chrome.runtime.sendMessage(
      {
        type: 'LUMINA_TRANSLATE',
        payload: {
          text,
          provider: providerToUse,
          targetLang: currentSettings.targetLang
        }
      },
      (response) => {
        if (reqSeq !== popupTranslateSeq) return;
        finishLoading();
        if (chrome.runtime.lastError || !response?.ok) {
          statusMsg.textContent = response?.error || chrome.runtime.lastError?.message || '翻译失败';
          return;
        }
        const notice = overrideNotice || response.data?.fallbackNotice || '';
        commitPopupResult(response.data, notice);
      }
    );
  };

  const providerToUse = currentSettings.provider;
  const shouldStream =
    currentSettings.streamingEnabled !== false &&
    ['deepseek', 'qwen', 'gemini', 'custom-openai'].includes(providerToUse) &&
    typeof chrome?.runtime?.connect === 'function';

  if (!shouldStream) {
    dispatchBgFallback(providerToUse, '');
    return;
  }

  let settled = false;
  let pendingText = '';
  let rafId = null;
  const flushStreamText = () => {
    rafId = null;
    if (reqSeq !== popupTranslateSeq) return;
    resultText.textContent = pendingText;
    resultBox.classList.add('visible');
  };

  try {
    const port = chrome.runtime.connect({ name: 'lumina-translate-stream' });
    activePopupStreamPort = port;
    port.onMessage.addListener((msg) => {
      if (reqSeq !== popupTranslateSeq) {
        try { port.disconnect(); } catch { /* ignore */ }
        return;
      }
      if (msg?.type === 'delta') {
        pendingText = typeof msg.accumulated === 'string' ? msg.accumulated : pendingText + String(msg.chunk || '');
        if (rafId === null) rafId = requestAnimationFrame(flushStreamText);
      } else if (msg?.type === 'done') {
        settled = true;
        if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
        finishLoading();
        const doneData = msg.data || { translatedText: pendingText };
        commitPopupResult(
          { ...doneData, translatedText: doneData.translatedText || pendingText },
          doneData.fallbackNotice || ''
        );
        try { port.disconnect(); } catch { /* ignore */ }
      } else if (msg?.type === 'error') {
        settled = true;
        if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
        finishLoading();
        statusMsg.textContent = msg.error || '翻译失败';
        try { port.disconnect(); } catch { /* ignore */ }
      }
    });
    port.onDisconnect.addListener(() => {
      if (activePopupStreamPort === port) activePopupStreamPort = null;
      if (settled || reqSeq !== popupTranslateSeq) return;
      settled = true;
      if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
      dispatchBgFallback(providerToUse, '');
    });
    port.postMessage({
      type: 'LUMINA_TRANSLATE_STREAM',
      payload: {
        text,
        provider: providerToUse,
        targetLang: currentSettings.targetLang,
        streamingEnabled: true
      }
    });
  } catch {
    dispatchBgFallback(providerToUse, '');
  }
}

swapLangBtn.addEventListener('click', () => {
  const isToZh = (currentSettings.targetLang || 'zh-CN').startsWith('zh');
  currentSettings.targetLang = isToZh ? 'en-US' : 'zh-CN';
  renderDirection();
  chrome.runtime.sendMessage({
    type: 'LUMINA_UPDATE_PREF',
    payload: { targetLang: currentSettings.targetLang }
  });

  if (lastResult?.translatedText) {
    sourceInput.value = lastResult.translatedText;
    updateYoudaoDictLink();
    runQuickTranslate();
  } else if (sourceInput.value.trim()) {
    runQuickTranslate();
  }
});

document.getElementById('openOptions').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

if (popupNavBack) {
  popupNavBack.addEventListener('click', () => navigatePopupHistory(-1));
}
if (popupNavForward) {
  popupNavForward.addEventListener('click', () => navigatePopupHistory(1));
}

translateBtn.addEventListener('click', () => runQuickTranslate());

sourceInput.addEventListener('input', updateYoudaoDictLink);

sourceInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    runQuickTranslate();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    stopPopupAudio();
    return;
  }
  if (e.altKey && !e.metaKey && !e.ctrlKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    const active = document.activeElement;
    const isEditable = Boolean(
      active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          active.isContentEditable)
    );
    if (!isEditable) {
      const meta = getPopupHistoryApi().getLookupHistoryMeta(popupHistoryState);
      if (e.key === 'ArrowLeft' && meta.canBack) {
        e.preventDefault();
        navigatePopupHistory(-1);
      } else if (e.key === 'ArrowRight' && meta.canForward) {
        e.preventDefault();
        navigatePopupHistory(1);
      }
    }
  }
});

let audioBlobUrl = null;
let popupUtterances = [];
let popupTtsSeq = 0;
try {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.getVoices();
  }
} catch {
  // ignore
}

function stopPopupAudio() {
  popupTtsSeq += 1;
  if (audioPlayer) {
    audioPlayer.onended = null;
    audioPlayer.onerror = null;
    audioPlayer.pause();
    audioPlayer = null;
  }
  if (audioBlobUrl) {
    URL.revokeObjectURL(audioBlobUrl);
    audioBlobUrl = null;
  }
  popupUtterances = [];
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

function speakPopupWithSystemTts(text, lang, meta, reqId) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    statusMsg.textContent = '当前浏览器不支持系统自带语音朗读';
    return;
  }
  if (reqId !== undefined && reqId !== popupTtsSeq) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore
  }
  const voices = window.speechSynthesis.getVoices();
  const qualityRe = /natural|enhanced|google|samantha|daniel|serena|kate|alex|ting-ting|tingting|mei-jia|xiaoxiao|yunxi/i;
  const pickVoice = (locale) => {
    const lower = String(locale || 'en-US').toLowerCase();
    const prefix = lower.startsWith('zh') ? 'zh' : 'en';
    if (lower === 'en-gb' || lower === 'en-us') {
      const exactQuality = voices.find((v) => v.lang.toLowerCase() === lower && qualityRe.test(v.name));
      if (exactQuality) return exactQuality;
      const exact = voices.find((v) => v.lang.toLowerCase() === lower);
      if (exact) return exact;
    }
    return (
      voices.find((v) => v.lang.toLowerCase().startsWith(prefix) && qualityRe.test(v.name)) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(prefix))
    );
  };

  const defaultEnAccent = currentSettings?.tts?.englishAccent === 'en-GB' ? 'en-GB' : 'en-US';
  const fallbackLang = meta?.lang || lang || (/[\u4e00-\u9fff]/.test(text) ? 'zh-CN' : defaultEnAccent);
  const queue =
    Array.isArray(meta?.segments) && meta.segments.length > 0
      ? meta.segments
      : [{ lang: fallbackLang, text: meta?.normalizedText || text }];
  const rate = Math.min(1.6, Math.max(0.65, Number(meta?.speakingRate || 1.0)));

  statusMsg.textContent = meta?.reason || '已自动降级为系统自带语音';
  popupUtterances = [];
  queue.forEach((seg) => {
    const utter = new SpeechSynthesisUtterance(seg.text);
    const targetLang = seg.lang && seg.lang.startsWith('zh')
      ? 'zh-CN'
      : seg.lang === 'en-GB'
        ? 'en-GB'
        : seg.lang === 'en-US'
          ? 'en-US'
          : defaultEnAccent;
    utter.lang = targetLang;
    utter.rate = rate;
    const preferred = pickVoice(targetLang);
    if (preferred) utter.voice = preferred;
    const release = () => {
      popupUtterances = popupUtterances.filter((u) => u !== utter);
    };
    utter.onend = release;
    utter.onerror = release;
    popupUtterances.push(utter);
    window.speechSynthesis.speak(utter);
  });
}

function playTts(text, lang) {
  if (!text) return;
  statusMsg.textContent = '';
  stopPopupAudio();
  const reqId = popupTtsSeq;
  const englishAccent = currentSettings?.tts?.englishAccent === 'en-GB' ? 'en-GB' : 'en-US';
  chrome.runtime.sendMessage({ type: 'LUMINA_TTS', payload: { text, lang, englishAccent } }, (res) => {
    if (reqId !== popupTtsSeq) return;
    if (chrome.runtime.lastError || !res?.ok) {
      speakPopupWithSystemTts(text, lang, null, reqId);
      return;
    }
    if (res.data?.fallbackToSystemTts || !res.data?.audioContent) {
      speakPopupWithSystemTts(text, lang, res.data, reqId);
      return;
    }
    try {
      const safeMime = res.data.mimeType === 'audio/mp3' ? 'audio/mpeg' : (res.data.mimeType || 'audio/mpeg');
      const bin = atob(res.data.audioContent);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: safeMime });
      audioBlobUrl = URL.createObjectURL(blob);
      audioPlayer = new Audio(audioBlobUrl);
      audioPlayer.onended = () => {
        if (reqId === popupTtsSeq) stopPopupAudio();
      };
      audioPlayer.onerror = () => {
        if (reqId !== popupTtsSeq) return;
        stopPopupAudio();
        speakPopupWithSystemTts(text, lang, null, popupTtsSeq);
      };
      audioPlayer.play().catch(() => {
        if (reqId !== popupTtsSeq) return;
        stopPopupAudio();
        speakPopupWithSystemTts(text, lang, null, popupTtsSeq);
      });
    } catch {
      if (reqId !== popupTtsSeq) return;
      stopPopupAudio();
      speakPopupWithSystemTts(text, lang, null, popupTtsSeq);
    }
  });
}

document.getElementById('speakSource').addEventListener('click', () => {
  const isToZh = (currentSettings.targetLang || 'zh-CN').startsWith('zh');
  const enAccent = currentSettings?.tts?.englishAccent === 'en-GB' ? 'en-GB' : 'en-US';
  playTts(sourceInput.value.trim(), lastResult?.sourceLang || (isToZh ? enAccent : 'zh-CN'));
});

document.getElementById('speakTarget').addEventListener('click', () => {
  if (lastResult?.translatedText) {
    const enAccent = currentSettings?.tts?.englishAccent === 'en-GB' ? 'en-GB' : 'en-US';
    const targetLang = lastResult.targetLang?.startsWith('zh') ? 'zh-CN' : enAccent;
    playTts(lastResult.translatedText, targetLang);
  }
});

// PDF / Word / TXT Drag-and-Drop -> IndexedDB Handoff -> Open Bilingual Reader Tab
const openReaderBtn = document.getElementById('openReaderBtn');
const docDropzone = document.getElementById('docDropzone');
const docFileInput = document.getElementById('docFileInput');

async function launchReaderWithFile(file) {
  if (!file) return;
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.doc')) {
    statusMsg.textContent = '暂不支持旧版 .doc 格式，请另存为 .docx 后拖入。';
    return;
  }
  statusMsg.textContent = '';
  try {
    await globalThis.LuminaDocParser.savePendingFile(file);
    chrome.runtime.sendMessage({ type: 'LUMINA_OPEN_READER', payload: { pending: true } });
    window.close();
  } catch (err) {
    statusMsg.textContent = err?.message || '无法读取文件，请重试';
  }
}

const openVocabBtn = document.getElementById('openVocabBtn');
if (openVocabBtn) {
  chrome.storage.local.get('luminaVocab', (res) => {
    const list = Array.isArray(res?.luminaVocab) ? res.luminaVocab : [];
    const now = Date.now();
    const due = list.filter((e) => e && e.status !== 'mastered' && Number(e.nextReviewAt || 0) <= now).length;
    openVocabBtn.title = list.length > 0
      ? `打开单词本 · 已收录 ${list.length} 词${due > 0 ? ` · ${due} 待复习` : ''}`
      : '打开单词本与复习卡片';
  });
  openVocabBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'LUMINA_OPEN_VOCAB' });
    window.close();
  });
}

if (openReaderBtn) {
  openReaderBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'LUMINA_OPEN_READER', payload: {} });
    window.close();
  });
}

if (docDropzone && docFileInput) {
  docDropzone.addEventListener('click', () => docFileInput.click());
  docFileInput.addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (f) void launchReaderWithFile(f);
    e.target.value = '';
  });
  docDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    docDropzone.classList.add('is-drag');
  });
  docDropzone.addEventListener('dragleave', () => {
    docDropzone.classList.remove('is-drag');
  });
  docDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    docDropzone.classList.remove('is-drag');
    const f = e.dataTransfer?.files?.[0];
    if (f) void launchReaderWithFile(f);
  });
}

