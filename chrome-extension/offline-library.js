'use strict';

/**
 * Lumina Translate v2.1.11 — Offline Multi-Wordbook, Built-in ECDICT Dictionary & 5-Mode FSRS + Ear-Training Study Workbench
 * Uses unified cross-wordbook FSRS memory state (IndexedDB word_memory) and 100% offline ECDICT + 11 exam wordbooks.
 */
(function initLuminaOfflineLibrary() {
  const PREFS_KEY = 'luminaExtVocabPrefs';
  const CUSTOM_BOOKS_KEY = 'luminaExtCustomBooks';
  const PRESET_OVERRIDES_KEY = 'luminaExtPresetBookOverrides';
  const BOOK_PROGRESS_KEY = 'luminaExtBookProgress';
  const STUDY_STATS_KEY = 'luminaExtStudyStats';
  const PAGE_SIZE = 40;

  const CATEGORY_META = [
    { id: 'all', label: '全部词书' },
    { id: 'personal', label: '我的' },
    { id: 'k12', label: '中小学' },
    { id: 'academic', label: '大学·考研·出国' },
    { id: 'career', label: '职场托业' },
    { id: 'custom', label: '自定义' },
  ];

  const EXAM_TAG_LABELS = {
    zk: '中考',
    gk: '高考',
    cet4: 'CET-4',
    cet6: 'CET-6',
    ky: '考研',
    toefl: 'TOEFL',
    ielts: 'IELTS',
    gre: 'GRE',
    toeic: 'TOEIC',
  };

  const EXCHANGE_LABELS = {
    p: '过去式',
    d: '过去分词',
    i: '现在分词',
    '3': '三单',
    r: '比较级',
    t: '最高级',
    s: '复数',
    '0': '原形',
  };

  const DEFAULT_PREFS = {
    activeBookId: 'my-favorites',
    defaultFavoriteBookId: 'my-favorites',
    activeCategory: 'all',
    folded: {
      shelf: false,
      dict: false,
      list: false,
    },
  };

  // State
  let offlineDict = {};
  let offlineLemmas = {};
  let dictKeys = [];
  let presetBooks = [];
  let customBooks = [];
  let presetBookOverrides = {};
  let wordToBooks = new Map();
  let bookProgress = {}; // legacy mirror { `${bookId}:${word}`: { status, reviewCount, nextReviewAt, ... } }
  let wordMemoryMap = new Map(); // unified cross-wordbook memory keyed by lowercase word
  let prefs = structuredClone(DEFAULT_PREFS);
  let loaded = false;

  // Daily study stats
  function todayKey() {
    const d = new Date();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${m}-${day}`;
  }

  let studyStats = {
    date: todayKey(),
    completedToday: 0,
    dailyGoal: 20,
    streakDays: 0,
    lastActiveDate: '',
  };

  // Exam book view filters
  let bookFilter = 'all';
  let bookChapter = 'all';
  let bookSearch = '';
  let bookPage = 1;

  // DOM refs
  const shelfSection = document.getElementById('offlineShelfSection');
  const shelfToggleBtn = document.getElementById('shelfToggleBtn');
  const shelfBody = document.getElementById('shelfBody');
  const shelfMetaEl = document.getElementById('offlineBundleBadge');
  const shelfDefaultSummaryEl = document.getElementById('shelfDefaultSummary');
  const defaultFavBookSelect = document.getElementById('defaultFavBookSelect');
  const categoryTabsEl = document.getElementById('bookCategoryTabs');
  const bookGridEl = document.getElementById('bookShelfGrid');
  const newBookBtn = document.getElementById('newCustomBookBtn');

  const dictSection = document.getElementById('offlineDictSection');
  const dictToggleBtn = document.getElementById('dictToggleBtn');
  const dictBody = document.getElementById('dictBody');
  const dictSearchInput = document.getElementById('offlineDictInput');
  const dictResultsEl = document.getElementById('offlineDictResults');
  const dictDetailEl = document.getElementById('offlineDictDetail');

  const personalSheet = document.getElementById('personalVocabSheet');
  const personalDefaultBtn = document.getElementById('personalDefaultBtn');
  const examBookSheet = document.getElementById('examBookSheet');
  const examBookTitleEl = document.getElementById('examBookTitle');
  const examBookDescEl = document.getElementById('examBookDesc');
  const examBookStatsEl = document.getElementById('examBookStats');
  const examDefaultBtn = document.getElementById('examDefaultBtn');
  const examBookToggleBtn = document.getElementById('examBookToggleBtn');
  const examBookBody = document.getElementById('examBookBody');
  const examFilterTabs = document.getElementById('examFilterTabs');
  const examChapterSelect = document.getElementById('examChapterSelect');
  const examSearchInput = document.getElementById('examSearchInput');
  const examWordListEl = document.getElementById('examWordList');
  const examPaginationEl = document.getElementById('examPaginationBar');
  const examReviewBtn = document.getElementById('examReviewBtn');
  const examEarBtn = document.getElementById('examEarBtn');
  const examExportCsvBtn = document.getElementById('examExportCsvBtn');
  const examDeleteBookBtn = document.getElementById('examDeleteBookBtn');
  const statDailyHeaderEl = document.getElementById('statDailyHeader');

  // Floating Multi-Select Action Dock DOM refs
  const earFloatDock = document.getElementById('earFloatDock');
  const earFloatCount = document.getElementById('earFloatCount');
  const earFloatStartBtn = document.getElementById('earFloatStartBtn');
  const earFloatClearBtn = document.getElementById('earFloatClearBtn');

  // Study Workbench DOM refs
  const studyOverlay = document.getElementById('studyWorkbench');
  const studyBookLabel = document.getElementById('studyBookLabel');
  const studyModeDeck = document.getElementById('studyModeDeck');
  const studyDailyBadge = document.getElementById('studyDailyBadge');
  const studyConfigBtn = document.getElementById('studyConfigBtn');
  const studyCloseBtn = document.getElementById('studyCloseBtn');
  const studyProgressFill = document.getElementById('studyProgressFill');
  const studyStage = document.getElementById('studyStage');

  if (!shelfSection || !dictSection || !examBookSheet) return;

  // Multi-select state for exam/custom wordbook cards
  const selectedExamWords = new Set();
  let lastExamSelectBookId = '';
  let lastExamSelectIdx = -1;

  function syncExamFloatDock() {
    const count = selectedExamWords.size;
    if (earFloatCount) earFloatCount.textContent = String(count);
    if (earFloatDock) {
      earFloatDock.hidden = count === 0 || studyState.open || prefs.activeBookId === 'my-favorites';
    }
    if (examEarBtn) {
      examEarBtn.textContent = count > 0 ? `定向磨耳朵 (${count})` : '磨耳朵精听';
    }
  }

  function sendBg(payload) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(payload, (resp) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve(resp || { ok: false });
        });
      } catch (err) {
        resolve({ ok: false, error: String(err) });
      }
    });
  }

  let localAudio = null;
  let localSpeakSeq = 0;
  let localSpeakResolver = null;

  function settleLocalSpeak() {
    const r = localSpeakResolver;
    localSpeakResolver = null;
    if (r) r();
  }

  function stopLocalWordAudio() {
    localSpeakSeq += 1;
    if (typeof window.__luminaStopSpeech === 'function') {
      window.__luminaStopSpeech();
    }
    if (localAudio) {
      try {
        localAudio.onended = null;
        localAudio.onerror = null;
        localAudio.pause();
        localAudio.src = '';
      } catch {
        // ignore
      }
      localAudio = null;
    }
    if (typeof speechSynthesis !== 'undefined') {
      try {
        speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    settleLocalSpeak();
  }

  function base64ToUint8Array(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  async function fetchExtTtsBytes(text, lang = 'en-US', speakingRate = 1.0, signal) {
    const clean = String(text || '').trim();
    if (!clean || signal?.aborted) return null;
    const isEnAccent = lang === 'en-GB' || lang === 'en-US';
    const rate = Number.isFinite(speakingRate) ? Math.max(0.5, Math.min(2.0, speakingRate)) : 1.0;
    const res = await sendBg({
      type: 'LUMINA_TTS',
      payload: {
        text: clean,
        lang,
        ...(isEnAccent ? { englishAccent: lang } : {}),
        speakingRate: rate,
      },
    });
    if (signal?.aborted) return null;
    const audioContent = res?.data?.audioContent;
    if (res && res.ok && audioContent && !res.data?.fallbackToSystemTts) {
      const rawMime = res.data.mimeType || 'audio/mpeg';
      const mime = rawMime === 'audio/mp3' ? 'audio/mpeg' : rawMime;
      return {
        bytes: base64ToUint8Array(audioContent),
        mimeType: mime,
        audioContent,
      };
    }
    return null;
  }

  function speakWord(text, lang = 'en-US', speakingRate = 1.0) {
    const clean = String(text || '').trim();
    if (!clean) return Promise.resolve();
    const rate = Number.isFinite(speakingRate) ? Math.max(0.5, Math.min(2.0, speakingRate)) : 1.0;
    if (typeof window.__luminaSpeakText === 'function') {
      return Promise.resolve(window.__luminaSpeakText(clean, lang, { speakingRate: rate }));
    }
    stopLocalWordAudio();
    const seq = localSpeakSeq;
    const isEnAccent = lang === 'en-GB' || lang === 'en-US';
    return new Promise((resolve) => {
      localSpeakResolver = resolve;
      const done = () => {
        if (localSpeakResolver === resolve) localSpeakResolver = null;
        resolve();
      };
      void sendBg({
        type: 'LUMINA_TTS',
        payload: {
          text: clean,
          lang,
          ...(isEnAccent ? { englishAccent: lang } : {}),
          speakingRate: rate,
        },
      }).then((res) => {
        if (seq !== localSpeakSeq) {
          done();
          return;
        }
        const audioContent = res?.data?.audioContent;
        if (res && res.ok && audioContent && !res.data?.fallbackToSystemTts) {
          const rawMime = res.data.mimeType || 'audio/mpeg';
          const mime = rawMime === 'audio/mp3' ? 'audio/mpeg' : rawMime;
          const a = new Audio(`data:${mime};base64,${audioContent}`);
          if (Math.abs(rate - 1.0) > 0.02) {
            try {
              a.playbackRate = rate;
            } catch {
              // ignore
            }
          }
          localAudio = a;
          const finishAudio = () => {
            if (localAudio === a) localAudio = null;
            done();
          };
          a.onended = finishAudio;
          a.onerror = finishAudio;
          void a.play().catch(finishAudio);
        } else if (typeof speechSynthesis !== 'undefined') {
          try {
            speechSynthesis.cancel();
            const u = new SpeechSynthesisUtterance(clean);
            u.lang = lang;
            u.rate = rate;
            u.onend = done;
            u.onerror = done;
            speechSynthesis.speak(u);
          } catch {
            done();
          }
        } else {
          done();
        }
      });
    });
  }

  let activeExampleSpeakBtn = null;
  function createTtsSpeakerButton(text, lang, label) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'exam-ex-btn';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '15');
    svg.setAttribute('height', '15');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    poly.setAttribute('points', '11 5 6 9 2 9 2 15 6 15 11 19 11 5');
    const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p1.setAttribute('d', 'M15.54 8.46a5 5 0 0 1 0 7.07');
    const p2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p2.setAttribute('d', 'M19.07 4.93a10 10 0 0 1 0 14.14');
    svg.append(poly, p1, p2);
    btn.appendChild(svg);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (activeExampleSpeakBtn && activeExampleSpeakBtn !== btn) {
        activeExampleSpeakBtn.classList.remove('is-speaking');
      }
      activeExampleSpeakBtn = btn;
      btn.classList.add('is-speaking');
      void speakWord(text, lang).finally(() => {
        btn.classList.remove('is-speaking');
        if (activeExampleSpeakBtn === btn) activeExampleSpeakBtn = null;
      });
    });
    return btn;
  }

  function appendExampleSentenceItem(container, ex, itemClass = 'exam-ex-item', zhClass = 'exam-word-ex-zh') {
    if (!ex || (!ex.en && !ex.zh)) return;
    const item = document.createElement('div');
    item.className = itemClass;
    if (ex.en) {
      const enRow = document.createElement('div');
      enRow.className = 'exam-ex-row';
      const enText = document.createElement('div');
      enText.className = 'exam-ex-text';
      enText.textContent = ex.en;
      enRow.append(enText, createTtsSpeakerButton(ex.en, 'en-US', '朗读英文例句'));
      item.appendChild(enRow);
    }
    if (ex.zh) {
      const zhRow = document.createElement('div');
      zhRow.className = 'exam-ex-row';
      const zhText = document.createElement('div');
      zhText.className = `exam-ex-text ${zhClass}`;
      zhText.textContent = ex.zh;
      zhRow.append(zhText, createTtsSpeakerButton(ex.zh, 'zh-CN', '朗读中文例句'));
      item.appendChild(zhRow);
    }
    container.appendChild(item);
  }

  function decodeRow(word) {
    const row = offlineDict[word] || offlineDict[String(word || '').toLowerCase()];
    if (!Array.isArray(row)) {
      return {
        word,
        phonetic: '',
        translation: '',
        definition: '',
        pos: '',
        tag: '',
        collins: 0,
        oxford: 0,
        bnc: 0,
        frq: 0,
        exchange: '',
        etymologySummary: '',
        etymologyMnemonic: '',
        cognates: [],
        examples: [],
      };
    }
    const rawPh = String(row[0] || '').trim();
    const dbCore = globalThis.LuminaCore?.db;
    const cognates = dbCore?.normalizeCompactCognates
      ? dbCore.normalizeCompactCognates(row[12])
      : Array.isArray(row[12])
        ? row[12].map((c) => (Array.isArray(c) ? { word: String(c[0] || ''), gloss: String(c[1] || '') } : c))
        : [];
    const examples = dbCore?.normalizeCompactExamples
      ? dbCore.normalizeCompactExamples(row[13])
      : Array.isArray(row[13])
        ? row[13].map((e) => (Array.isArray(e) ? { en: String(e[0] || ''), zh: String(e[1] || '') } : e))
        : [];
    return {
      word,
      phonetic: rawPh ? `/${rawPh.replace(/^\/+|\/+$/g, '')}/` : '',
      translation: String(row[1] || ''),
      definition: String(row[2] || ''),
      pos: String(row[3] || ''),
      tag: String(row[4] || ''),
      collins: Number(row[5] || 0),
      oxford: Number(row[6] || 0),
      bnc: Number(row[7] || 0),
      frq: Number(row[8] || 0),
      exchange: String(row[9] || ''),
      etymologySummary: String(row[10] || ''),
      etymologyMnemonic: String(row[11] || ''),
      cognates,
      examples,
    };
  }

  function parseTags(tagStr) {
    return String(tagStr || '')
      .split(/\s+/)
      .filter(Boolean)
      .map((t) => EXAM_TAG_LABELS[t.toLowerCase()] || t.toUpperCase());
  }

  function parseExchange(exStr) {
    const out = [];
    for (const part of String(exStr || '').split('/')) {
      const idx = part.indexOf(':');
      if (idx <= 0) continue;
      const code = part.slice(0, idx);
      const val = part.slice(idx + 1).trim();
      if (val && EXCHANGE_LABELS[code]) {
        out.push(`${EXCHANGE_LABELS[code]}: ${val}`);
      }
    }
    return out;
  }

  function savePrefs() {
    try {
      void chrome.storage.local.set({ [PREFS_KEY]: prefs });
    } catch {
      // ignore
    }
  }

  function saveCustomBooks() {
    try {
      void chrome.storage.local.set({ [CUSTOM_BOOKS_KEY]: customBooks });
    } catch {
      // ignore
    }
  }

  function saveBookProgress() {
    try {
      void chrome.storage.local.set({ [BOOK_PROGRESS_KEY]: bookProgress });
    } catch {
      // ignore
    }
  }

  function syncDailyStatsHeader() {
    if (statDailyHeaderEl) {
      statDailyHeaderEl.textContent = `今日背词 ${studyStats.completedToday}/${studyStats.dailyGoal}`;
    }
    if (studyDailyBadge) {
      const streakTxt = studyStats.streakDays > 0 ? ` · 连续 ${studyStats.streakDays} 天` : '';
      studyDailyBadge.textContent = `今日 ${studyStats.completedToday} / ${studyStats.dailyGoal}${streakTxt}`;
    }
  }

  function saveStudyStats() {
    syncDailyStatsHeader();
    try {
      void chrome.storage.local.set({ [STUDY_STATS_KEY]: studyStats });
    } catch {
      // ignore
    }
  }

  function recordCompletedStudyWord() {
    const today = todayKey();
    if (studyStats.date !== today) {
      const yest = new Date(Date.now() - 86400_000);
      const yKey = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(yest.getDate()).padStart(2, '0')}`;
      studyStats.streakDays = studyStats.lastActiveDate === yKey ? studyStats.streakDays : 0;
      studyStats.date = today;
      studyStats.completedToday = 0;
    }
    studyStats.completedToday += 1;
    if (studyStats.lastActiveDate !== today) {
      studyStats.streakDays = Math.max(1, studyStats.streakDays + 1);
      studyStats.lastActiveDate = today;
    }
    saveStudyStats();
  }

  function normalizeMemKey(word) {
    return String(word || '').trim().toLowerCase();
  }

  function getProgress(bookId, word) {
    const key = normalizeMemKey(word);
    const unified = key ? wordMemoryMap.get(key) : null;
    if (unified) return unified;
    const legacy = bookProgress[`${bookId}:${word}`] || bookProgress[`${bookId}:${key}`];
    if (legacy) return legacy;
    return { status: 'new', reviewCount: 0, nextReviewAt: 0 };
  }

  function setWordStatus(bookId, word, status, grade) {
    const cleanWord = normalizeMemKey(word);
    if (!cleanWord) return;
    const key = `${bookId}:${word}`;
    const prev = getProgress(bookId, word);
    const now = Date.now();
    let nextMem;

    if (grade && globalThis.LuminaCore?.fsrs?.scheduleFsrsGrade) {
      const scheduled = globalThis.LuminaCore.fsrs.scheduleFsrsGrade(prev, grade, now);
      nextMem = {
        word: cleanWord,
        status: scheduled.status,
        reviewCount: scheduled.reviewCount,
        nextReviewAt: scheduled.nextReviewAt,
        lastReviewAt: scheduled.lastReviewAt,
        stability: scheduled.stability,
        difficulty: scheduled.difficulty,
        reps: scheduled.reps,
        lapses: scheduled.lapses,
        fsrsState: scheduled.fsrsState,
        updatedAt: now,
      };
    } else if (grade) {
      let reviewCount = Number(prev.reviewCount || 0) + 1;
      let nextStatus = status || prev.status;
      let nextReviewAt = prev.nextReviewAt || 0;
      if (grade === 'again') {
        nextStatus = 'learning';
        nextReviewAt = now + 10 * 60 * 1000;
      } else if (grade === 'hard') {
        nextStatus = 'learning';
        nextReviewAt = now + 1 * 86400_000;
      } else if (grade === 'good') {
        const days = reviewCount <= 1 ? 4 : reviewCount === 2 ? 7 : 14;
        nextStatus = reviewCount >= 3 ? 'mastered' : 'learning';
        nextReviewAt = now + days * 86400_000;
      } else if (grade === 'easy') {
        nextStatus = 'mastered';
        nextReviewAt = now + Math.max(15, Number(prev.stability || 15) * 1.4) * 86400_000;
      }
      nextMem = { word: cleanWord, status: nextStatus, reviewCount, nextReviewAt, updatedAt: now };
    } else if (status === 'mastered') {
      nextMem = {
        ...prev,
        word: cleanWord,
        status: 'mastered',
        reviewCount: Math.max(1, Number(prev.reviewCount || 0)),
        stability: Math.max(30, Number(prev.stability || 30)),
        nextReviewAt: Math.max(Number(prev.nextReviewAt || 0), now + 30 * 86400_000),
        updatedAt: now,
      };
    } else if (status === 'new') {
      nextMem = {
        word: cleanWord,
        status: 'new',
        reviewCount: 0,
        nextReviewAt: 0,
        stability: 0,
        difficulty: 5,
        reps: 0,
        lapses: 0,
        fsrsState: 0,
        updatedAt: now,
      };
    } else {
      nextMem = {
        ...prev,
        word: cleanWord,
        status: status || prev.status || 'learning',
        updatedAt: now,
      };
    }

    wordMemoryMap.set(cleanWord, nextMem);
    bookProgress[key] = nextMem;
    saveBookProgress();
    if (globalThis.LuminaCore?.db?.upsertWordMemory) {
      void globalThis.LuminaCore.db.upsertWordMemory(nextMem).catch(() => {});
    }
  }

  function getAllBooks() {
    const personal = {
      id: 'my-favorites',
      name: '我的生词本',
      category: 'personal',
      description: '网页划词与双语阅读中收藏的个人生词本（支持自动补全、标签与 Anki 导出）',
      isPersonal: true,
      words: [],
    };
    return [personal, ...presetBooks, ...customBooks];
  }

  function findBook(bookId) {
    return getAllBooks().find((b) => b.id === bookId) || getAllBooks()[0];
  }

  function getBookMasteredCount(book) {
    let mastered = 0;
    let learning = 0;
    for (const item of book.words) {
      const w = Array.isArray(item) ? item[0] : item;
      const p = getProgress(book.id, w);
      if (p?.status === 'mastered') mastered += 1;
      else if (p?.status === 'learning') learning += 1;
    }
    return { mastered, learning };
  }

  function applyFoldUI() {
    const f = prefs.folded || DEFAULT_PREFS.folded;
    shelfBody.hidden = Boolean(f.shelf);
    shelfToggleBtn.textContent = f.shelf ? '展开词书架' : '折叠';
    shelfToggleBtn.setAttribute('aria-expanded', String(!f.shelf));

    dictBody.hidden = Boolean(f.dict);
    dictToggleBtn.textContent = f.dict ? '展开查词' : '折叠';
    dictToggleBtn.setAttribute('aria-expanded', String(!f.dict));

    examBookBody.hidden = Boolean(f.list);
    examBookToggleBtn.textContent = f.list ? '展开词表' : '折叠';
    examBookToggleBtn.setAttribute('aria-expanded', String(!f.list));
  }

  function renderCategoryTabs() {
    categoryTabsEl.textContent = '';
    for (const cat of CATEGORY_META) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `seg-btn${prefs.activeCategory === cat.id ? ' active' : ''}`;
      btn.textContent = cat.label;
      btn.addEventListener('click', () => {
        prefs.activeCategory = cat.id;
        savePrefs();
        renderCategoryTabs();
        renderBookShelf();
      });
      categoryTabsEl.appendChild(btn);
    }
  }

  function createBookmarkIconSvg(filled) {
    const svgNs = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svgNs, 'path');
    path.setAttribute(
      'd',
      'M6.25 3.75h11.5A1.75 1.75 0 0 1 19.5 5.5v14.85a.65.65 0 0 1-1.04.52L12 16.05l-6.46 4.82a.65.65 0 0 1-1.04-.52V5.5a1.75 1.75 0 0 1 1.75-1.75Z',
    );
    path.setAttribute('fill', filled ? 'currentColor' : 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', filled ? '1.5' : '1.75');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    return svg;
  }

  function applyAllPresetOverrides() {
    const applyFn = globalThis.LuminaCore?.defaultFavorite?.applyPresetBookOverride;
    for (const book of presetBooks) {
      const base = Array.isArray(book.baseWords) ? book.baseWords : book.words || [];
      const ov = presetBookOverrides?.[book.id] || null;
      if (applyFn) {
        book.words = applyFn(base, ov);
      } else if (ov && typeof ov === 'object') {
        const removedSet = new Set(
          (Array.isArray(ov.removed) ? ov.removed : []).map((w) => String(w || '').trim().toLowerCase()),
        );
        const seen = new Set();
        const merged = [];
        for (const item of Array.isArray(ov.added) ? ov.added : []) {
          const w = Array.isArray(item) ? item[0] : item;
          const ch = Array.isArray(item) ? item[1] || '划词收藏' : '划词收藏';
          const k = String(w || '').trim().toLowerCase();
          if (!k || removedSet.has(k) || seen.has(k)) continue;
          seen.add(k);
          merged.push([w, ch]);
        }
        for (const item of base) {
          const w = Array.isArray(item) ? item[0] : item;
          const k = String(w || '').trim().toLowerCase();
          if (!k || removedSet.has(k) || seen.has(k)) continue;
          seen.add(k);
          merged.push(item);
        }
        book.words = merged;
      } else {
        book.words = base.slice();
      }
    }
    wordToBooks = new Map();
    for (const b of presetBooks) {
      for (const item of b.words || []) {
        const w = Array.isArray(item) ? item[0] : item;
        const k = String(w || '').trim().toLowerCase();
        if (!k) continue;
        let arr = wordToBooks.get(k);
        if (!arr) {
          arr = [];
          wordToBooks.set(k, arr);
        }
        arr.push({ id: b.id, name: b.name });
      }
    }
  }

  function getEffectiveDefaultFavBookId() {
    const resolver = globalThis.LuminaCore?.defaultFavorite?.resolveEffectiveDefaultBookId;
    if (resolver) {
      return resolver(prefs.defaultFavoriteBookId, customBooks, presetBooks);
    }
    const wanted = String(prefs.defaultFavoriteBookId || 'my-favorites').trim();
    if (!wanted || wanted === 'my-favorites') return 'my-favorites';
    if (customBooks.some((b) => b && b.id === wanted)) return wanted;
    if (presetBooks.some((b) => b && b.id === wanted)) return wanted;
    return 'my-favorites';
  }

  function showWhisper(text) {
    const whisper = document.getElementById('statusWhisper');
    if (!whisper) return;
    whisper.textContent = text;
    whisper.hidden = false;
  }

  function syncActiveBookDefaultButtons() {
    const activeFavId = getEffectiveDefaultFavBookId();
    const favBook = findBook(activeFavId);
    if (shelfDefaultSummaryEl) {
      shelfDefaultSummaryEl.textContent = '';
      shelfDefaultSummaryEl.append('· 默认收藏：');
      const strong = document.createElement('strong');
      strong.textContent = favBook?.name || '我的生词本';
      shelfDefaultSummaryEl.appendChild(strong);
    }

    if (personalDefaultBtn) {
      const isDef = activeFavId === 'my-favorites';
      personalDefaultBtn.className = `book-default-btn${isDef ? ' is-default' : ''}`;
      personalDefaultBtn.setAttribute('aria-pressed', String(isDef));
      personalDefaultBtn.title = isDef
        ? '当前默认收藏词本（划词与快捷键 S 自动收入）'
        : '将「我的生词本」设为默认收藏词本';
      personalDefaultBtn.replaceChildren(
        createBookmarkIconSvg(isDef),
        document.createTextNode(isDef ? '当前默认收藏' : '设为默认收藏'),
      );
    }

    if (examDefaultBtn) {
      const curBook = findBook(prefs.activeBookId);
      const isDef = Boolean(curBook && curBook.id === activeFavId);
      examDefaultBtn.className = `book-default-btn${isDef ? ' is-default' : ''}`;
      examDefaultBtn.setAttribute('aria-pressed', String(isDef));
      examDefaultBtn.title = isDef
        ? '当前默认收藏词本（划词与快捷键 S 自动收入）'
        : `将「${curBook?.name || '此词本'}」设为默认收藏词本`;
      examDefaultBtn.replaceChildren(
        createBookmarkIconSvg(isDef),
        document.createTextNode(isDef ? '当前默认收藏' : '设为默认收藏'),
      );
    }
  }

  function renderDefaultFavSelect() {
    if (!defaultFavBookSelect) return;
    const activeFavId = getEffectiveDefaultFavBookId();
    defaultFavBookSelect.textContent = '';

    const personalGroup = document.createElement('optgroup');
    personalGroup.label = '个人与自定义词本';
    const personalTotal = document.getElementById('statTotal')?.textContent || '0';
    const personalOpt = document.createElement('option');
    personalOpt.value = 'my-favorites';
    personalOpt.textContent = `我的生词本（${personalTotal}）`;
    personalGroup.appendChild(personalOpt);

    for (const book of customBooks) {
      if (!book || !book.id) continue;
      const opt = document.createElement('option');
      opt.value = book.id;
      const count = Array.isArray(book.words) ? book.words.length : 0;
      opt.textContent = `${book.name}（${count}）`;
      personalGroup.appendChild(opt);
    }
    defaultFavBookSelect.appendChild(personalGroup);

    if (presetBooks.length > 0) {
      const presetGroup = document.createElement('optgroup');
      presetGroup.label = '内置考试词书';
      for (const book of presetBooks) {
        if (!book || !book.id) continue;
        const opt = document.createElement('option');
        opt.value = book.id;
        const count = Array.isArray(book.words) ? book.words.length : 0;
        opt.textContent = `${book.name}（${count.toLocaleString()}）`;
        presetGroup.appendChild(opt);
      }
      defaultFavBookSelect.appendChild(presetGroup);
    }

    defaultFavBookSelect.value = activeFavId;
  }

  function setDefaultFavoriteBook(bookId) {
    const validId =
      bookId === 'my-favorites' ||
      customBooks.some((b) => b && b.id === bookId) ||
      presetBooks.some((b) => b && b.id === bookId)
        ? bookId
        : 'my-favorites';
    prefs.defaultFavoriteBookId = validId;
    savePrefs();
    renderDefaultFavSelect();
    renderBookShelf();
    syncActiveBookDefaultButtons();
    const targetBook = findBook(validId);
    showWhisper(`· 默认收藏词本已设为「${targetBook?.name || '我的生词本'}」，划词收藏与快捷键 S 将自动收入该词本`);
  }

  if (defaultFavBookSelect) {
    defaultFavBookSelect.addEventListener('change', () => {
      setDefaultFavoriteBook(defaultFavBookSelect.value);
    });
  }
  personalDefaultBtn?.addEventListener('click', () => {
    if (getEffectiveDefaultFavBookId() !== 'my-favorites') {
      setDefaultFavoriteBook('my-favorites');
    }
  });
  examDefaultBtn?.addEventListener('click', () => {
    const curBook = findBook(prefs.activeBookId);
    if (curBook && curBook.id !== getEffectiveDefaultFavBookId()) {
      setDefaultFavoriteBook(curBook.id);
    }
  });

  function renderBookShelf() {
    renderDefaultFavSelect();
    syncActiveBookDefaultButtons();
    bookGridEl.textContent = '';
    const all = getAllBooks();
    const activeFavId = getEffectiveDefaultFavBookId();
    const visible =
      prefs.activeCategory === 'all' ? all : all.filter((b) => b.category === prefs.activeCategory);

    for (const book of visible) {
      const isDefaultFav = book.id === activeFavId;
      const card = document.createElement('div');
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      card.className = `book-card${prefs.activeBookId === book.id ? ' active' : ''}${isDefaultFav ? ' is-default-fav' : ''}`;

      const top = document.createElement('div');
      top.className = 'book-card-top';

      const nameWrap = document.createElement('div');
      nameWrap.className = 'book-card-name-wrap';
      const title = document.createElement('span');
      title.className = 'book-card-name';
      title.textContent = book.name;
      nameWrap.appendChild(title);

      const rightWrap = document.createElement('div');
      rightWrap.className = 'book-card-right';

      // Visible, unmistakable default-favorite control on EVERY wordbook (personal + custom + all 11 preset books)
      const defaultBtn = document.createElement('button');
      defaultBtn.type = 'button';
      defaultBtn.className = `book-default-btn${isDefaultFav ? ' is-default' : ''}`;
      defaultBtn.append(
        createBookmarkIconSvg(isDefaultFav),
        document.createTextNode(isDefaultFav ? '默认收藏' : '设为默认'),
      );
      defaultBtn.title = isDefaultFav
        ? '当前默认收藏词本（划词收藏与快捷键 S 自动收入此词本）'
        : `将「${book.name}」设为默认收藏词本`;
      defaultBtn.setAttribute(
        'aria-label',
        isDefaultFav ? `${book.name} 当前是默认收藏词本` : `将 ${book.name} 设为默认收藏词本`,
      );
      defaultBtn.setAttribute('aria-pressed', String(isDefaultFav));
      defaultBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!isDefaultFav) {
          setDefaultFavoriteBook(book.id);
        }
      });
      rightWrap.appendChild(defaultBtn);
      top.append(nameWrap, rightWrap);

      const desc = document.createElement('p');
      desc.className = 'book-card-desc';
      desc.textContent = book.description || '离线词书';

      card.append(top, desc);

      const foot = document.createElement('div');
      foot.className = 'book-card-foot';
      const badge = document.createElement('span');
      badge.className = 'book-card-count';
      if (book.isPersonal) {
        const personalTotal = document.getElementById('statTotal')?.textContent || '0';
        badge.textContent = `${personalTotal} 词`;
      } else {
        badge.textContent = `${book.words.length.toLocaleString()} 词`;
      }
      foot.appendChild(badge);

      if (!book.isPersonal && book.words.length > 0) {
        const { mastered } = getBookMasteredCount(book);
        const pct = Math.min(100, Math.round((mastered / book.words.length) * 100));
        const progLabel = document.createElement('span');
        progLabel.className = 'book-prog-label';
        progLabel.textContent = `已掌握 ${mastered} (${pct}%)`;
        foot.appendChild(progLabel);
        card.appendChild(foot);

        const progWrap = document.createElement('div');
        progWrap.className = 'book-prog-row';
        const barTrack = document.createElement('div');
        barTrack.className = 'book-prog-track';
        const barFill = document.createElement('div');
        barFill.className = 'book-prog-fill';
        barFill.style.width = `${pct}%`;
        barTrack.appendChild(barFill);
        progWrap.append(barTrack);
        card.appendChild(progWrap);
      } else {
        card.appendChild(foot);
      }

      const activateCard = () => {
        prefs.activeBookId = book.id;
        bookFilter = 'all';
        bookChapter = 'all';
        bookSearch = '';
        bookPage = 1;
        if (examSearchInput) examSearchInput.value = '';
        savePrefs();
        renderBookShelf();
        renderActiveBookView();
      };
      card.addEventListener('click', activateCard);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activateCard();
        }
      });

      bookGridEl.appendChild(card);
    }
  }

  function addWordToFavorites(word) {
    const rec = decodeRow(word);
    const firstZh = rec.translation.split('\n')[0] || rec.definition.split('\n')[0] || '';
    const firstEx = rec.examples?.[0];
    const targetBookId = getEffectiveDefaultFavBookId();
    const targetBook = findBook(targetBookId);
    const targetName = targetBook?.name || '我的生词本';
    void sendBg({
      type: 'LUMINA_VOCAB_TOGGLE',
      payload: {
        word: rec.word,
        bookId: targetBookId,
        translation: firstZh,
        phoneticUs: rec.phonetic,
        phoneticUk: rec.phonetic,
        contextSentence: firstEx?.en || '',
        contextSentenceZh: firstEx?.zh || '',
        etymologySummary: rec.etymologySummary || '',
        etymologyMnemonic: rec.etymologyMnemonic || '',
        sourceTitle: '离线 ECDICT 词库',
      },
    }).then((res) => {
      const bookName = res?.data?.bookName || targetName;
      if (res?.ok) {
        showWhisper(
          res.data?.saved
            ? `· 已加入「${bookName}」：${rec.word}`
            : `· 已从「${bookName}」移出：${rec.word}`,
        );
      } else {
        showWhisper('· 操作完成');
      }
      renderBookShelf();
    });
  }

  function renderDictDetail(word, matchedViaLemma, inflectedFrom) {
    dictDetailEl.textContent = '';
    if (!word) {
      dictDetailEl.hidden = true;
      return;
    }
    const rec = decodeRow(word);
    dictDetailEl.hidden = false;

    const head = document.createElement('div');
    head.className = 'dict-detail-head';

    const left = document.createElement('div');
    const wEl = document.createElement('strong');
    wEl.className = 'dict-detail-word';
    wEl.textContent = rec.word;
    left.appendChild(wEl);

    if (rec.phonetic) {
      const ph = document.createElement('span');
      ph.className = 'dict-detail-ipa';
      ph.textContent = rec.phonetic;
      left.appendChild(ph);
    }
    if (matchedViaLemma && inflectedFrom) {
      const lm = document.createElement('span');
      lm.className = 'dict-lemma-chip';
      lm.textContent = `由 ${inflectedFrom} 还原`;
      left.appendChild(lm);
    }

    const actions = document.createElement('div');
    actions.className = 'dict-detail-actions';

    const speakBtn = document.createElement('button');
    speakBtn.type = 'button';
    speakBtn.className = 'lg-btn-glass compact-btn';
    speakBtn.textContent = '发音';
    speakBtn.addEventListener('click', () => speakWord(rec.word));

    const favTarget = findBook(getEffectiveDefaultFavBookId());
    const favBtn = document.createElement('button');
    favBtn.type = 'button';
    favBtn.className = 'lg-btn-primary compact-btn';
    favBtn.textContent = `+ 收入「${favTarget?.name || '我的生词本'}」`;
    favBtn.title = `一键加入默认收藏词本「${favTarget?.name || '我的生词本'}」`;
    favBtn.addEventListener('click', () => addWordToFavorites(rec.word));

    actions.append(speakBtn, favBtn);

    const activeBookObj = findBook(prefs.activeBookId);
    if (activeBookObj && activeBookObj.id !== favTarget?.id && !activeBookObj.isPersonal) {
      const addCurrentBtn = document.createElement('button');
      addCurrentBtn.type = 'button';
      addCurrentBtn.className = 'lg-btn-glass compact-btn';
      addCurrentBtn.textContent = `+ 加入「${activeBookObj.name}」`;
      addCurrentBtn.addEventListener('click', () => {
        void sendBg({
          type: 'LUMINA_VOCAB_TOGGLE',
          payload: {
            word: rec.word,
            bookId: activeBookObj.id,
            translation: rec.translation.split('\n')[0] || '',
            phoneticUs: rec.phonetic,
            phoneticUk: rec.phonetic,
            sourceTitle: '离线词典收藏',
          },
        }).then((res) => {
          if (res?.ok) {
            showWhisper(
              res.data?.saved
                ? `· 已加入「${activeBookObj.name}」：${rec.word}`
                : `· 已从「${activeBookObj.name}」移出：${rec.word}`,
            );
          }
        });
      });
      actions.appendChild(addCurrentBtn);
    }

    head.append(left, actions);
    dictDetailEl.appendChild(head);

    const metaRow = document.createElement('div');
    metaRow.className = 'dict-meta-row';
    const metaParts = [];
    const tags = parseTags(rec.tag);
    if (tags.length > 0) metaParts.push({ cls: 'dict-tag', txt: tags.join(' / ') });
    if (rec.oxford) metaParts.push({ cls: 'dict-tag oxford', txt: 'Oxford 3000' });
    if (rec.collins > 0) metaParts.push({ cls: 'dict-tag collins', txt: `Collins ${'★'.repeat(Math.min(5, rec.collins))}` });
    if (rec.bnc > 0) metaParts.push({ cls: 'dict-tag subtle', txt: `BNC #${rec.bnc}` });
    if (rec.frq > 0) metaParts.push({ cls: 'dict-tag subtle', txt: `COCA #${rec.frq}` });
    metaParts.forEach((p, idx) => {
      if (idx > 0) {
        const dot = document.createElement('span');
        dot.textContent = '·';
        metaRow.appendChild(dot);
      }
      const sp = document.createElement('span');
      sp.className = p.cls;
      sp.textContent = p.txt;
      metaRow.appendChild(sp);
    });
    if (metaRow.childNodes.length > 0) dictDetailEl.appendChild(metaRow);

    if (rec.translation) {
      const zh = document.createElement('div');
      zh.className = 'dict-trans';
      zh.textContent = rec.translation;
      dictDetailEl.appendChild(zh);
    }

    if (rec.definition) {
      const en = document.createElement('div');
      en.className = 'dict-def';
      en.textContent = rec.definition;
      dictDetailEl.appendChild(en);
    }

    const forms = parseExchange(rec.exchange);
    if (forms.length > 0) {
      const exch = document.createElement('div');
      exch.className = 'dict-exchange';
      exch.textContent = `词形变化：${forms.join(' · ')}`;
      dictDetailEl.appendChild(exch);
    }

    if (rec.etymologySummary || rec.etymologyMnemonic) {
      const etym = document.createElement('div');
      etym.className = 'dict-etym';
      etym.textContent = [rec.etymologySummary, rec.etymologyMnemonic].filter(Boolean).join(' · ');
      dictDetailEl.appendChild(etym);
    }

    if (rec.examples && rec.examples.length > 0) {
      const exWrap = document.createElement('div');
      exWrap.className = 'dict-examples';
      for (const ex of rec.examples.slice(0, 2)) {
        appendExampleSentenceItem(exWrap, ex, 'dict-example-item', 'dict-example-zh');
      }
      if (exWrap.childNodes.length > 0) dictDetailEl.appendChild(exWrap);
    }

    const belongs = wordToBooks.get(rec.word) || [];
    if (belongs.length > 0) {
      const bRow = document.createElement('div');
      bRow.className = 'dict-books-row';
      bRow.textContent = `收录词书：${belongs.map((b) => b.name).join(' · ')}`;
      dictDetailEl.appendChild(bRow);
    }
  }

  function runOfflineDictSearch(rawQuery) {
    dictResultsEl.textContent = '';
    const q = String(rawQuery || '').trim().toLowerCase();
    if (!q || !loaded) {
      dictDetailEl.hidden = true;
      return;
    }

    const results = [];
    const seen = new Set();
    const isAscii = /^[a-z0-9\s'-]+$/i.test(q);

    if (isAscii) {
      if (offlineDict[q]) {
        results.push({ word: q, matchedViaLemma: false });
        seen.add(q);
      }
      const lemma = offlineLemmas[q];
      if (lemma && offlineDict[lemma] && !seen.has(lemma)) {
        results.unshift({ word: lemma, matchedViaLemma: true, inflectedFrom: q });
        seen.add(lemma);
      }
      let lo = 0;
      let hi = dictKeys.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (dictKeys[mid] < q) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo; i < dictKeys.length && results.length < 12; i++) {
        const k = dictKeys[i];
        if (!k.startsWith(q)) break;
        if (!seen.has(k)) {
          seen.add(k);
          results.push({ word: k, matchedViaLemma: false });
        }
      }
    } else {
      for (let i = 0; i < dictKeys.length && results.length < 12; i++) {
        const k = dictKeys[i];
        const row = offlineDict[k];
        if (row && String(row[1] || '').includes(q)) {
          results.push({ word: k, matchedViaLemma: false });
        }
      }
    }

    if (results.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'dict-empty';
      empty.textContent = `离线核心词库中未找到「${rawQuery.trim()}」`;
      dictResultsEl.appendChild(empty);
      dictDetailEl.hidden = true;
      return;
    }

    for (const item of results) {
      const rec = decodeRow(item.word);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dict-result-pill';
      const wSpan = document.createElement('strong');
      wSpan.textContent = rec.word;
      const mSpan = document.createElement('span');
      mSpan.className = 'dict-result-zh';
      mSpan.textContent = (rec.translation.split('\n')[0] || '').slice(0, 26);
      btn.append(wSpan, mSpan);
      btn.addEventListener('click', () => {
        renderDictDetail(item.word, item.matchedViaLemma, item.inflectedFrom);
      });
      dictResultsEl.appendChild(btn);
    }

    const first = results[0];
    renderDictDetail(first.word, first.matchedViaLemma, first.inflectedFrom);
  }

  function getFilteredExamWords(book) {
    const now = Date.now();
    const q = bookSearch.trim().toLowerCase();
    const out = [];
    for (const item of book.words) {
      const word = Array.isArray(item) ? item[0] : item;
      const chapter = Array.isArray(item) ? item[1] || '' : '';
      if (bookChapter !== 'all' && chapter !== bookChapter) continue;
      const prog = getProgress(book.id, word);
      if (bookFilter === 'new' && prog.status !== 'new') continue;
      if (bookFilter === 'mastered' && prog.status !== 'mastered') continue;
      if (bookFilter === 'due' && !(prog.status !== 'mastered' && (prog.nextReviewAt || 0) <= now)) continue;
      if (q) {
        const rec = decodeRow(word);
        if (
          !word.toLowerCase().includes(q) &&
          !rec.translation.toLowerCase().includes(q) &&
          !chapter.toLowerCase().includes(q)
        ) {
          continue;
        }
      }
      out.push({ word, chapter, prog });
    }
    return out;
  }

  function renderActiveBookView() {
    syncActiveBookDefaultButtons();
    const book = findBook(prefs.activeBookId);
    if (!book || book.isPersonal) {
      if (personalSheet) personalSheet.hidden = false;
      examBookSheet.hidden = true;
      return;
    }

    if (personalSheet) personalSheet.hidden = true;
    examBookSheet.hidden = false;

    examBookTitleEl.textContent = book.name;
    examBookDescEl.textContent = book.description || '离线词书';

    const { mastered, learning } = getBookMasteredCount(book);
    examBookStatsEl.textContent = `共 ${book.words.length.toLocaleString()} 词 · 已掌握 ${mastered} · 学习中 ${learning}`;
    examDeleteBookBtn.hidden = !book.isCustom;

    // Build chapter options
    const chapters = [];
    const chapSet = new Set();
    for (const item of book.words) {
      const ch = Array.isArray(item) ? item[1] : '';
      if (ch && !chapSet.has(ch)) {
        chapSet.add(ch);
        chapters.push(ch);
      }
    }
    examChapterSelect.textContent = '';
    const allChOpt = document.createElement('option');
    allChOpt.value = 'all';
    allChOpt.textContent = chapters.length > 0 ? `全部章节 (${chapters.length})` : '全部词汇';
    examChapterSelect.appendChild(allChOpt);
    for (const ch of chapters) {
      const opt = document.createElement('option');
      opt.value = ch;
      opt.textContent = ch;
      examChapterSelect.appendChild(opt);
    }
    if (!chapSet.has(bookChapter)) bookChapter = 'all';
    examChapterSelect.value = bookChapter;
    examChapterSelect.hidden = chapters.length === 0;

    for (const btn of examFilterTabs.querySelectorAll('.seg-btn')) {
      const active = btn.dataset.bfilter === bookFilter;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    }

    if (lastExamSelectBookId !== book.id) {
      selectedExamWords.clear();
      lastExamSelectBookId = book.id;
      lastExamSelectIdx = -1;
    }

    const filtered = getFilteredExamWords(book);
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (bookPage > totalPages) bookPage = totalPages;
    const start = (bookPage - 1) * PAGE_SIZE;
    const pageItems = filtered.slice(start, start + PAGE_SIZE);

    examWordListEl.textContent = '';
    if (pageItems.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'dict-empty';
      empty.textContent = '当前筛选条件下暂无词汇';
      examWordListEl.appendChild(empty);
    } else {
      pageItems.forEach((item, pageIdx) => {
        const rec = decodeRow(item.word);
        const wKey = rec.word.toLowerCase();
        const isSelected = selectedExamWords.has(wKey);
        const card = document.createElement('article');
        card.className = `exam-word-row${item.prog.status === 'mastered' ? ' mastered' : ''}${isSelected ? ' is-selected' : ''}`;

        const header = document.createElement('div');
        header.className = 'exam-word-header';

        const topLine = document.createElement('div');
        topLine.className = 'exam-word-top';

        const selBtn = document.createElement('button');
        selBtn.type = 'button';
        selBtn.className = `exam-select-box${isSelected ? ' checked' : ''}`;
        selBtn.setAttribute('aria-pressed', String(isSelected));
        selBtn.setAttribute('aria-label', `勾选 ${rec.word} 用于定向磨耳朵`);
        selBtn.title = '勾选用于定向磨耳朵（按住 Shift 可批量连选）';
        selBtn.textContent = isSelected ? '✓' : '';
        selBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (ev.shiftKey && lastExamSelectIdx >= 0 && lastExamSelectIdx !== pageIdx) {
            const from = Math.min(lastExamSelectIdx, pageIdx);
            const to = Math.max(lastExamSelectIdx, pageIdx);
            for (let k = from; k <= to; k++) {
              const targetWord = pageItems[k]?.word;
              if (targetWord) selectedExamWords.add(targetWord.toLowerCase());
            }
          } else if (selectedExamWords.has(wKey)) {
            selectedExamWords.delete(wKey);
          } else {
            selectedExamWords.add(wKey);
          }
          lastExamSelectIdx = pageIdx;
          renderActiveBookView();
        });
        topLine.appendChild(selBtn);

        const wordStrong = document.createElement('strong');
        wordStrong.className = 'exam-word-text';
        wordStrong.textContent = rec.word;
        topLine.appendChild(wordStrong);

        const audioBtn = document.createElement('button');
        audioBtn.type = 'button';
        audioBtn.className = 'ipa-btn';
        audioBtn.textContent = rec.phonetic ? `美 ${rec.phonetic}` : '朗读';
        audioBtn.title = '点击朗读美式发音';
        audioBtn.addEventListener('click', () => speakWord(rec.word));
        topLine.appendChild(audioBtn);

        const right = document.createElement('div');
        right.className = 'exam-word-actions';

        const hasExtra = Boolean(rec.etymologySummary || rec.etymologyMnemonic || (rec.examples && rec.examples.length > 0));
        const extraBox = document.createElement('div');
        extraBox.className = 'exam-word-extra';
        extraBox.hidden = true;

        if (hasExtra) {
          const toggleExtraBtn = document.createElement('button');
          toggleExtraBtn.type = 'button';
          toggleExtraBtn.className = 'quiet-action';
          toggleExtraBtn.textContent = '展开词根例句';
          toggleExtraBtn.addEventListener('click', () => {
            extraBox.hidden = !extraBox.hidden;
            toggleExtraBtn.textContent = extraBox.hidden ? '展开词根例句' : '收起详情';
          });
          right.appendChild(toggleExtraBtn);
        }

        const masterBtn = document.createElement('button');
        masterBtn.type = 'button';
        masterBtn.className = `quiet-action${item.prog.status === 'mastered' ? ' is-mastered' : ''}`;
        masterBtn.textContent = item.prog.status === 'mastered' ? '已掌握' : '标为掌握';
        masterBtn.addEventListener('click', () => {
          setWordStatus(book.id, rec.word, item.prog.status === 'mastered' ? 'new' : 'mastered');
          renderBookShelf();
          renderActiveBookView();
        });

        const favTargetName = findBook(getEffectiveDefaultFavBookId())?.name || '我的生词本';
        const favBtn = document.createElement('button');
        favBtn.type = 'button';
        favBtn.className = 'quiet-action';
        favBtn.textContent = getEffectiveDefaultFavBookId() === book.id ? '移出本词书' : '+ 默认收藏';
        favBtn.title =
          getEffectiveDefaultFavBookId() === book.id
            ? `从「${book.name}」移出 ${rec.word}`
            : `一键收入默认收藏词本「${favTargetName}」`;
        favBtn.addEventListener('click', () => addWordToFavorites(rec.word));

        right.append(masterBtn, favBtn);
        header.append(topLine, right);
        card.appendChild(header);

        // Quiet single-line metadata (no pills)
        const metaPieces = [];
        if (item.prog.status === 'mastered') metaPieces.push('已掌握');
        else if (item.prog.status === 'learning') metaPieces.push('复习中');
        else metaPieces.push('新词');
        if (item.chapter) metaPieces.push(item.chapter);
        if (rec.collins > 0) metaPieces.push(`柯林斯 ${'★'.repeat(Math.min(5, rec.collins))}`);
        if (rec.bnc > 0) metaPieces.push(`BNC #${rec.bnc}`);
        if (metaPieces.length > 0) {
          const metaEl = document.createElement('div');
          metaEl.className = 'exam-word-meta';
          metaEl.textContent = metaPieces.join(' · ');
          card.appendChild(metaEl);
        }

        const meaning = document.createElement('div');
        meaning.className = 'exam-word-meaning';
        meaning.textContent =
          rec.translation.replace(/\n+/g, '；') || rec.definition.replace(/\n+/g, '; ') || '（点击查词查看完整释义）';
        card.appendChild(meaning);

        if (hasExtra) {
          if (rec.etymologySummary || rec.etymologyMnemonic) {
            const etymEl = document.createElement('div');
            etymEl.className = 'exam-word-etym';
            etymEl.textContent = [
              rec.etymologySummary ? `构词：${rec.etymologySummary}` : '',
              rec.etymologyMnemonic ? `助记：${rec.etymologyMnemonic}` : '',
            ]
              .filter(Boolean)
              .join(' ｜ ');
            extraBox.appendChild(etymEl);
          }
          if (rec.examples && rec.examples.length > 0) {
            const validExamples = rec.examples.filter((ex) => ex && (ex.en || ex.zh)).slice(0, 2);
            if (validExamples.length > 0) {
              const exEl = document.createElement('div');
              exEl.className = 'exam-word-ex';
              for (const ex of validExamples) {
                appendExampleSentenceItem(exEl, ex, 'exam-ex-item', 'exam-word-ex-zh');
              }
              extraBox.appendChild(exEl);
            }
          }
          card.appendChild(extraBox);
        }

        examWordListEl.appendChild(card);
      });
    }

    // Pagination bar + Select All Page toggle
    examPaginationEl.textContent = '';
    const leftPag = document.createElement('div');
    leftPag.style.display = 'flex';
    leftPag.style.alignItems = 'center';
    leftPag.style.gap = '12px';

    const info = document.createElement('span');
    info.className = 'pag-info';
    info.textContent = `第 ${bookPage} / ${totalPages} 页 · 共 ${filtered.length.toLocaleString()} 词`;
    leftPag.appendChild(info);

    if (pageItems.length > 0) {
      const allPageSelected = pageItems.every((it) => selectedExamWords.has(it.word.toLowerCase()));
      const togglePageBtn = document.createElement('button');
      togglePageBtn.type = 'button';
      togglePageBtn.className = 'quiet-action';
      togglePageBtn.textContent = allPageSelected ? '取消全选本页' : '全选本页磨耳朵';
      togglePageBtn.addEventListener('click', () => {
        for (const it of pageItems) {
          const k = it.word.toLowerCase();
          if (allPageSelected) selectedExamWords.delete(k);
          else selectedExamWords.add(k);
        }
        renderActiveBookView();
      });
      leftPag.appendChild(togglePageBtn);
    }

    const nav = document.createElement('div');
    nav.className = 'pag-btns';
    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'lg-btn-glass compact-btn';
    prevBtn.textContent = '上一页';
    prevBtn.disabled = bookPage <= 1;
    prevBtn.addEventListener('click', () => {
      bookPage = Math.max(1, bookPage - 1);
      renderActiveBookView();
    });

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'lg-btn-glass compact-btn';
    nextBtn.textContent = '下一页';
    nextBtn.disabled = bookPage >= totalPages;
    nextBtn.addEventListener('click', () => {
      bookPage = Math.min(totalPages, bookPage + 1);
      renderActiveBookView();
    });

    nav.append(prevBtn, nextBtn);
    examPaginationEl.append(leftPag, nav);
    syncExamFloatDock();
  }

  // =========================================================================
  // Full-Screen 4-Mode Warm Ivory Study Workbench (Personal + All Offline Books)
  // =========================================================================
  const studyState = {
    open: false,
    phase: 'setup', // 'setup' | 'studying' | 'summary'
    bookId: 'my-favorites',
    chapter: 'all',
    scope: 'due', // 'due' | 'new' | 'learning' | 'random'
    batchCount: 20,
    mode: 'flashcard', // 'flashcard' | 'quiz' | 'spelling' | 'cloze'
    queue: [], // [{ word, id, chapter, rec, isRetry, attemptedWrong }]
    index: 0,
    completedUnique: 0,
    firstTryCorrect: 0,
    mistakes: [],
    // per-card state
    flipped: false,
    quizOptions: [],
    quizPickedIdx: -1,
    spellInput: '',
    spellHintLen: 0,
    spellChecked: false,
    spellOk: false,
    clozeShowZh: false,
  };

  function getBookChapters(bookId) {
    const book = findBook(bookId);
    if (!book || book.isPersonal) return [];
    const list = [];
    const seen = new Set();
    for (const item of book.words || []) {
      const ch = Array.isArray(item) ? item[1] : '';
      if (ch && !seen.has(ch)) {
        seen.add(ch);
        list.push(ch);
      }
    }
    return list;
  }

  function buildUnifiedPool(bookId, chapter, scope) {
    const now = Date.now();
    const book = findBook(bookId);
    if (!book) return [];

    let rawItems = [];
    if (book.isPersonal) {
      const personalEntries =
        (window.__luminaPersonalVocab && typeof window.__luminaPersonalVocab.getEntries === 'function'
          ? window.__luminaPersonalVocab.getEntries()
          : []) || [];
      rawItems = personalEntries.map((e) => {
        const base = decodeRow(e.word);
        return {
          id: e.id || e.word,
          word: e.word,
          chapter: '',
          status: e.status || 'new',
          nextReviewAt: e.nextReviewAt || 0,
          rec: {
            ...base,
            word: e.word,
            phonetic: e.phoneticUs || e.phoneticUk || base.phonetic,
            translation: e.translation || base.translation,
            etymologySummary: e.etymologySummary || base.etymologySummary,
            etymologyMnemonic: e.etymologyMnemonic || base.etymologyMnemonic,
            examples:
              e.contextSentence
                ? [{ en: e.contextSentence, zh: e.contextSentenceZh || '' }, ...(base.examples || [])]
                : base.examples || [],
          },
        };
      });
    } else {
      for (const item of book.words || []) {
        const w = Array.isArray(item) ? item[0] : item;
        const ch = Array.isArray(item) ? item[1] || '' : '';
        if (chapter !== 'all' && ch !== chapter) continue;
        const prog = getProgress(book.id, w);
        rawItems.push({
          id: w,
          word: w,
          chapter: ch,
          status: prog.status || 'new',
          nextReviewAt: prog.nextReviewAt || 0,
          rec: null,
        });
      }
    }

    let filtered = rawItems;
    if (scope === 'due') {
      filtered = rawItems.filter((x) => x.status !== 'mastered' && (x.nextReviewAt || 0) <= now);
      if (filtered.length === 0) {
        filtered = rawItems.filter((x) => x.status !== 'mastered');
      }
    } else if (scope === 'new') {
      filtered = rawItems.filter((x) => x.status === 'new');
    } else if (scope === 'learning') {
      filtered = rawItems.filter((x) => x.status === 'learning');
    } else if (scope === 'random') {
      filtered = rawItems.slice();
      for (let i = filtered.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = filtered[i];
        filtered[i] = filtered[j];
        filtered[j] = tmp;
      }
    }
    return filtered;
  }

  function briefMeaning(rec) {
    const raw = (rec.translation || rec.definition || '').trim();
    if (!raw) return '暂无中文释义';
    const first = raw.split(/\n+/)[0] || raw;
    return first.length > 54 ? `${first.slice(0, 54)}…` : first;
  }

  function buildQuizOptionsForItem(currentItem, allPool) {
    const correctMeaning = briefMeaning(currentItem.rec);
    const distractors = [];
    const usedWords = new Set([currentItem.word.toLowerCase()]);
    const usedTexts = new Set([correctMeaning]);

    const candidates = allPool.slice();
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = candidates[i];
      candidates[i] = candidates[j];
      candidates[j] = tmp;
    }

    for (const c of candidates) {
      if (distractors.length >= 3) break;
      const wLower = c.word.toLowerCase();
      if (usedWords.has(wLower)) continue;
      const rec = c.rec || decodeRow(c.word);
      const m = briefMeaning(rec);
      if (!m || m === '暂无中文释义' || usedTexts.has(m)) continue;
      usedWords.add(wLower);
      usedTexts.add(m);
      distractors.push({ word: c.word, meaning: m, correct: false });
    }

    // Fallback from offline core dict if book is small
    if (distractors.length < 3 && dictKeys.length > 10) {
      let guard = 0;
      while (distractors.length < 3 && guard < 60) {
        guard += 1;
        const rk = dictKeys[Math.floor(Math.random() * dictKeys.length)];
        if (usedWords.has(rk)) continue;
        const rec = decodeRow(rk);
        const m = briefMeaning(rec);
        if (!m || m === '暂无中文释义' || usedTexts.has(m)) continue;
        usedWords.add(rk);
        usedTexts.add(m);
        distractors.push({ word: rk, meaning: m, correct: false });
      }
    }

    const opts = [{ word: currentItem.word, meaning: correctMeaning, correct: true }, ...distractors];
    for (let i = opts.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = opts[i];
      opts[i] = opts[j];
      opts[j] = tmp;
    }
    return opts;
  }

  function getClozeSentence(rec) {
    const stored = rec.examples?.[0];
    if (stored && stored.en) {
      return { en: stored.en, zh: stored.zh || briefMeaning(rec) };
    }
    const w = rec.word;
    const pos = (rec.pos || '').toLowerCase();
    if (pos.includes('v')) {
      return {
        en: `The team decided to ${w} the plan before the quarterly review.`,
        zh: briefMeaning(rec),
      };
    }
    if (pos.includes('adj') || pos.includes('a.')) {
      return {
        en: `Her explanation was remarkably ${w} throughout the discussion.`,
        zh: briefMeaning(rec),
      };
    }
    return {
      en: `Understanding the concept of ${w} is essential for this topic.`,
      zh: briefMeaning(rec),
    };
  }

  function maskWordInCloze(sentence, word) {
    const esc = String(word || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${esc}\\b`, 'gi');
    const blank = '_'.repeat(Math.max(5, Math.min(14, String(word || '').length)));
    if (re.test(sentence)) return sentence.replace(re, blank);
    return `${sentence} (${blank})`;
  }

  // =========================================================================
  // Ear-Training Acoustic Studio State & Engine (Phase 1 + Phase 2 Offline WAV)
  // =========================================================================
  const EAR_CFG_STORAGE_KEY = 'lumina_ext_ear_cfg_v1';

  function getEarCore() {
    return globalThis.LuminaCore?.earTraining || null;
  }

  function getDefaultEarConfig() {
    const core = getEarCore();
    if (core?.DEFAULT_EAR_TRAINING_CONFIG) {
      return core.normalizeEarTrainingConfig(core.DEFAULT_EAR_TRAINING_CONFIG);
    }
    return {
      preset: 'deep',
      wordCount: 2,
      wordAccent: 'alternate',
      spellCount: 0,
      thinkGapMs: 0,
      glossCount: 1,
      exampleEnCount: 2,
      exampleZhCount: 1,
      stepGapMs: 420,
      wordGapMs: 950,
      speakingRate: 1.0,
      order: 'sequential',
      loopMode: 'loop',
      sleepMinutes: 0,
      blindMask: false,
    };
  }

  function loadExtEarConfig() {
    const core = getEarCore();
    try {
      const raw = localStorage.getItem(EAR_CFG_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return core?.normalizeEarTrainingConfig ? core.normalizeEarTrainingConfig(parsed) : { ...getDefaultEarConfig(), ...parsed };
      }
    } catch {
      // ignore
    }
    return getDefaultEarConfig();
  }

  function saveExtEarConfig(cfg) {
    const core = getEarCore();
    const norm = core?.normalizeEarTrainingConfig ? core.normalizeEarTrainingConfig(cfg) : cfg;
    earState.config = norm;
    try {
      localStorage.setItem(EAR_CFG_STORAGE_KEY, JSON.stringify(norm));
    } catch {
      // ignore
    }
    return norm;
  }

  const earState = {
    sourceMode: 'scope', // 'scope' | 'custom'
    customSelected: new Set(),
    pickerSearch: '',
    lastPickerIdx: -1,
    config: getDefaultEarConfig(),
    playing: false,
    playSeq: 0,
    roundNum: 1,
    masteredCount: 0,
    activeStep: null,
    thinkRemainingMs: 0,
    peekRevealed: false,
    sideTab: 'queue', // 'queue' | 'tune'
    sleepEndAt: 0,
    sleepTicker: null,
    waitTimer: null,
    waitResolver: null,
    activeAudio: null,
    activeObjUrl: null,
    activeAbort: null,
    prefetchedKeys: new Set(),
    exporting: false,
    exportAbort: null,
    exportProgress: null, // { done, total, label }
    notice: '',
    noticeTimer: null,
    // Surgical DOM references for flicker-free step/timer updates
    dom: null,
  };

  earState.config = loadExtEarConfig();

  function formatEarDuration(totalSec) {
    const sec = Math.max(0, Math.round(totalSec || 0));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if (m <= 0) return `${s} 秒`;
    return s > 0 ? `${m} 分 ${s} 秒` : `${m} 分钟`;
  }

  function formatEarCountdown(ms) {
    const sec = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function setEarNotice(msg) {
    earState.notice = msg || '';
    if (earState.noticeTimer) {
      clearTimeout(earState.noticeTimer);
      earState.noticeTimer = null;
    }
    if (earState.dom?.noticeEl) {
      earState.dom.noticeEl.textContent = earState.notice;
      earState.dom.noticeEl.hidden = !earState.notice;
    }
    if (earState.notice) {
      earState.noticeTimer = setTimeout(() => {
        earState.notice = '';
        earState.noticeTimer = null;
        if (earState.dom?.noticeEl) {
          earState.dom.noticeEl.textContent = '';
          earState.dom.noticeEl.hidden = true;
        }
      }, 3600);
    }
  }

  function stopEarPlayback(clearMedia = false) {
    earState.playSeq += 1;
    earState.playing = false;
    earState.thinkRemainingMs = 0;
    if (earState.waitTimer) {
      clearTimeout(earState.waitTimer);
      earState.waitTimer = null;
    }
    if (earState.waitResolver) {
      const r = earState.waitResolver;
      earState.waitResolver = null;
      r(false);
    }
    if (earState.activeAbort) {
      try {
        earState.activeAbort.abort();
      } catch {
        // ignore
      }
      earState.activeAbort = null;
    }
    if (earState.activeAudio) {
      try {
        earState.activeAudio.onended = null;
        earState.activeAudio.onerror = null;
        earState.activeAudio.pause();
      } catch {
        // ignore
      }
      earState.activeAudio = null;
    }
    if (earState.activeObjUrl) {
      try {
        URL.revokeObjectURL(earState.activeObjUrl);
      } catch {
        // ignore
      }
      earState.activeObjUrl = null;
    }
    stopLocalWordAudio();
    if (clearMedia && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'none';
        navigator.mediaSession.setActionHandler('play', null);
        navigator.mediaSession.setActionHandler('pause', null);
        navigator.mediaSession.setActionHandler('previoustrack', null);
        navigator.mediaSession.setActionHandler('nexttrack', null);
      } catch {
        // ignore
      }
    }
    if (earState.sleepTicker && clearMedia) {
      clearInterval(earState.sleepTicker);
      earState.sleepTicker = null;
    }
    syncEarStageLiveDom();
  }

  function toEarWordItem(item) {
    const rec = item.rec || decodeRow(item.word);
    const prog = getProgress(studyState.bookId, item.word);
    return {
      word: rec.word || item.word,
      phonetic: rec.phonetic || '',
      phoneticUs: rec.phonetic || '',
      translation: rec.translation || rec.definition || '',
      pos: rec.pos || '',
      chapter: item.chapter || '',
      examples: Array.isArray(rec.examples) ? rec.examples : [],
      status: item.status || prog.status || 'new',
      nextReviewAt: item.nextReviewAt || prog.nextReviewAt || 0,
      stability: prog.stability || 0,
      lapses: prog.lapses || 0,
    };
  }

  function getAllBookRawItems(bookId, chapter) {
    const book = findBook(bookId);
    if (!book) return [];
    if (book.isPersonal) {
      const personalEntries =
        (window.__luminaPersonalVocab && typeof window.__luminaPersonalVocab.getEntries === 'function'
          ? window.__luminaPersonalVocab.getEntries()
          : []) || [];
      return personalEntries.map((e) => {
        const base = decodeRow(e.word);
        return {
          id: e.id || e.word,
          word: e.word,
          chapter: '',
          status: e.status || 'new',
          nextReviewAt: e.nextReviewAt || 0,
          rec: {
            ...base,
            word: e.word,
            phonetic: e.phoneticUs || e.phoneticUk || base.phonetic,
            translation: e.translation || base.translation,
            etymologySummary: e.etymologySummary || base.etymologySummary,
            etymologyMnemonic: e.etymologyMnemonic || base.etymologyMnemonic,
            examples:
              e.contextSentence
                ? [{ en: e.contextSentence, zh: e.contextSentenceZh || '' }, ...(base.examples || [])]
                : base.examples || [],
          },
        };
      });
    }
    const list = [];
    for (const entry of book.words || []) {
      const w = Array.isArray(entry) ? entry[0] : entry;
      const ch = Array.isArray(entry) ? entry[1] || '' : '';
      if (chapter && chapter !== 'all' && ch !== chapter) continue;
      const prog = getProgress(book.id, w);
      list.push({
        id: w,
        word: w,
        chapter: ch,
        status: prog.status || 'new',
        nextReviewAt: prog.nextReviewAt || 0,
        rec: null,
      });
    }
    return list;
  }

  function resolveEarSetupItems() {
    const core = getEarCore();
    if (earState.sourceMode === 'custom') {
      const all = getAllBookRawItems(studyState.bookId, studyState.chapter);
      const picked = all
        .filter((it) => earState.customSelected.has(it.word.toLowerCase()))
        .map((it) => ({ ...it, rec: it.rec || decodeRow(it.word), isRetry: false, attemptedWrong: false }));
      return core?.orderEarTrainingQueue
        ? core.orderEarTrainingQueue(picked.map((p) => ({ ...p, ...toEarWordItem(p) })), earState.config.order).map((o) => picked.find((p) => p.word === o.word) || o)
        : picked;
    }
    const pool = buildUnifiedPool(studyState.bookId, studyState.chapter, studyState.scope);
    const limit = Math.max(5, Math.min(200, Number(studyState.batchCount) || 20));
    const slice = pool.slice(0, limit).map((x) => ({
      ...x,
      rec: x.rec || decodeRow(x.word),
      isRetry: false,
      attemptedWrong: false,
    }));
    if (core?.orderEarTrainingQueue) {
      const decorated = slice.map((s) => ({ __orig: s, ...toEarWordItem(s) }));
      return core.orderEarTrainingQueue(decorated, earState.config.order).map((d) => d.__orig);
    }
    return slice;
  }

  function getStepsForStudyItem(item, cfg) {
    const core = getEarCore();
    const earItem = toEarWordItem(item);
    if (core?.buildWordPlaybackSteps) {
      return core.buildWordPlaybackSteps(earItem, cfg);
    }
    return [{ kind: 'word', label: '单词朗读', text: earItem.word, lang: 'en-US', repeatIndex: 1, repeatTotal: 1, accentTag: '美音' }];
  }

  function earAbortableWait(ms, seq, onTick) {
    if (ms <= 0) return Promise.resolve(seq === earState.playSeq);
    return new Promise((resolve) => {
      const start = Date.now();
      const finish = (ok) => {
        if (earState.waitTimer) {
          clearTimeout(earState.waitTimer);
          earState.waitTimer = null;
        }
        if (earState.waitResolver === finish) earState.waitResolver = null;
        resolve(ok);
      };
      earState.waitResolver = finish;
      if (!onTick) {
        earState.waitTimer = setTimeout(() => finish(seq === earState.playSeq), ms);
        return;
      }
      const tick = () => {
        if (seq !== earState.playSeq) {
          finish(false);
          return;
        }
        const rem = Math.max(0, ms - (Date.now() - start));
        onTick(rem);
        if (rem <= 0) {
          finish(true);
        } else {
          earState.waitTimer = setTimeout(tick, Math.min(80, rem));
        }
      };
      tick();
    });
  }

  async function earPlaySpokenStep(step, rate, seq) {
    if (seq !== earState.playSeq) return false;
    if (!step.text || !step.lang) return true;

    const controller = new AbortController();
    earState.activeAbort = controller;
    const fetched = await fetchExtTtsBytes(step.text, step.lang, rate, controller.signal);
    if (seq !== earState.playSeq) return false;

    if (fetched?.bytes && fetched.bytes.byteLength > 0) {
      const blob = new Blob([fetched.bytes.buffer.slice(fetched.bytes.byteOffset, fetched.bytes.byteOffset + fetched.bytes.byteLength)], {
        type: fetched.mimeType || 'audio/mpeg',
      });
      const url = URL.createObjectURL(blob);
      earState.activeObjUrl = url;
      const audio = new Audio(url);
      earState.activeAudio = audio;
      const ok = await new Promise((resolve) => {
        let settled = false;
        const done = (playedOk) => {
          if (settled) return;
          settled = true;
          audio.onended = null;
          audio.onerror = null;
          if (earState.activeAudio === audio) earState.activeAudio = null;
          if (earState.activeObjUrl === url) {
            try {
              URL.revokeObjectURL(url);
            } catch {
              // ignore
            }
            earState.activeObjUrl = null;
          }
          resolve(playedOk);
        };
        audio.onended = () => done(seq === earState.playSeq);
        audio.onerror = () => done(false);
        void audio.play().catch(() => done(false));
      });
      if (seq !== earState.playSeq) return false;
      if (ok) return true;
    }

    if (seq !== earState.playSeq) return false;
    await speakWord(step.text, step.lang, rate);
    return seq === earState.playSeq;
  }

  async function prefetchEarWord(item, cfg) {
    if (!item) return;
    const key = `${item.word.toLowerCase()}|${cfg.speakingRate}|${cfg.wordAccent}`;
    if (earState.prefetchedKeys.has(key)) return;
    const steps = getStepsForStudyItem(item, cfg);
    const seen = new Set();
    for (const s of steps) {
      if (s.kind === 'think' || !s.text || !s.lang) continue;
      const sk = `${s.lang}|${s.text}`;
      if (seen.has(sk)) continue;
      seen.add(sk);
      await fetchExtTtsBytes(s.text, s.lang, cfg.speakingRate);
    }
    earState.prefetchedKeys.add(key);
    if (earState.dom?.prefetchEl) {
      earState.dom.prefetchEl.textContent = `已预热 ${earState.prefetchedKeys.size} 词`;
    }
  }

  function updateEarMediaSession(item) {
    if (!('mediaSession' in navigator) || !item) return;
    try {
      const book = findBook(studyState.bookId);
      const core = getEarCore();
      const gloss = core?.formatSpokenGloss
        ? core.formatSpokenGloss(item.rec?.translation, item.word)
        : briefMeaning(item.rec || decodeRow(item.word));
      navigator.mediaSession.metadata = new MediaMetadata({
        title: item.word,
        artist: gloss || book?.name || 'Lumina',
        album: `Lumina 磨耳朵 · ${book?.name || '单词本'}`,
      });
      navigator.mediaSession.playbackState = earState.playing ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => startEarPlaybackAtCurrent());
      navigator.mediaSession.setActionHandler('pause', () => stopEarPlayback(false));
      navigator.mediaSession.setActionHandler('previoustrack', () => earJumpWord(-1));
      navigator.mediaSession.setActionHandler('nexttrack', () => earJumpWord(1));
    } catch {
      // ignore
    }
  }

  function syncEarStageLiveDom() {
    const dom = earState.dom;
    if (!dom) return;
    const step = earState.activeStep;
    const cfg = earState.config;
    const glossReached = step && (step.kind === 'gloss' || step.kind === 'exampleEn' || step.kind === 'exampleZh');
    const hideBlind = cfg.blindMask && !earState.peekRevealed && !glossReached;

    if (dom.eqEl) {
      dom.eqEl.classList.toggle('playing', earState.playing && step?.kind !== 'think');
    }
    if (dom.statusTextEl) {
      if (!earState.playing) {
        dom.statusTextEl.textContent = '已暂停 · 按 Space 继续';
      } else if (!step) {
        dom.statusTextEl.textContent = '准备朗读…';
      } else if (step.kind === 'think') {
        dom.statusTextEl.textContent = `思考留白 ${(earState.thinkRemainingMs / 1000).toFixed(1)}s`;
      } else {
        dom.statusTextEl.textContent = `${step.label} ${step.repeatIndex}/${step.repeatTotal}${step.accentTag ? ` · ${step.accentTag}` : ''}`;
      }
    }
    if (dom.captionEl) {
      dom.captionEl.classList.toggle('is-think', step?.kind === 'think');
      if (!earState.playing) {
        dom.captionEl.textContent = '点击任意轨道即可立即点读该段';
      } else if (step?.kind === 'think') {
        dom.captionEl.textContent = `盲听思考留白：尝试回想释义 (${(earState.thinkRemainingMs / 1000).toFixed(1)}s)`;
      } else if (step) {
        dom.captionEl.textContent = `正在播报：${step.label} (${step.repeatIndex}/${step.repeatTotal})${step.accentTag ? ` · ${step.accentTag}` : ''}`;
      } else {
        dom.captionEl.textContent = '';
      }
    }
    if (dom.thinkTrackEl && dom.thinkFillEl) {
      const isThink = earState.playing && step?.kind === 'think';
      dom.thinkTrackEl.hidden = !isThink;
      if (isThink) {
        const total = step.durationMs || cfg.thinkGapMs || 1;
        const pct = Math.max(0, Math.min(100, Math.round((earState.thinkRemainingMs / total) * 100)));
        dom.thinkFillEl.style.width = `${pct}%`;
      }
    }
    if (dom.headwordEl) dom.headwordEl.classList.toggle('ear-blind-blur', hideBlind);
    if (dom.glossTextEl) dom.glossTextEl.classList.toggle('ear-blind-blur', hideBlind);
    if (dom.exEnTextEl) dom.exEnTextEl.classList.toggle('ear-blind-blur', hideBlind);
    if (dom.exZhTextEl) dom.exZhTextEl.classList.toggle('ear-blind-blur', hideBlind);
    if (dom.spellTextEl) dom.spellTextEl.classList.toggle('ear-blind-blur', hideBlind);

    if (dom.trackRows) {
      for (const [kind, el] of Object.entries(dom.trackRows)) {
        if (el) el.classList.toggle('is-active', Boolean(earState.playing && step && step.kind === kind));
      }
    }
    if (dom.playBtn) {
      dom.playBtn.textContent = earState.playing ? '⏸ 暂停播放 (Space)' : '▶ 继续播放 (Space)';
    }
    if (dom.sleepEl) {
      if (earState.sleepEndAt > Date.now()) {
        dom.sleepEl.hidden = false;
        dom.sleepEl.textContent = `定时 ${formatEarCountdown(earState.sleepEndAt - Date.now())}`;
      } else {
        dom.sleepEl.hidden = true;
      }
    }
    if (dom.exportBoxEl && dom.exportTextEl && dom.exportFillEl) {
      dom.exportBoxEl.hidden = !earState.exporting;
      if (earState.exporting && earState.exportProgress) {
        const { done, total, label } = earState.exportProgress;
        const pct = total > 0 ? Math.round((done / total) * 100) : 0;
        dom.exportTextEl.textContent = `离线合成 WAV (${done}/${total}) · ${label}`;
        dom.exportFillEl.style.width = `${pct}%`;
      }
    }
  }

  function ensureEarSleepTicker() {
    if (earState.sleepTicker) {
      clearInterval(earState.sleepTicker);
      earState.sleepTicker = null;
    }
    if (earState.sleepEndAt > Date.now()) {
      earState.sleepTicker = setInterval(() => {
        if (!earState.playing || !studyState.open || studyState.mode !== 'ear') return;
        const rem = earState.sleepEndAt - Date.now();
        if (rem <= 0) {
          earState.sleepEndAt = 0;
          stopEarPlayback(false);
          setEarNotice('睡眠定时已到，已自动暂停磨耳朵播放');
          if (earState.sleepTicker) {
            clearInterval(earState.sleepTicker);
            earState.sleepTicker = null;
          }
        } else {
          syncEarStageLiveDom();
        }
      }, 1000);
    }
  }

  function startEarPlaybackAtCurrent() {
    if (!studyState.open || studyState.phase !== 'studying' || studyState.mode !== 'ear') return;
    const item = studyState.queue[studyState.index];
    if (!item) return;

    stopEarPlayback(false);
    const seq = ++earState.playSeq;
    earState.playing = true;
    earState.peekRevealed = false;
    earState.activeStep = null;
    updateEarMediaSession(item);
    syncEarStageLiveDom();

    const run = async () => {
      const cfg = earState.config;
      const steps = getStepsForStudyItem(item, cfg);

      // Fire-and-forget N+1 prefetch into background.js IndexedDB cache
      if (studyState.queue.length > 1) {
        const nextItem = studyState.queue[(studyState.index + 1) % studyState.queue.length];
        void prefetchEarWord(nextItem, cfg);
      }

      for (let i = 0; i < steps.length; i++) {
        if (seq !== earState.playSeq) return;
        const step = steps[i];
        earState.activeStep = step;
        syncEarStageLiveDom();

        if (step.kind === 'think') {
          const ok = await earAbortableWait(step.durationMs || cfg.thinkGapMs, seq, (rem) => {
            earState.thinkRemainingMs = rem;
            syncEarStageLiveDom();
          });
          earState.thinkRemainingMs = 0;
          if (!ok) return;
          continue;
        }

        const ok = await earPlaySpokenStep(step, cfg.speakingRate, seq);
        if (!ok || seq !== earState.playSeq) return;

        if (i < steps.length - 1 && steps[i + 1]?.kind !== 'think') {
          const wOk = await earAbortableWait(cfg.stepGapMs, seq);
          if (!wOk) return;
        }
      }

      const endWait = await earAbortableWait(cfg.wordGapMs, seq);
      if (!endWait || seq !== earState.playSeq) return;

      if (studyState.index + 1 < studyState.queue.length) {
        studyState.index += 1;
        renderStudyWorkbench();
        startEarPlaybackAtCurrent();
      } else if (earState.config.loopMode === 'loop' && studyState.queue.length > 0) {
        earState.roundNum += 1;
        if (earState.config.order === 'shuffle' && studyState.queue.length > 1) {
          const core = getEarCore();
          if (core?.orderEarTrainingQueue) {
            const decorated = studyState.queue.map((s) => ({ __orig: s, ...toEarWordItem(s) }));
            studyState.queue = core.orderEarTrainingQueue(decorated, 'shuffle').map((d) => d.__orig);
          }
        }
        studyState.index = 0;
        renderStudyWorkbench();
        startEarPlaybackAtCurrent();
      } else {
        earState.playing = false;
        earState.activeStep = null;
        setEarNotice('本轮磨耳朵已全部播完');
        syncEarStageLiveDom();
      }
    };

    void run();
  }

  function earJumpWord(delta) {
    if (studyState.queue.length === 0) return;
    stopEarPlayback(false);
    const len = studyState.queue.length;
    studyState.index = (studyState.index + delta + len) % len;
    renderStudyWorkbench();
    startEarPlaybackAtCurrent();
  }

  async function earMarkCurrentMastered() {
    const item = studyState.queue[studyState.index];
    if (!item) return;
    stopEarPlayback(false);
    await persistStudyGrade(item, 'easy');
    recordCompletedStudyWord();
    earState.masteredCount += 1;
    const removedWord = item.word;
    studyState.queue.splice(studyState.index, 1);
    renderBookShelf();
    renderActiveBookView();
    if (studyState.queue.length === 0) {
      renderStudyWorkbench();
      setEarNotice(`已掌握「${removedWord}」，本轮队列已全部清空`);
      return;
    }
    if (studyState.index >= studyState.queue.length) {
      studyState.index = 0;
    }
    renderStudyWorkbench();
    setEarNotice(`已将「${removedWord}」标为掌握并移出后续循环`);
    startEarPlaybackAtCurrent();
  }

  async function runExtExportEarWav(items) {
    if (earState.exporting) return;
    const core = getEarCore();
    if (!core?.exportEarTrainingWav) {
      setEarNotice('离线 WAV 合成模块尚未加载完成');
      return;
    }
    if (!items || items.length === 0) {
      setEarNotice('当前没有可导出的单词');
      return;
    }
    const controller = new AbortController();
    earState.exportAbort = controller;
    earState.exporting = true;
    earState.exportProgress = { done: 0, total: items.length, label: '正在准备语音缓存…' };
    syncEarStageLiveDom();
    if (studyState.phase === 'setup') renderStudyWorkbench();

    try {
      const earItems = items.map((it) => toEarWordItem(it));
      const result = await core.exportEarTrainingWav({
        items: earItems,
        config: earState.config,
        fetchTtsBytes: async (text, lang, rate) => {
          const fetched = await fetchExtTtsBytes(text, lang, rate, controller.signal);
          return fetched ? fetched.bytes : null;
        },
        signal: controller.signal,
        onProgress: (done, total, label) => {
          earState.exportProgress = { done, total, label };
          syncEarStageLiveDom();
          const setupProgEl = document.getElementById('earSetupExportStatus');
          if (setupProgEl) {
            setupProgEl.textContent = `本地合成 ${done}/${total} · ${label}`;
          }
        },
      });
      const book = findBook(studyState.bookId);
      const slug = String(book?.name || 'lumina').replace(/[^\w\u4e00-\u9fff-]+/g, '-').slice(0, 28) || 'lumina';
      const stamp = new Date().toISOString().slice(0, 10);
      const url = URL.createObjectURL(result.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Lumina-磨耳朵-${slug}-${result.wordCount}词-${stamp}.wav`;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(url);
      }, 20_000);
      setEarNotice(`已离线导出 .wav（${result.wordCount} 词 · 时长 ${formatEarDuration(result.durationSec)}）`);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setEarNotice(err instanceof Error ? err.message : '离线音频导出失败');
      } else {
        setEarNotice('已取消离线音频导出');
      }
    } finally {
      earState.exportAbort = null;
      earState.exporting = false;
      earState.exportProgress = null;
      syncEarStageLiveDom();
      if (studyState.phase === 'setup') renderStudyWorkbench();
    }
  }

  function prepareCardState() {
    if (studyState.mode === 'ear') {
      return;
    }
    stopEarPlayback(true);
    const item = studyState.queue[studyState.index];
    if (!item) return;
    if (!item.rec) item.rec = decodeRow(item.word);
    studyState.flipped = false;
    studyState.quizPickedIdx = -1;
    studyState.spellInput = '';
    studyState.spellHintLen = 0;
    studyState.spellChecked = false;
    studyState.spellOk = false;
    studyState.clozeShowZh = false;
    if (studyState.mode === 'quiz') {
      studyState.quizOptions = buildQuizOptionsForItem(item, studyState.queue);
    }
    speakWord(item.word);
  }

  async function persistStudyGrade(item, grade) {
    const book = findBook(studyState.bookId);
    if (!book) return;
    if (book.isPersonal && window.__luminaPersonalVocab?.gradeWord) {
      await window.__luminaPersonalVocab.gradeWord(item.id || item.word, grade);
      // Mirror unified cross-wordbook FSRS state immediately
      setWordStatus(book.id, item.word, null, grade);
    } else {
      setWordStatus(book.id, item.word, null, grade);
    }
  }

  async function completeCurrentStudyCard(grade, wasWrong) {
    const item = studyState.queue[studyState.index];
    if (!item) return;

    await persistStudyGrade(item, grade);

    if (wasWrong || grade === 'again') {
      item.attemptedWrong = true;
      if (!studyState.mistakes.some((m) => m.word.toLowerCase() === item.word.toLowerCase())) {
        studyState.mistakes.push(item);
      }
      // Re-queue 2-3 positions ahead for mistake reinforcement loop
      const insertAt = Math.min(studyState.queue.length, studyState.index + 3);
      studyState.queue.splice(insertAt, 0, {
        ...item,
        isRetry: true,
      });
    } else {
      if (!item.isRetry) {
        studyState.completedUnique += 1;
        if (!item.attemptedWrong) studyState.firstTryCorrect += 1;
        recordCompletedStudyWord();
      }
    }

    if (studyState.index + 1 >= studyState.queue.length) {
      studyState.phase = 'summary';
      renderBookShelf();
      renderActiveBookView();
      renderStudyWorkbench();
      return;
    }

    studyState.index += 1;
    prepareCardState();
    renderStudyWorkbench();
  }

  function startStudySession() {
    let slice = [];
    if (studyState.mode === 'ear') {
      slice = resolveEarSetupItems();
    } else {
      const pool = buildUnifiedPool(studyState.bookId, studyState.chapter, studyState.scope);
      const limit = Math.max(5, Math.min(200, Number(studyState.batchCount) || 20));
      slice = pool.slice(0, limit).map((x) => ({
        ...x,
        rec: x.rec || decodeRow(x.word),
        isRetry: false,
        attemptedWrong: false,
      }));
    }
    if (slice.length === 0) return;

    studyState.queue = slice;
    studyState.index = 0;
    studyState.completedUnique = 0;
    studyState.firstTryCorrect = 0;
    studyState.mistakes = [];
    studyState.phase = 'studying';
    if (studyState.mode === 'ear') {
      earState.roundNum = 1;
      earState.masteredCount = 0;
      earState.sleepEndAt = earState.config.sleepMinutes > 0 ? Date.now() + earState.config.sleepMinutes * 60_000 : 0;
      ensureEarSleepTicker();
      renderStudyWorkbench();
      startEarPlaybackAtCurrent();
    } else {
      prepareCardState();
      renderStudyWorkbench();
    }
  }

  function renderStudySetup(card) {
    const title = document.createElement('h2');
    title.className = 'study-setup-title';
    title.textContent = '配置本次背词任务';
    const sub = document.createElement('p');
    sub.className = 'study-setup-sub';
    sub.textContent = '自选词书、章节、词汇范围与本组背词数量，随时切换 4 种专业背词模式';
    card.append(title, sub);

    // 1. Wordbook selector
    const bookField = document.createElement('div');
    bookField.className = 'study-field';
    const bookLabel = document.createElement('div');
    bookLabel.className = 'study-field-label';
    bookLabel.textContent = '目标词书';
    const bookSelect = document.createElement('select');
    bookSelect.className = 'study-select';
    for (const b of getAllBooks()) {
      const opt = document.createElement('option');
      opt.value = b.id;
      const cnt = b.isPersonal
        ? (window.__luminaPersonalVocab?.getEntries?.()?.length || 0)
        : (b.words?.length || 0);
      opt.textContent = `${b.name} (${cnt.toLocaleString()} 词)`;
      bookSelect.appendChild(opt);
    }
    bookSelect.value = studyState.bookId;
    bookSelect.addEventListener('change', () => {
      studyState.bookId = bookSelect.value;
      studyState.chapter = 'all';
      renderStudyWorkbench();
    });
    bookField.append(bookLabel, bookSelect);
    card.appendChild(bookField);

    // 2. Chapter selector (if applicable)
    const chapters = getBookChapters(studyState.bookId);
    if (chapters.length > 0) {
      const chField = document.createElement('div');
      chField.className = 'study-field';
      const chLabel = document.createElement('div');
      chLabel.className = 'study-field-label';
      chLabel.textContent = '章节 / 主题范围';
      const chSelect = document.createElement('select');
      chSelect.className = 'study-select';
      const allOpt = document.createElement('option');
      allOpt.value = 'all';
      allOpt.textContent = `全部章节 (${chapters.length} 章)`;
      chSelect.appendChild(allOpt);
      for (const ch of chapters) {
        const opt = document.createElement('option');
        opt.value = ch;
        opt.textContent = ch;
        chSelect.appendChild(opt);
      }
      chSelect.value = studyState.chapter;
      chSelect.addEventListener('change', () => {
        studyState.chapter = chSelect.value;
        renderStudyWorkbench();
      });
      chField.append(chLabel, chSelect);
      card.appendChild(chField);
    }

    // 3. Scope selector with live available count
    const pool = buildUnifiedPool(studyState.bookId, studyState.chapter, studyState.scope);
    const scopeField = document.createElement('div');
    scopeField.className = 'study-field';
    const scopeLabel = document.createElement('div');
    scopeLabel.className = 'study-field-label';
    const scopeTitleSpan = document.createElement('span');
    scopeTitleSpan.textContent = '词汇范围';
    const availSpan = document.createElement('span');
    availSpan.style.color = 'var(--accent)';
    availSpan.textContent = `当前范围内可用 ${pool.length.toLocaleString()} 词`;
    scopeLabel.append(scopeTitleSpan, availSpan);

    const scopeGrid = document.createElement('div');
    scopeGrid.className = 'study-choice-grid cols-4';
    const scopeOptions = [
      { id: 'due', label: '待背优先', sub: '到期复习+新词' },
      { id: 'new', label: '仅背新词', sub: '未学词条' },
      { id: 'learning', label: '复习巩固', sub: '学习中词条' },
      { id: 'random', label: '随机抽测', sub: '打乱顺序' },
    ];
    for (const s of scopeOptions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `study-choice-btn${studyState.scope === s.id ? ' active' : ''}`;
      btn.appendChild(document.createTextNode(s.label));
      const subEl = document.createElement('span');
      subEl.className = 'study-choice-sub';
      subEl.textContent = s.sub;
      btn.appendChild(subEl);
      btn.addEventListener('click', () => {
        studyState.scope = s.id;
        renderStudyWorkbench();
      });
      scopeGrid.appendChild(btn);
    }
    scopeField.append(scopeLabel, scopeGrid);
    card.appendChild(scopeField);

    // 4. Batch Word Count (presets 10/20/30/50/100 + custom 5-200)
    const countField = document.createElement('div');
    countField.className = 'study-field';
    const countLabel = document.createElement('div');
    countLabel.className = 'study-field-label';
    countLabel.textContent = '本组背词数量（5–200）';
    const countRow = document.createElement('div');
    countRow.className = 'study-count-row';
    for (const n of [10, 20, 30, 50, 100]) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `study-count-chip${studyState.batchCount === n ? ' active' : ''}`;
      chip.textContent = `${n} 词`;
      chip.addEventListener('click', () => {
        studyState.batchCount = n;
        renderStudyWorkbench();
      });
      countRow.appendChild(chip);
    }
    const customInput = document.createElement('input');
    customInput.type = 'number';
    customInput.min = '5';
    customInput.max = '200';
    customInput.value = String(studyState.batchCount);
    customInput.className = 'study-count-input';
    customInput.setAttribute('aria-label', '自定义本组背词数量');
    customInput.addEventListener('change', () => {
      const v = Math.max(5, Math.min(200, Number(customInput.value) || 20));
      studyState.batchCount = v;
      renderStudyWorkbench();
    });
    countRow.appendChild(customInput);
    countField.append(countLabel, countRow);
    card.appendChild(countField);

    // 5. Initial Study Mode (5 modes including Ear-Training Studio)
    const modeField = document.createElement('div');
    modeField.className = 'study-field';
    const modeLabel = document.createElement('div');
    modeLabel.className = 'study-field-label';
    modeLabel.textContent = '初始学习模式（中途也可在顶栏随时一键切换）';
    const modeGrid = document.createElement('div');
    modeGrid.className = 'study-choice-grid';
    const modeOptions = [
      { id: 'flashcard', label: '看词回忆闪卡', sub: '自动朗读 · 翻面看词根例句' },
      { id: 'quiz', label: '四选一词义速测', sub: '快速点选 · 错词自动回炉' },
      { id: 'spelling', label: '听音拼写默写', sub: '逐字母纠错 · Tab 字母提示' },
      { id: 'cloze', label: '语境例句完形填空', sub: '真实句中回想并拼写' },
      { id: 'ear', label: '磨耳朵精听工坊', sub: '自选词 · 复读次数 · 盲听 · 导出 WAV' },
    ];
    for (const m of modeOptions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `study-choice-btn${studyState.mode === m.id ? ' active' : ''}`;
      btn.appendChild(document.createTextNode(m.label));
      const subEl = document.createElement('span');
      subEl.className = 'study-choice-sub';
      subEl.textContent = m.sub;
      btn.appendChild(subEl);
      btn.addEventListener('click', () => {
        studyState.mode = m.id;
        renderStudyWorkbench();
      });
      modeGrid.appendChild(btn);
    }
    modeField.append(modeLabel, modeGrid);
    card.appendChild(modeField);

    // 6. Dedicated Ear-Training Setup Section when mode === 'ear'
    if (studyState.mode === 'ear') {
      renderEarSetupSection(card);
    }

    // Daily goal strip
    const goalField = document.createElement('div');
    goalField.className = 'study-field';
    const goalLabel = document.createElement('div');
    goalLabel.className = 'study-field-label';
    goalLabel.textContent = '每日学习目标';
    const goalRow = document.createElement('div');
    goalRow.className = 'study-count-row';
    for (const g of [10, 20, 30, 50]) {
      const gBtn = document.createElement('button');
      gBtn.type = 'button';
      gBtn.className = `study-count-chip${studyStats.dailyGoal === g ? ' active' : ''}`;
      gBtn.textContent = `${g} 词/天`;
      gBtn.addEventListener('click', () => {
        studyStats.dailyGoal = g;
        saveStudyStats();
        renderStudyWorkbench();
      });
      goalRow.appendChild(gBtn);
    }
    goalField.append(goalLabel, goalRow);
    card.appendChild(goalField);

    // Action Row: Start + Phase 2 Direct Offline WAV Export
    const actRow = document.createElement('div');
    actRow.className = 'study-action-row';
    const earReadyCount =
      studyState.mode === 'ear'
        ? earState.sourceMode === 'custom'
          ? earState.customSelected.size
          : Math.min(pool.length, Math.max(5, Math.min(200, studyState.batchCount)))
        : Math.min(pool.length, Math.max(5, Math.min(200, studyState.batchCount)));

    if (studyState.mode === 'ear') {
      if (earState.exporting) {
        const progSpan = document.createElement('span');
        progSpan.id = 'earSetupExportStatus';
        progSpan.style.fontSize = '12.5px';
        progSpan.style.color = 'var(--accent)';
        progSpan.textContent = earState.exportProgress
          ? `本地合成 ${earState.exportProgress.done}/${earState.exportProgress.total} · ${earState.exportProgress.label}`
          : '正在离线合成 WAV…';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'quiet-action';
        cancelBtn.textContent = '取消导出';
        cancelBtn.addEventListener('click', () => earState.exportAbort?.abort());
        actRow.append(progSpan, cancelBtn);
      } else {
        const wavBtn = document.createElement('button');
        wavBtn.type = 'button';
        wavBtn.className = 'lg-btn-glass';
        wavBtn.style.height = '44px';
        wavBtn.disabled = earReadyCount === 0;
        wavBtn.textContent = '导出离线 .wav';
        wavBtn.title = '100% 本地浏览器拼接 24kHz PCM WAV 音频，离线随时收听';
        wavBtn.addEventListener('click', () => void runExtExportEarWav(resolveEarSetupItems()));
        actRow.appendChild(wavBtn);
      }
    }

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'lg-btn-primary';
    startBtn.style.height = '44px';
    startBtn.style.padding = '0 28px';
    startBtn.style.fontSize = '14.5px';
    startBtn.disabled = earReadyCount === 0;
    if (studyState.mode === 'ear') {
      startBtn.textContent =
        earReadyCount > 0
          ? `开始磨耳朵精听（${earReadyCount} 词）`
          : earState.sourceMode === 'custom'
            ? '请先在上方勾选至少 1 个单词'
            : '当前范围暂无可听单词';
    } else {
      startBtn.textContent = earReadyCount > 0 ? `开始专注背词（本组 ${earReadyCount} 词）` : '当前范围暂无可背单词';
    }
    startBtn.addEventListener('click', startStudySession);
    actRow.appendChild(startBtn);
    card.appendChild(actRow);
  }

  function buildEarRhythmStripEl(cfg) {
    const box = document.createElement('div');
    box.className = 'ear-rhythm-box';
    const head = document.createElement('div');
    head.className = 'ear-rhythm-head';
    const left = document.createElement('span');
    left.textContent = '单词声学节奏预览';
    const right = document.createElement('span');
    right.textContent = `${cfg.speakingRate}× 语速 · 词间 ${cfg.wordGapMs}ms`;
    head.append(left, right);

    const strip = document.createElement('div');
    strip.className = 'ear-rhythm-strip';
    const segs = [];
    if (cfg.wordCount > 0) {
      const acc = cfg.wordAccent === 'alternate' ? '美英交替' : cfg.wordAccent === 'en-GB' ? '英音' : '美音';
      segs.push({ cls: 'kind-word', text: `单词 ×${cfg.wordCount} (${acc})` });
    }
    if (cfg.spellCount > 0) segs.push({ cls: 'kind-spell', text: '字母拼读 ×1' });
    if (cfg.thinkGapMs > 0 && cfg.glossCount > 0 && (cfg.wordCount > 0 || cfg.spellCount > 0)) {
      segs.push({ cls: 'kind-think', text: `思考留白 ${cfg.thinkGapMs / 1000}s` });
    }
    if (cfg.glossCount > 0) segs.push({ cls: 'kind-gloss', text: `中文释义 ×${cfg.glossCount}` });
    if (cfg.exampleEnCount > 0) segs.push({ cls: 'kind-ex-en', text: `英文例句 ×${cfg.exampleEnCount}` });
    if (cfg.exampleZhCount > 0) segs.push({ cls: 'kind-ex-zh', text: `中文例句 ×${cfg.exampleZhCount}` });
    if (segs.length === 0) segs.push({ cls: 'kind-word', text: '默认兜底：单词 ×1' });

    segs.forEach((s, idx) => {
      if (idx > 0) {
        const arrow = document.createElement('span');
        arrow.style.color = 'var(--muted)';
        arrow.style.fontSize = '11px';
        arrow.textContent = '→';
        strip.appendChild(arrow);
      }
      const chip = document.createElement('span');
      chip.className = `ear-rhythm-seg ${s.cls}`;
      chip.textContent = s.text;
      strip.appendChild(chip);
    });

    box.append(head, strip);
    return box;
  }

  function createEarStepperCard(label, unit, val, min, max, onChange) {
    const card = document.createElement('div');
    card.className = 'ear-stepper-card';
    const top = document.createElement('div');
    top.className = 'ear-stepper-top';
    const lEl = document.createElement('span');
    lEl.className = 'ear-stepper-label';
    lEl.textContent = label;
    const uEl = document.createElement('span');
    uEl.className = 'ear-stepper-unit';
    uEl.textContent = unit;
    top.append(lEl, uEl);

    const ctrl = document.createElement('div');
    ctrl.className = 'ear-stepper-ctrl';
    const minusBtn = document.createElement('button');
    minusBtn.type = 'button';
    minusBtn.className = 'ear-stepper-btn';
    minusBtn.textContent = '−';
    minusBtn.disabled = val <= min;
    minusBtn.addEventListener('click', () => onChange(Math.max(min, val - 1)));

    const valEl = document.createElement('span');
    valEl.className = `ear-stepper-val${val === 0 ? ' is-zero' : ''}`;
    valEl.textContent = val === 0 ? '跳过' : `×${val}`;

    const plusBtn = document.createElement('button');
    plusBtn.type = 'button';
    plusBtn.className = 'ear-stepper-btn';
    plusBtn.textContent = '+';
    plusBtn.disabled = val >= max;
    plusBtn.addEventListener('click', () => onChange(Math.min(max, val + 1)));

    ctrl.append(minusBtn, valEl, plusBtn);
    card.append(top, ctrl);
    return card;
  }

  function renderEarSetupSection(card) {
    const core = getEarCore();
    const cfg = earState.config;
    const block = document.createElement('div');
    block.className = 'ear-setup-block';

    // Source mode bar + Duration Estimate
    const srcBar = document.createElement('div');
    srcBar.className = 'ear-source-bar';
    const seg = document.createElement('div');
    seg.className = 'segmented';
    for (const opt of [
      { id: 'scope', label: '按范围与词量快选' },
      { id: 'custom', label: `自选特定单词 (${earState.customSelected.size})` },
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${earState.sourceMode === opt.id ? ' active' : ''}`;
      b.textContent = opt.label;
      b.addEventListener('click', () => {
        earState.sourceMode = opt.id;
        renderStudyWorkbench();
      });
      seg.appendChild(b);
    }

    const previewItems = resolveEarSetupItems();
    const estSec = core?.estimateEarSessionSeconds
      ? core.estimateEarSessionSeconds(previewItems.slice(0, 60).map((it) => toEarWordItem(it)), cfg)
      : previewItems.length * 9;
    const scaledEst = previewItems.length > 60 ? Math.round((estSec / 60) * previewItems.length) : estSec;
    const estEl = document.createElement('span');
    estEl.style.fontSize = '12px';
    estEl.style.color = 'var(--accent)';
    estEl.style.fontWeight = '600';
    estEl.textContent = previewItems.length > 0 ? `本轮预计时长约 ${formatEarDuration(scaledEst)}` : '请选择听读单词';
    srcBar.append(seg, estEl);
    block.appendChild(srcBar);

    // Searchable Multi-Select Custom Word Picker
    if (earState.sourceMode === 'custom') {
      const allRaw = getAllBookRawItems(studyState.bookId, studyState.chapter);
      const q = earState.pickerSearch.trim().toLowerCase();
      const filtered = allRaw.filter((it) => {
        if (!q) return true;
        const rec = it.rec || decodeRow(it.word);
        return (
          it.word.toLowerCase().includes(q) ||
          String(rec.translation || '').toLowerCase().includes(q)
        );
      });

      const toolbar = document.createElement('div');
      toolbar.className = 'ear-picker-toolbar';
      const searchIn = document.createElement('input');
      searchIn.type = 'search';
      searchIn.className = 'ear-picker-search';
      searchIn.placeholder = '检索单词或中文释义，点选或按住 Shift 连选…';
      searchIn.value = earState.pickerSearch;
      searchIn.addEventListener('input', () => {
        earState.pickerSearch = searchIn.value;
        renderStudyWorkbench();
        const fresh = studyStage.querySelector('.ear-picker-search');
        if (fresh) {
          fresh.focus();
          fresh.setSelectionRange(fresh.value.length, fresh.value.length);
        }
      });

      const addBtn = (text, fn) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'quiet-action';
        b.textContent = text;
        b.addEventListener('click', () => {
          fn();
          renderStudyWorkbench();
        });
        return b;
      };

      const now = Date.now();
      toolbar.append(
        searchIn,
        addBtn(`全选当前(${Math.min(200, filtered.length)})`, () => {
          filtered.slice(0, 200).forEach((it) => earState.customSelected.add(it.word.toLowerCase()));
        }),
        addBtn('仅待复习', () => {
          earState.customSelected.clear();
          filtered
            .filter((it) => it.status !== 'mastered' && (it.nextReviewAt || 0) <= now)
            .slice(0, 200)
            .forEach((it) => earState.customSelected.add(it.word.toLowerCase()));
        }),
        addBtn('仅未掌握', () => {
          earState.customSelected.clear();
          filtered
            .filter((it) => it.status !== 'mastered')
            .slice(0, 200)
            .forEach((it) => earState.customSelected.add(it.word.toLowerCase()));
        }),
        addBtn('清空', () => earState.customSelected.clear()),
      );
      block.appendChild(toolbar);

      const grid = document.createElement('div');
      grid.className = 'ear-picker-grid';
      const shown = filtered.slice(0, 200);
      if (shown.length === 0) {
        const empty = document.createElement('div');
        empty.style.gridColumn = '1 / -1';
        empty.style.padding = '16px';
        empty.style.textAlign = 'center';
        empty.style.color = 'var(--muted)';
        empty.style.fontSize = '12.5px';
        empty.textContent = '当前筛选下没有匹配的单词';
        grid.appendChild(empty);
      } else {
        shown.forEach((it, idx) => {
          const rec = it.rec || decodeRow(it.word);
          const key = it.word.toLowerCase();
          const sel = earState.customSelected.has(key);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `ear-pick-item${sel ? ' selected' : ''}`;
          const box = document.createElement('span');
          box.className = `exam-select-box${sel ? ' checked' : ''}`;
          box.textContent = sel ? '✓' : '';
          const body = document.createElement('div');
          body.className = 'ear-pick-body';
          const wRow = document.createElement('div');
          wRow.className = 'ear-pick-word';
          const wName = document.createElement('span');
          wName.textContent = it.word;
          const wStat = document.createElement('span');
          wStat.className = 'ear-pick-status';
          wStat.textContent = it.status === 'mastered' ? '已掌握' : it.status === 'learning' ? '复习中' : '新词';
          wRow.append(wName, wStat);
          const gEl = document.createElement('div');
          gEl.className = 'ear-pick-gloss';
          gEl.textContent = briefMeaning(rec);
          body.append(wRow, gEl);
          btn.append(box, body);
          btn.addEventListener('click', (ev) => {
            if (ev.shiftKey && earState.lastPickerIdx >= 0 && earState.lastPickerIdx !== idx) {
              const from = Math.min(earState.lastPickerIdx, idx);
              const to = Math.max(earState.lastPickerIdx, idx);
              for (let k = from; k <= to; k++) {
                if (shown[k]) earState.customSelected.add(shown[k].word.toLowerCase());
              }
            } else if (earState.customSelected.has(key)) {
              earState.customSelected.delete(key);
            } else {
              earState.customSelected.add(key);
            }
            earState.lastPickerIdx = idx;
            renderStudyWorkbench();
          });
          grid.appendChild(btn);
        });
      }
      block.appendChild(grid);
    }

    // 3 Scene Presets
    const presetGrid = document.createElement('div');
    presetGrid.className = 'ear-preset-grid';
    presetGrid.style.marginTop = '12px';
    const presets = core?.EAR_TRAINING_PRESETS || {
      commute: { id: 'commute', label: '通勤速刷', desc: '词×2 → 释义×1 · 紧凑高效' },
      deep: { id: 'deep', label: '深度精听', desc: '词×2(美英交替) → 释义×1 → 英例×2 → 中例×1' },
      blind: { id: 'blind', label: '盲听自测', desc: '词×2 → 留白 2s 回忆 → 释义×1 → 英例×1' },
    };
    for (const pid of ['commute', 'deep', 'blind']) {
      const p = presets[pid];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `ear-preset-btn${cfg.preset === pid ? ' active' : ''}`;
      const t = document.createElement('span');
      t.className = 'ear-preset-title';
      t.textContent = p.label;
      const d = document.createElement('span');
      d.className = 'ear-preset-desc';
      d.textContent = p.desc;
      b.append(t, d);
      b.addEventListener('click', () => {
        if (core?.applyEarPreset) {
          saveExtEarConfig(core.applyEarPreset(cfg, pid));
        }
        renderStudyWorkbench();
      });
      presetGrid.appendChild(b);
    }
    block.appendChild(presetGrid);

    // Visual Rhythm Strip
    block.appendChild(buildEarRhythmStripEl(cfg));

    // Per-Item Repeat Steppers
    const stepperGrid = document.createElement('div');
    stepperGrid.className = 'ear-stepper-grid';
    const patchCfg = (patch, markCustom = true) => {
      saveExtEarConfig({ ...earState.config, ...patch, ...(markCustom ? { preset: 'custom' } : {}) });
      renderStudyWorkbench();
    };
    stepperGrid.append(
      createEarStepperCard('单词朗读', '0–5 次', cfg.wordCount, 0, 5, (v) => patchCfg({ wordCount: v })),
      createEarStepperCard('中文释义', '0–3 次', cfg.glossCount, 0, 3, (v) => patchCfg({ glossCount: v })),
      createEarStepperCard('英文例句', '0–3 次', cfg.exampleEnCount, 0, 3, (v) => patchCfg({ exampleEnCount: v })),
      createEarStepperCard('中文例句', '0–2 次', cfg.exampleZhCount, 0, 2, (v) => patchCfg({ exampleZhCount: v })),
      createEarStepperCard('字母拼读', '0–1 次', cfg.spellCount, 0, 1, (v) => patchCfg({ spellCount: v })),
    );

    // Accent card inside stepper grid
    const accCard = document.createElement('div');
    accCard.className = 'ear-stepper-card';
    const accTop = document.createElement('div');
    accTop.className = 'ear-stepper-top';
    const accLbl = document.createElement('span');
    accLbl.className = 'ear-stepper-label';
    accLbl.textContent = '单词口音';
    accTop.appendChild(accLbl);
    const accRow = document.createElement('div');
    accRow.className = 'ear-chip-row';
    for (const a of [
      { id: 'en-US', label: '美音' },
      { id: 'en-GB', label: '英音' },
      { id: 'alternate', label: '美英交替' },
    ]) {
      const c = document.createElement('button');
      c.type = 'button';
      c.className = `ear-mini-chip${cfg.wordAccent === a.id ? ' active' : ''}`;
      c.textContent = a.label;
      c.addEventListener('click', () => patchCfg({ wordAccent: a.id }));
      accRow.appendChild(c);
    }
    accCard.append(accTop, accRow);
    stepperGrid.appendChild(accCard);
    block.appendChild(stepperGrid);

    // Secondary Options: Thinking Pause, Speed, Order, Loop/Blind/Sleep
    const optRows = document.createElement('div');
    optRows.className = 'ear-option-rows';

    const makeOptGroup = (titleText, items, activeFn, onPick) => {
      const g = document.createElement('div');
      g.className = 'ear-opt-group';
      const l = document.createElement('div');
      l.className = 'ear-opt-label';
      l.textContent = titleText;
      const r = document.createElement('div');
      r.className = 'ear-chip-row';
      for (const it of items) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `ear-mini-chip${activeFn(it) ? ' active' : ''}`;
        b.textContent = it.label;
        b.addEventListener('click', () => onPick(it));
        r.appendChild(b);
      }
      g.append(l, r);
      return g;
    };

    optRows.append(
      makeOptGroup(
        '思考留白（读完英文停顿回忆）',
        [
          { v: 0, label: '关闭' },
          { v: 1000, label: '1s' },
          { v: 1500, label: '1.5s' },
          { v: 2000, label: '2s' },
          { v: 3000, label: '3s' },
        ],
        (it) => cfg.thinkGapMs === it.v,
        (it) => patchCfg({ thinkGapMs: it.v }),
      ),
      makeOptGroup(
        '磨耳朵独立语速',
        [
          { v: 0.75, label: '0.75×' },
          { v: 0.85, label: '0.85×' },
          { v: 1.0, label: '1.0×' },
          { v: 1.15, label: '1.15×' },
          { v: 1.3, label: '1.3×' },
        ],
        (it) => Math.abs(cfg.speakingRate - it.v) < 0.02,
        (it) => patchCfg({ speakingRate: it.v }, false),
      ),
      makeOptGroup(
        '播放顺序',
        [
          { v: 'sequential', label: '顺序' },
          { v: 'shuffle', label: '随机' },
          { v: 'risk', label: '遗忘风险优先' },
        ],
        (it) => cfg.order === it.v,
        (it) => patchCfg({ order: it.v }, false),
      ),
      makeOptGroup(
        '循环 · 盲听 · 睡眠定时',
        [
          { k: 'loop', label: cfg.loopMode === 'loop' ? '循环：开' : '单轮播完', active: cfg.loopMode === 'loop' },
          { k: 'blind', label: cfg.blindMask ? '盲听遮罩：开' : '盲听遮罩：关', active: cfg.blindMask },
          { k: 'sleep0', label: '不定时', active: cfg.sleepMinutes === 0 },
          { k: 'sleep15', label: '15分', active: cfg.sleepMinutes === 15 },
          { k: 'sleep30', label: '30分', active: cfg.sleepMinutes === 30 },
          { k: 'sleep60', label: '60分', active: cfg.sleepMinutes === 60 },
        ],
        (it) => it.active,
        (it) => {
          if (it.k === 'loop') patchCfg({ loopMode: cfg.loopMode === 'loop' ? 'once' : 'loop' }, false);
          else if (it.k === 'blind') patchCfg({ blindMask: !cfg.blindMask }, false);
          else if (it.k === 'sleep0') patchCfg({ sleepMinutes: 0 }, false);
          else if (it.k === 'sleep15') patchCfg({ sleepMinutes: 15 }, false);
          else if (it.k === 'sleep30') patchCfg({ sleepMinutes: 30 }, false);
          else if (it.k === 'sleep60') patchCfg({ sleepMinutes: 60 }, false);
        },
      ),
    );
    block.appendChild(optRows);
    card.appendChild(block);
  }

  function renderEarTrainingStage(card) {
    card.classList.add('is-ear-wide');
    earState.dom = null;

    if (studyState.queue.length === 0) {
      const doneTitle = document.createElement('h2');
      doneTitle.className = 'study-setup-title';
      doneTitle.style.textAlign = 'center';
      doneTitle.textContent = '本轮磨耳朵词单已全部掌握';
      const doneSub = document.createElement('p');
      doneSub.className = 'study-setup-sub';
      doneSub.style.textAlign = 'center';
      doneSub.textContent = `本次共标记掌握 ${earState.masteredCount} 词，复习计划已同步更新。`;
      const row = document.createElement('div');
      row.className = 'study-action-row';
      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'lg-btn-primary';
      backBtn.textContent = '重新选词继续磨耳朵';
      backBtn.addEventListener('click', () => {
        studyState.phase = 'setup';
        renderStudyWorkbench();
      });
      row.appendChild(backBtn);
      card.append(doneTitle, doneSub, row);
      return;
    }

    const item = studyState.queue[studyState.index] || studyState.queue[0];
    const rec = item.rec || decodeRow(item.word);
    const cfg = earState.config;
    const core = getEarCore();
    const glossText = (core?.formatSpokenGloss ? core.formatSpokenGloss(rec.translation, rec.word) : briefMeaning(rec)) || briefMeaning(rec);
    const exObj = core?.resolveWordExample ? core.resolveWordExample(toEarWordItem(item)) : { en: rec.examples?.[0]?.en || '', zh: rec.examples?.[0]?.zh || '' };
    const spelled = core?.buildSpokenSpelling ? core.buildSpokenSpelling(rec.word) : '';

    const layout = document.createElement('div');
    layout.className = 'ear-two-zone';

    // ==================== LEFT ZONE: ACOUSTIC KARAOKE STAGE ====================
    const stage = document.createElement('div');
    stage.className = 'ear-stage-panel';

    const topBar = document.createElement('div');
    topBar.className = 'ear-stage-top';
    const liveStatus = document.createElement('div');
    liveStatus.className = 'ear-live-status';
    const eqEl = document.createElement('span');
    eqEl.className = 'ear-eq';
    for (let i = 0; i < 4; i++) {
      const bar = document.createElement('span');
      bar.className = 'ear-eq-bar';
      eqEl.appendChild(bar);
    }
    const statusTextEl = document.createElement('span');
    liveStatus.append(eqEl, statusTextEl);

    const rightTop = document.createElement('div');
    rightTop.style.display = 'flex';
    rightTop.style.alignItems = 'center';
    rightTop.style.gap = '10px';
    const countSpan = document.createElement('span');
    countSpan.textContent = `第 ${studyState.index + 1} / ${studyState.queue.length} 词 · 第 ${earState.roundNum} 轮`;
    const sleepEl = document.createElement('span');
    sleepEl.style.color = 'var(--amber)';
    sleepEl.style.fontWeight = '600';
    sleepEl.hidden = true;
    const blindBtn = document.createElement('button');
    blindBtn.type = 'button';
    blindBtn.className = `ear-mini-chip${cfg.blindMask ? ' active' : ''}`;
    blindBtn.textContent = cfg.blindMask ? '盲听遮罩：开 (B)' : '盲听遮罩 (B)';
    blindBtn.addEventListener('click', () => {
      saveExtEarConfig({ ...earState.config, blindMask: !earState.config.blindMask });
      blindBtn.classList.toggle('active', earState.config.blindMask);
      blindBtn.textContent = earState.config.blindMask ? '盲听遮罩：开 (B)' : '盲听遮罩 (B)';
      syncEarStageLiveDom();
    });
    rightTop.append(countSpan, sleepEl, blindBtn);
    topBar.append(liveStatus, rightTop);
    stage.appendChild(topBar);

    // Hero headword + IPA + thinking bar
    const hero = document.createElement('div');
    hero.className = 'ear-hero-box';
    const headwordEl = document.createElement('h2');
    headwordEl.className = 'ear-headword';
    headwordEl.textContent = rec.word;
    headwordEl.title = '盲听模式下点击可临时偷看';
    headwordEl.addEventListener('click', () => {
      if (earState.config.blindMask && !earState.peekRevealed) {
        earState.peekRevealed = true;
        syncEarStageLiveDom();
      } else {
        void speakWord(rec.word, cfg.wordAccent === 'en-GB' ? 'en-GB' : 'en-US', cfg.speakingRate);
      }
    });
    const ipaLine = document.createElement('div');
    ipaLine.className = 'ear-ipa-line';
    ipaLine.textContent = [rec.pos, rec.phonetic].filter(Boolean).join(' · ') || '点击下方任意轨道可单独试听';
    const captionEl = document.createElement('div');
    captionEl.className = 'ear-step-caption';
    const thinkTrackEl = document.createElement('div');
    thinkTrackEl.className = 'ear-think-track';
    thinkTrackEl.hidden = true;
    const thinkFillEl = document.createElement('div');
    thinkFillEl.className = 'ear-think-fill';
    thinkTrackEl.appendChild(thinkFillEl);
    hero.append(headwordEl, ipaLine, captionEl, thinkTrackEl);
    stage.appendChild(hero);

    // Interactive Karaoke Track Rows
    const tracks = document.createElement('div');
    tracks.className = 'ear-tracks';
    const trackRows = {};

    const addTrack = (kind, tagText, bodyText, lang, onClickExtra) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'ear-track-row';
      const tag = document.createElement('span');
      tag.className = 'ear-track-tag';
      tag.textContent = tagText;
      const body = document.createElement('span');
      body.className = 'ear-track-text';
      body.textContent = bodyText;
      row.append(tag, body);
      row.addEventListener('click', () => {
        if (onClickExtra) onClickExtra();
        if (lang && bodyText) {
          stopEarPlayback(false);
          void speakWord(bodyText, lang, earState.config.speakingRate);
        }
      });
      tracks.appendChild(row);
      trackRows[kind] = row;
      return body;
    };

    const accLabel = cfg.wordAccent === 'alternate' ? '美/英' : cfg.wordAccent === 'en-GB' ? '英音' : '美音';
    addTrack('word', `单词 ×${cfg.wordCount}`, `${rec.word}（${accLabel}）`, cfg.wordAccent === 'en-GB' ? 'en-GB' : 'en-US');

    let spellTextEl = null;
    if (cfg.spellCount > 0 && spelled) {
      spellTextEl = addTrack('spell', '拼读 ×1', spelled.toUpperCase(), cfg.wordAccent === 'en-GB' ? 'en-GB' : 'en-US');
    }

    const glossTextEl = addTrack(
      'gloss',
      `释义 ×${cfg.glossCount}`,
      rec.translation ? rec.translation.replace(/\n+/g, '；') : glossText,
      'zh-CN',
      () => {
        earState.peekRevealed = true;
        syncEarStageLiveDom();
      },
    );

    let exEnTextEl = null;
    let exZhTextEl = null;
    if (exObj.en) {
      exEnTextEl = addTrack(
        'exampleEn',
        `英例 ×${cfg.exampleEnCount}`,
        exObj.en,
        cfg.wordAccent === 'en-GB' ? 'en-GB' : 'en-US',
      );
      if (exObj.zh) {
        exZhTextEl = addTrack('exampleZh', `中例 ×${cfg.exampleZhCount}`, exObj.zh, 'zh-CN');
      }
    } else if (cfg.exampleEnCount > 0 || cfg.exampleZhCount > 0) {
      const noEx = document.createElement('div');
      noEx.style.fontSize = '12px';
      noEx.style.color = 'var(--muted)';
      noEx.style.padding = '4px 6px';
      noEx.textContent = '该词条暂未收录例句，精听时将自动跳过例句轨。';
      tracks.appendChild(noEx);
    }
    stage.appendChild(tracks);

    // Transport Controls
    const transport = document.createElement('div');
    transport.className = 'ear-transport';
    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'lg-btn-glass compact-btn';
    prevBtn.textContent = '← 上一词';
    prevBtn.addEventListener('click', () => earJumpWord(-1));

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'ear-play-btn';
    playBtn.addEventListener('click', () => {
      if (earState.playing) stopEarPlayback(false);
      else startEarPlaybackAtCurrent();
    });

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'lg-btn-glass compact-btn';
    nextBtn.textContent = '下一词 →';
    nextBtn.addEventListener('click', () => earJumpWord(1));

    const replayBtn = document.createElement('button');
    replayBtn.type = 'button';
    replayBtn.className = 'lg-btn-glass compact-btn';
    replayBtn.textContent = '重读 (R)';
    replayBtn.addEventListener('click', () => startEarPlaybackAtCurrent());

    const masterBtn = document.createElement('button');
    masterBtn.type = 'button';
    masterBtn.className = 'lg-btn-glass compact-btn';
    masterBtn.style.color = 'var(--accent)';
    masterBtn.style.borderColor = 'rgba(30,77,59,0.3)';
    masterBtn.textContent = '✓ 已掌握 · 移出循环 (M)';
    masterBtn.addEventListener('click', () => void earMarkCurrentMastered());

    transport.append(prevBtn, playBtn, nextBtn, replayBtn, masterBtn);
    stage.appendChild(transport);

    // Inline Notice & Export Progress
    const noticeEl = document.createElement('div');
    noticeEl.style.marginTop = '10px';
    noticeEl.style.fontSize = '12.5px';
    noticeEl.style.color = 'var(--accent)';
    noticeEl.style.textAlign = 'center';
    noticeEl.textContent = earState.notice;
    noticeEl.hidden = !earState.notice;
    stage.appendChild(noticeEl);

    const exportBoxEl = document.createElement('div');
    exportBoxEl.className = 'ear-export-progress';
    exportBoxEl.hidden = !earState.exporting;
    const expRow = document.createElement('div');
    expRow.style.display = 'flex';
    expRow.style.justifyContent = 'space-between';
    expRow.style.alignItems = 'center';
    const exportTextEl = document.createElement('span');
    const expCancelBtn = document.createElement('button');
    expCancelBtn.type = 'button';
    expCancelBtn.className = 'quiet-action';
    expCancelBtn.textContent = '取消';
    expCancelBtn.addEventListener('click', () => earState.exportAbort?.abort());
    expRow.append(exportTextEl, expCancelBtn);
    const expTrack = document.createElement('div');
    expTrack.className = 'ear-export-track';
    const exportFillEl = document.createElement('div');
    exportFillEl.className = 'ear-export-fill';
    expTrack.appendChild(exportFillEl);
    exportBoxEl.append(expRow, expTrack);
    stage.appendChild(exportBoxEl);

    // Footer bar: Phase 2 Export WAV + Hotkeys
    const footer = document.createElement('div');
    footer.className = 'ear-footer-bar';
    const wavExportBtn = document.createElement('button');
    wavExportBtn.type = 'button';
    wavExportBtn.className = 'lg-btn-glass compact-btn';
    wavExportBtn.textContent = '导出离线音频 .wav';
    wavExportBtn.title = '100% 本地拼接整份磨耳朵词单为 24kHz WAV 音频文件';
    wavExportBtn.addEventListener('click', () => void runExtExportEarWav(studyState.queue));
    const hints = document.createElement('span');
    hints.textContent = 'Space 播放/暂停 · ←/→ 切词 · R 重读 · M 掌握移出 · B 盲听';
    footer.append(wavExportBtn, hints);
    stage.appendChild(footer);

    // ==================== RIGHT ZONE: QUEUE & LIVE TUNER ====================
    const side = document.createElement('aside');
    side.className = 'ear-side-panel';

    const tabs = document.createElement('div');
    tabs.className = 'ear-side-tabs';
    for (const t of [
      { id: 'queue', label: `词单 (${studyState.queue.length})` },
      { id: 'tune', label: '实时调参' },
    ]) {
      const tb = document.createElement('button');
      tb.type = 'button';
      tb.className = `ear-side-tab${earState.sideTab === t.id ? ' active' : ''}`;
      tb.textContent = t.label;
      tb.addEventListener('click', () => {
        earState.sideTab = t.id;
        renderStudyWorkbench();
      });
      tabs.appendChild(tb);
    }
    side.appendChild(tabs);

    const prefetchEl = document.createElement('div');
    prefetchEl.style.fontSize = '11px';
    prefetchEl.style.color = 'var(--muted)';
    prefetchEl.style.marginBottom = '8px';
    prefetchEl.textContent = earState.prefetchedKeys.size > 0 ? `已预热 ${earState.prefetchedKeys.size} 词缓存` : '播放时自动后台预热下一词语音';
    side.appendChild(prefetchEl);

    if (earState.sideTab === 'queue') {
      const qList = document.createElement('div');
      qList.className = 'ear-queue-list';
      studyState.queue.forEach((qItem, idx) => {
        const qRec = qItem.rec || decodeRow(qItem.word);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `ear-queue-item${idx === studyState.index ? ' is-current' : ''}`;
        const left = document.createElement('div');
        left.style.minWidth = '0';
        const w = document.createElement('div');
        w.className = 'ear-queue-word';
        w.textContent = qItem.word;
        const g = document.createElement('div');
        g.className = 'ear-queue-gloss';
        g.textContent = briefMeaning(qRec);
        left.append(w, g);
        const num = document.createElement('span');
        num.className = 'ear-queue-idx';
        num.textContent = `#${idx + 1}`;
        btn.append(left, num);
        btn.addEventListener('click', () => {
          stopEarPlayback(false);
          studyState.index = idx;
          renderStudyWorkbench();
          startEarPlaybackAtCurrent();
        });
        qList.appendChild(btn);
      });
      side.appendChild(qList);
    } else {
      const tuner = document.createElement('div');
      tuner.style.display = 'flex';
      tuner.style.flexDirection = 'column';
      tuner.style.gap = '8px';
      const tunePatch = (patch, markCustom = true) => {
        saveExtEarConfig({ ...earState.config, ...patch, ...(markCustom ? { preset: 'custom' } : {}) });
        if (patch.sleepMinutes !== undefined) {
          earState.sleepEndAt = patch.sleepMinutes > 0 ? Date.now() + patch.sleepMinutes * 60_000 : 0;
          ensureEarSleepTicker();
        }
        renderStudyWorkbench();
      };
      tuner.append(
        createEarStepperCard('单词朗读', '0–5', cfg.wordCount, 0, 5, (v) => tunePatch({ wordCount: v })),
        createEarStepperCard('中文释义', '0–3', cfg.glossCount, 0, 3, (v) => tunePatch({ glossCount: v })),
        createEarStepperCard('英文例句', '0–3', cfg.exampleEnCount, 0, 3, (v) => tunePatch({ exampleEnCount: v })),
        createEarStepperCard('中文例句', '0–2', cfg.exampleZhCount, 0, 2, (v) => tunePatch({ exampleZhCount: v })),
      );
      const speedGroup = document.createElement('div');
      speedGroup.className = 'ear-opt-group';
      const sLbl = document.createElement('div');
      sLbl.className = 'ear-opt-label';
      sLbl.textContent = '实时语速';
      const sRow = document.createElement('div');
      sRow.className = 'ear-chip-row';
      for (const r of [0.75, 0.85, 1.0, 1.15, 1.3]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `ear-mini-chip${Math.abs(cfg.speakingRate - r) < 0.02 ? ' active' : ''}`;
        b.textContent = `${r}×`;
        b.addEventListener('click', () => tunePatch({ speakingRate: r }, false));
        sRow.appendChild(b);
      }
      speedGroup.append(sLbl, sRow);
      tuner.appendChild(speedGroup);

      const gapGroup = document.createElement('div');
      gapGroup.className = 'ear-opt-group';
      const gLbl = document.createElement('div');
      gLbl.className = 'ear-opt-label';
      gLbl.textContent = '思考留白 & 循环';
      const gRow = document.createElement('div');
      gRow.className = 'ear-chip-row';
      for (const ms of [0, 1000, 2000, 3000]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `ear-mini-chip${cfg.thinkGapMs === ms ? ' active' : ''}`;
        b.textContent = ms === 0 ? '无留白' : `${ms / 1000}s`;
        b.addEventListener('click', () => tunePatch({ thinkGapMs: ms }));
        gRow.appendChild(b);
      }
      const loopChip = document.createElement('button');
      loopChip.type = 'button';
      loopChip.className = `ear-mini-chip${cfg.loopMode === 'loop' ? ' active' : ''}`;
      loopChip.textContent = cfg.loopMode === 'loop' ? '循环：开' : '单轮';
      loopChip.addEventListener('click', () => tunePatch({ loopMode: cfg.loopMode === 'loop' ? 'once' : 'loop' }, false));
      gRow.appendChild(loopChip);
      gapGroup.append(gLbl, gRow);
      tuner.appendChild(gapGroup);

      const tip = document.createElement('div');
      tip.style.fontSize = '11.5px';
      tip.style.color = 'var(--muted)';
      tip.textContent = '调参立即生效，按 R 可按新节奏重听当前词。';
      tuner.appendChild(tip);
      side.appendChild(tuner);
    }

    layout.append(stage, side);
    card.appendChild(layout);

    earState.dom = {
      eqEl,
      statusTextEl,
      captionEl,
      thinkTrackEl,
      thinkFillEl,
      headwordEl,
      glossTextEl,
      exEnTextEl,
      exZhTextEl,
      spellTextEl,
      trackRows,
      playBtn,
      sleepEl,
      prefetchEl,
      noticeEl,
      exportBoxEl,
      exportTextEl,
      exportFillEl,
    };
    syncEarStageLiveDom();
  }

  function appendDetailsBack(card, item) {
    const rec = item.rec;
    const meanBox = document.createElement('div');
    meanBox.className = 'study-meaning-box';
    meanBox.textContent = rec.translation || rec.definition || '暂无中文释义';
    card.appendChild(meanBox);

    if (rec.etymologySummary || rec.etymologyMnemonic) {
      const etymBox = document.createElement('div');
      etymBox.className = 'study-etym-box';
      etymBox.textContent = [
        rec.etymologySummary ? `构词：${rec.etymologySummary}` : '',
        rec.etymologyMnemonic ? `助记：${rec.etymologyMnemonic}` : '',
      ]
        .filter(Boolean)
        .join(' ｜ ');
      card.appendChild(etymBox);
    }

    if (rec.examples && rec.examples[0]?.en) {
      const exBox = document.createElement('div');
      exBox.className = 'study-example-box';
      appendExampleSentenceItem(exBox, rec.examples[0], 'exam-ex-item', 'study-example-zh');
      card.appendChild(exBox);
    }
  }

  function appendSrsDeck(card, item) {
    const grid = document.createElement('div');
    grid.className = 'study-srs-grid';
    const currentCardState = item ? getProgress(studyState.bookId, item.word) : null;
    const preview =
      globalThis.LuminaCore?.fsrs?.previewFsrsSchedule
        ? globalThis.LuminaCore.fsrs.previewFsrsSchedule(currentCardState || {})
        : null;
    const buttons = [
      { grade: 'again', cls: 'again', label: '1 忘记', sub: preview ? `${preview.again.label} · 重练` : '10分钟后 · 重练' },
      { grade: 'hard', cls: 'hard', label: '2 模糊', sub: preview ? `${preview.hard.label}复习` : '1天后复习' },
      { grade: 'good', cls: 'good', label: '3 认识', sub: preview ? `${preview.good.label}复习` : '4天后复习' },
      { grade: 'easy', cls: 'easy', label: '4 太简单', sub: preview ? `已掌握 · ${preview.easy.label}` : '已掌握 · 15天后' },
    ];
    for (const b of buttons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `study-srs-btn ${b.cls}`;
      const m = document.createElement('span');
      m.className = 'srs-main';
      m.textContent = b.label;
      const s = document.createElement('span');
      s.className = 'srs-sub';
      s.textContent = b.sub;
      btn.append(m, s);
      btn.addEventListener('click', () => {
        void completeCurrentStudyCard(b.grade, b.grade === 'again');
      });
      grid.appendChild(btn);
    }
    card.appendChild(grid);
  }

  function renderStudyCard(card) {
    const item = studyState.queue[studyState.index];
    if (!item) return;
    const rec = item.rec;

    // Meta line
    const meta = document.createElement('div');
    meta.className = 'study-card-meta';
    const leftMeta = document.createElement('span');
    leftMeta.textContent = `第 ${studyState.index + 1} / ${studyState.queue.length} 词${item.chapter ? ` · ${item.chapter}` : ''}`;
    meta.appendChild(leftMeta);
    if (item.isRetry) {
      const retrySpan = document.createElement('span');
      retrySpan.className = 'study-retry-tag';
      retrySpan.textContent = '错词回炉巩固';
      meta.appendChild(retrySpan);
    }
    card.appendChild(meta);

    // MODE 1: Flashcard
    if (studyState.mode === 'flashcard') {
      const hw = document.createElement('h2');
      hw.className = 'study-headword';
      hw.textContent = rec.word;
      card.appendChild(hw);

      const ipaRow = document.createElement('div');
      ipaRow.className = 'study-ipa-row';
      const audioBtn = document.createElement('button');
      audioBtn.type = 'button';
      audioBtn.className = 'study-audio-btn';
      audioBtn.textContent = rec.phonetic ? `🔊 ${rec.phonetic} (R)` : '🔊 朗读发音 (R)';
      audioBtn.addEventListener('click', () => speakWord(rec.word));
      ipaRow.appendChild(audioBtn);
      card.appendChild(ipaRow);

      if (!studyState.flipped) {
        const flipWrap = document.createElement('div');
        flipWrap.className = 'study-action-row';
        flipWrap.style.marginTop = '32px';
        const flipBtn = document.createElement('button');
        flipBtn.type = 'button';
        flipBtn.className = 'lg-btn-primary';
        flipBtn.style.height = '44px';
        flipBtn.style.padding = '0 28px';
        flipBtn.textContent = '翻面查看释义、词根与例句（Space）';
        flipBtn.addEventListener('click', () => {
          studyState.flipped = true;
          renderStudyWorkbench();
        });
        flipWrap.appendChild(flipBtn);
        card.appendChild(flipWrap);
      } else {
        appendDetailsBack(card, item);
        appendSrsDeck(card, item);
      }
      return;
    }

    // MODE 2: 4-Choice Quick Quiz
    if (studyState.mode === 'quiz') {
      if (!studyState.quizOptions || studyState.quizOptions.length === 0) {
        studyState.quizOptions = buildQuizOptionsForItem(item, studyState.queue);
      }
      const hw = document.createElement('h2');
      hw.className = 'study-headword';
      hw.textContent = rec.word;
      card.appendChild(hw);

      const ipaRow = document.createElement('div');
      ipaRow.className = 'study-ipa-row';
      const audioBtn = document.createElement('button');
      audioBtn.type = 'button';
      audioBtn.className = 'study-audio-btn';
      audioBtn.textContent = rec.phonetic ? `🔊 ${rec.phonetic} (R)` : '🔊 重播发音 (R)';
      audioBtn.addEventListener('click', () => speakWord(rec.word));
      ipaRow.appendChild(audioBtn);
      card.appendChild(ipaRow);

      const list = document.createElement('div');
      list.className = 'study-quiz-list';
      const answered = studyState.quizPickedIdx >= 0;
      studyState.quizOptions.forEach((opt, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'study-quiz-opt';
        btn.disabled = answered;
        if (answered) {
          if (opt.correct) btn.classList.add('is-correct');
          else if (idx === studyState.quizPickedIdx) btn.classList.add('is-wrong');
        }
        const keyBadge = document.createElement('span');
        keyBadge.className = 'study-quiz-key';
        keyBadge.textContent = String(idx + 1);
        const textSpan = document.createElement('span');
        textSpan.textContent = opt.meaning;
        btn.append(keyBadge, textSpan);
        btn.addEventListener('click', () => {
          if (studyState.quizPickedIdx >= 0) return;
          studyState.quizPickedIdx = idx;
          renderStudyWorkbench();
        });
        list.appendChild(btn);
      });
      card.appendChild(list);

      if (answered) {
        const picked = studyState.quizOptions[studyState.quizPickedIdx];
        const isCorrect = Boolean(picked?.correct);
        const fb = document.createElement('div');
        fb.className = `study-feedback ${isCorrect ? 'ok' : 'bad'}`;
        fb.textContent = isCorrect ? '回答正确！按 Enter 进入下一词' : '回答有误，已加入本轮错词回炉巩固';
        card.appendChild(fb);

        if (rec.etymologyMnemonic || rec.etymologySummary) {
          const etymBox = document.createElement('div');
          etymBox.className = 'study-etym-box';
          etymBox.textContent = [rec.etymologySummary, rec.etymologyMnemonic].filter(Boolean).join(' ｜ ');
          card.appendChild(etymBox);
        }

        const actRow = document.createElement('div');
        actRow.className = 'study-action-row';
        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'lg-btn-primary';
        nextBtn.textContent = isCorrect ? '下一词 (Enter)' : '记住了，继续 (Enter)';
        nextBtn.addEventListener('click', () => {
          void completeCurrentStudyCard(isCorrect ? 'good' : 'again', !isCorrect);
        });
        actRow.appendChild(nextBtn);
        card.appendChild(actRow);
      }
      return;
    }

    // MODE 3: Audio Spelling Dictation
    if (studyState.mode === 'spelling') {
      const ipaRow = document.createElement('div');
      ipaRow.className = 'study-ipa-row';
      const audioBtn = document.createElement('button');
      audioBtn.type = 'button';
      audioBtn.className = 'study-audio-btn';
      audioBtn.textContent = rec.phonetic ? `🔊 听发音拼写 ${rec.phonetic} (R)` : '🔊 重播发音 (R)';
      audioBtn.addEventListener('click', () => speakWord(rec.word));
      ipaRow.appendChild(audioBtn);
      card.appendChild(ipaRow);

      const meanBox = document.createElement('div');
      meanBox.className = 'study-meaning-box';
      meanBox.style.textAlign = 'center';
      meanBox.textContent = briefMeaning(rec);
      card.appendChild(meanBox);

      const target = rec.word;
      const typed = studyState.spellInput;
      const slots = document.createElement('div');
      slots.className = 'study-slots';
      for (let i = 0; i < target.length; i++) {
        const ch = target[i];
        const slot = document.createElement('span');
        slot.className = 'study-slot';
        if (ch === ' ' || ch === '-') {
          slot.textContent = ch;
        } else if (i < typed.length) {
          slot.textContent = typed[i];
          if (typed[i].toLowerCase() === ch.toLowerCase()) slot.classList.add('ok');
          else slot.classList.add('bad');
        } else if (i < studyState.spellHintLen) {
          slot.textContent = ch;
          slot.classList.add('hint');
        } else {
          slot.textContent = '';
        }
        slots.appendChild(slot);
      }
      card.appendChild(slots);

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'study-spell-input';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.placeholder = '输入英文单词拼写，按 Tab 获取字母提示，Enter 提交…';
      input.value = studyState.spellInput;
      input.disabled = studyState.spellChecked;
      input.addEventListener('input', () => {
        studyState.spellInput = input.value;
        // Update slots live without losing input focus
        const slotNodes = slots.querySelectorAll('.study-slot');
        for (let i = 0; i < target.length; i++) {
          const s = slotNodes[i];
          if (!s) continue;
          const ch = target[i];
          s.className = 'study-slot';
          if (ch === ' ' || ch === '-') {
            s.textContent = ch;
          } else if (i < studyState.spellInput.length) {
            s.textContent = studyState.spellInput[i];
            s.classList.add(studyState.spellInput[i].toLowerCase() === ch.toLowerCase() ? 'ok' : 'bad');
          } else if (i < studyState.spellHintLen) {
            s.textContent = ch;
            s.classList.add('hint');
          } else {
            s.textContent = '';
          }
        }
      });
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Tab') {
          ev.preventDefault();
          studyState.spellHintLen = Math.min(target.length, Math.max(studyState.spellHintLen, studyState.spellInput.length) + 1);
          renderStudyWorkbench();
        } else if (ev.key === 'Enter') {
          ev.preventDefault();
          if (!studyState.spellChecked) {
            studyState.spellChecked = true;
            studyState.spellOk = studyState.spellInput.trim().toLowerCase() === target.trim().toLowerCase();
            renderStudyWorkbench();
          }
        }
      });
      card.appendChild(input);
      if (!studyState.spellChecked) {
        setTimeout(() => input.focus(), 10);
      }

      const actRow = document.createElement('div');
      actRow.className = 'study-action-row';
      if (!studyState.spellChecked) {
        const hintBtn = document.createElement('button');
        hintBtn.type = 'button';
        hintBtn.className = 'lg-btn-glass';
        hintBtn.textContent = '提示下个字母 (Tab)';
        hintBtn.addEventListener('click', () => {
          studyState.spellHintLen = Math.min(target.length, Math.max(studyState.spellHintLen, studyState.spellInput.length) + 1);
          renderStudyWorkbench();
        });
        const checkBtn = document.createElement('button');
        checkBtn.type = 'button';
        checkBtn.className = 'lg-btn-primary';
        checkBtn.textContent = '提交检查 (Enter)';
        checkBtn.addEventListener('click', () => {
          studyState.spellChecked = true;
          studyState.spellOk = studyState.spellInput.trim().toLowerCase() === target.trim().toLowerCase();
          renderStudyWorkbench();
        });
        actRow.append(hintBtn, checkBtn);
      } else {
        const fb = document.createElement('div');
        fb.className = `study-feedback ${studyState.spellOk ? 'ok' : 'bad'}`;
        fb.style.width = '100%';
        fb.textContent = studyState.spellOk
          ? `拼写完全正确：${target}`
          : `正确拼写为：${target}（已加入本轮错词回炉巩固）`;
        card.appendChild(fb);
        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'lg-btn-primary';
        nextBtn.textContent = '下一词 (Enter)';
        nextBtn.addEventListener('click', () => {
          void completeCurrentStudyCard(studyState.spellOk ? 'good' : 'again', !studyState.spellOk);
        });
        actRow.appendChild(nextBtn);
      }
      card.appendChild(actRow);
      return;
    }

    // MODE 4: Cloze Context Recall
    const cloze = getClozeSentence(rec);
    const exBox = document.createElement('div');
    exBox.className = 'study-example-box';
    exBox.style.fontSize = '16px';
    const clozeEnRow = document.createElement('div');
    clozeEnRow.className = 'exam-ex-row';
    const enDiv = document.createElement('div');
    enDiv.className = 'exam-ex-text';
    enDiv.textContent = studyState.spellChecked ? cloze.en : maskWordInCloze(cloze.en, rec.word);
    clozeEnRow.appendChild(enDiv);
    if (studyState.spellChecked && cloze.en) {
      clozeEnRow.appendChild(createTtsSpeakerButton(cloze.en, 'en-US', '朗读完整英文例句'));
    }
    exBox.appendChild(clozeEnRow);
    if ((studyState.clozeShowZh || studyState.spellChecked) && cloze.zh) {
      const clozeZhRow = document.createElement('div');
      clozeZhRow.className = 'exam-ex-row';
      const zhDiv = document.createElement('div');
      zhDiv.className = 'exam-ex-text study-example-zh';
      zhDiv.textContent = cloze.zh;
      clozeZhRow.append(zhDiv, createTtsSpeakerButton(cloze.zh, 'zh-CN', '朗读中文例句'));
      exBox.appendChild(clozeZhRow);
    }
    card.appendChild(exBox);

    const hintRow = document.createElement('div');
    hintRow.className = 'study-action-row';
    const zhToggle = document.createElement('button');
    zhToggle.type = 'button';
    zhToggle.className = 'lg-btn-glass compact-btn';
    zhToggle.textContent = studyState.clozeShowZh ? '隐藏中文提示' : '显示中文提示';
    zhToggle.addEventListener('click', () => {
      studyState.clozeShowZh = !studyState.clozeShowZh;
      renderStudyWorkbench();
    });
    const letterHintBtn = document.createElement('button');
    letterHintBtn.type = 'button';
    letterHintBtn.className = 'lg-btn-glass compact-btn';
    letterHintBtn.textContent = `首字母提示：${rec.word.slice(0, Math.max(1, studyState.spellHintLen || 1))}…`;
    letterHintBtn.addEventListener('click', () => {
      studyState.spellHintLen = Math.min(rec.word.length, (studyState.spellHintLen || 1) + 1);
      renderStudyWorkbench();
    });
    const speakBtn = document.createElement('button');
    speakBtn.type = 'button';
    speakBtn.className = 'lg-btn-glass compact-btn';
    speakBtn.textContent = '🔊 听目标词 (R)';
    speakBtn.addEventListener('click', () => speakWord(rec.word));
    hintRow.append(zhToggle, letterHintBtn, speakBtn);
    card.appendChild(hintRow);

    const clozeInput = document.createElement('input');
    clozeInput.type = 'text';
    clozeInput.className = 'study-spell-input';
    clozeInput.style.marginTop = '16px';
    clozeInput.autocomplete = 'off';
    clozeInput.spellcheck = false;
    clozeInput.placeholder = '填入语境中缺失的目标单词…';
    clozeInput.value = studyState.spellInput;
    clozeInput.disabled = studyState.spellChecked;
    clozeInput.addEventListener('input', () => {
      studyState.spellInput = clozeInput.value;
    });
    clozeInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !studyState.spellChecked) {
        ev.preventDefault();
        studyState.spellChecked = true;
        studyState.spellOk = studyState.spellInput.trim().toLowerCase() === rec.word.trim().toLowerCase();
        renderStudyWorkbench();
      }
    });
    card.appendChild(clozeInput);
    if (!studyState.spellChecked) {
      setTimeout(() => clozeInput.focus(), 10);
    }

    const actRow = document.createElement('div');
    actRow.className = 'study-action-row';
    if (!studyState.spellChecked) {
      const checkBtn = document.createElement('button');
      checkBtn.type = 'button';
      checkBtn.className = 'lg-btn-primary';
      checkBtn.textContent = '核对答案 (Enter)';
      checkBtn.addEventListener('click', () => {
        studyState.spellChecked = true;
        studyState.spellOk = studyState.spellInput.trim().toLowerCase() === rec.word.trim().toLowerCase();
        renderStudyWorkbench();
      });
      actRow.appendChild(checkBtn);
    } else {
      const fb = document.createElement('div');
      fb.className = `study-feedback ${studyState.spellOk ? 'ok' : 'bad'}`;
      fb.style.width = '100%';
      fb.textContent = studyState.spellOk
        ? `填写正确：${rec.word}`
        : `目标词为：${rec.word}（已加入本轮错词回炉巩固）`;
      card.appendChild(fb);
      appendDetailsBack(card, item);
      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'lg-btn-primary';
      nextBtn.textContent = '继续下一词 (Enter)';
      nextBtn.addEventListener('click', () => {
        void completeCurrentStudyCard(studyState.spellOk ? 'good' : 'again', !studyState.spellOk);
      });
      actRow.appendChild(nextBtn);
    }
    card.appendChild(actRow);
  }

  function renderStudySummary(card) {
    const title = document.createElement('h2');
    title.className = 'study-setup-title';
    title.style.textAlign = 'center';
    title.textContent = '本组专注背词已完成';
    const sub = document.createElement('p');
    sub.className = 'study-setup-sub';
    sub.style.textAlign = 'center';
    sub.textContent = `${findBook(studyState.bookId)?.name || '词书'} · 记忆曲线复习计划已同步更新`;
    card.append(title, sub);

    const acc =
      studyState.completedUnique > 0
        ? Math.round((studyState.firstTryCorrect / studyState.completedUnique) * 100)
        : 100;

    const kpiGrid = document.createElement('div');
    kpiGrid.className = 'study-kpi-grid';
    const kpis = [
      { val: String(studyState.completedUnique), label: '本组完成词数' },
      { val: `${acc}%`, label: '首次正确率' },
      { val: `${studyStats.completedToday}/${studyStats.dailyGoal}`, label: '今日目标进度' },
      { val: `${studyStats.streakDays} 天`, label: '连续学习天数' },
    ];
    for (const k of kpis) {
      const box = document.createElement('div');
      box.className = 'study-kpi';
      const v = document.createElement('div');
      v.className = 'study-kpi-val';
      v.textContent = k.val;
      const l = document.createElement('div');
      l.className = 'study-kpi-label';
      l.textContent = k.label;
      box.append(v, l);
      kpiGrid.appendChild(box);
    }
    card.appendChild(kpiGrid);

    if (studyState.mistakes.length > 0) {
      const mLabel = document.createElement('div');
      mLabel.className = 'study-field-label';
      mLabel.textContent = `本组重点错词回顾（${studyState.mistakes.length} 词）`;
      card.appendChild(mLabel);

      const mList = document.createElement('div');
      mList.className = 'study-mistake-list';
      for (const m of studyState.mistakes) {
        const row = document.createElement('div');
        row.className = 'study-mistake-item';
        const left = document.createElement('div');
        const strong = document.createElement('strong');
        strong.textContent = m.word;
        const gloss = document.createElement('span');
        gloss.style.marginLeft = '10px';
        gloss.style.color = 'var(--text-soft)';
        gloss.textContent = briefMeaning(m.rec);
        left.append(strong, gloss);

        const spk = document.createElement('button');
        spk.type = 'button';
        spk.className = 'quiet-action';
        spk.textContent = '发音';
        spk.addEventListener('click', () => speakWord(m.word));
        row.append(left, spk);
        mList.appendChild(row);
      }
      card.appendChild(mList);
    }

    const actRow = document.createElement('div');
    actRow.className = 'study-action-row';
    actRow.style.marginTop = '22px';

    const nextBatchBtn = document.createElement('button');
    nextBatchBtn.type = 'button';
    nextBatchBtn.className = 'lg-btn-primary';
    nextBatchBtn.textContent = '继续背下一组';
    nextBatchBtn.addEventListener('click', startStudySession);

    const reconfigBtn = document.createElement('button');
    reconfigBtn.type = 'button';
    reconfigBtn.className = 'lg-btn-glass';
    reconfigBtn.textContent = '调整范围与词量';
    reconfigBtn.addEventListener('click', () => {
      studyState.phase = 'setup';
      renderStudyWorkbench();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'lg-btn-glass';
    closeBtn.textContent = '返回单词本';
    closeBtn.addEventListener('click', closeStudyWorkbench);

    actRow.append(nextBatchBtn, reconfigBtn, closeBtn);
    card.appendChild(actRow);
  }

  function renderStudyWorkbench() {
    if (!studyOverlay || !studyStage) return;
    studyOverlay.classList.toggle('open', studyState.open);
    if (!studyState.open) return;

    const book = findBook(studyState.bookId);
    if (studyBookLabel) {
      studyBookLabel.textContent = book ? book.name : '专注背词工作台';
    }
    syncDailyStatsHeader();

    const isStudying = studyState.phase === 'studying';
    if (studyModeDeck) studyModeDeck.hidden = !isStudying;
    if (studyConfigBtn) studyConfigBtn.hidden = !isStudying;

    if (studyModeDeck) {
      for (const tab of studyModeDeck.querySelectorAll('.study-mode-tab')) {
        tab.classList.toggle('active', tab.dataset.smode === studyState.mode);
      }
    }

    if (studyProgressFill) {
      const pct =
        studyState.phase === 'summary'
          ? 100
          : isStudying && studyState.queue.length > 0
            ? Math.round(((studyState.index + 1) / studyState.queue.length) * 100)
            : 0;
      studyProgressFill.style.width = `${pct}%`;
    }

    studyStage.textContent = '';
    const card = document.createElement('div');
    card.className = 'study-card';

    if (studyState.phase === 'setup') {
      if (studyState.mode === 'ear') card.classList.add('is-ear-wide');
      renderStudySetup(card);
    } else if (studyState.phase === 'studying') {
      if (studyState.mode === 'ear') {
        renderEarTrainingStage(card);
      } else {
        renderStudyCard(card);
      }
    } else {
      renderStudySummary(card);
    }

    studyStage.appendChild(card);
    syncExamFloatDock();
  }

  function openStudyWorkbench(bookIdOverride, modeOverride, selectedWordsOverride) {
    stopEarPlayback(true);
    studyState.bookId = bookIdOverride || prefs.activeBookId || 'my-favorites';
    studyState.chapter = studyState.bookId === prefs.activeBookId ? bookChapter : 'all';
    if (modeOverride) {
      studyState.mode = modeOverride;
    }
    if (Array.isArray(selectedWordsOverride) && selectedWordsOverride.length > 0) {
      earState.sourceMode = 'custom';
      earState.customSelected = new Set(selectedWordsOverride.map((w) => String(w || '').toLowerCase()).filter(Boolean));
    } else if (modeOverride === 'ear') {
      earState.sourceMode = 'scope';
    }
    studyState.phase = 'setup';
    studyState.open = true;
    renderStudyWorkbench();
  }

  function closeStudyWorkbench() {
    stopEarPlayback(true);
    earState.exportAbort?.abort();
    stopLocalWordAudio();
    studyState.open = false;
    renderStudyWorkbench();
    syncExamFloatDock();
  }

  window.__luminaOpenStudyWorkbench = openStudyWorkbench;

  // Mode switcher inside top bar
  if (studyModeDeck) {
    studyModeDeck.addEventListener('click', (e) => {
      const btn = e.target.closest('.study-mode-tab');
      if (!btn || !btn.dataset.smode) return;
      const nextMode = btn.dataset.smode;
      if (studyState.mode === 'ear' && nextMode !== 'ear') {
        stopEarPlayback(true);
      }
      studyState.mode = nextMode;
      if (nextMode === 'ear') {
        earState.roundNum = 1;
        earState.sleepEndAt = earState.config.sleepMinutes > 0 ? Date.now() + earState.config.sleepMinutes * 60_000 : 0;
        ensureEarSleepTicker();
        renderStudyWorkbench();
        startEarPlaybackAtCurrent();
      } else {
        prepareCardState();
        renderStudyWorkbench();
      }
    });
  }

  studyConfigBtn?.addEventListener('click', () => {
    stopEarPlayback(true);
    studyState.phase = 'setup';
    renderStudyWorkbench();
  });

  studyCloseBtn?.addEventListener('click', closeStudyWorkbench);

  // Global keyboard shortcuts for Study Workbench
  document.addEventListener('keydown', (e) => {
    if (!studyState.open) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (e.target && e.target.tagName) || '';
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    if (e.key === 'Escape') {
      e.preventDefault();
      closeStudyWorkbench();
      return;
    }

    if (studyState.phase !== 'studying') return;

    // Dedicated Ear-Training Hotkeys
    if (studyState.mode === 'ear' && !isTyping) {
      if (e.key === ' ') {
        e.preventDefault();
        if (earState.playing) stopEarPlayback(false);
        else startEarPlaybackAtCurrent();
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        earJumpWord(-1);
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        earJumpWord(1);
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        startEarPlaybackAtCurrent();
        return;
      }
      if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        void earMarkCurrentMastered();
        return;
      }
      if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        saveExtEarConfig({ ...earState.config, blindMask: !earState.config.blindMask });
        renderStudyWorkbench();
        return;
      }
      return;
    }

    const item = studyState.queue[studyState.index];
    if (!item) return;

    if (!isTyping && (e.key === 'r' || e.key === 'R')) {
      e.preventDefault();
      speakWord(item.word);
      return;
    }

    if (studyState.mode === 'flashcard' && !isTyping) {
      if (!studyState.flipped && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        studyState.flipped = true;
        renderStudyWorkbench();
      } else if (studyState.flipped && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        const map = { '1': 'again', '2': 'hard', '3': 'good', '4': 'easy' };
        const g = map[e.key];
        void completeCurrentStudyCard(g, g === 'again');
      }
      return;
    }

    if (studyState.mode === 'quiz' && !isTyping) {
      if (studyState.quizPickedIdx < 0 && ['1', '2', '3', '4'].includes(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx >= 0 && idx < studyState.quizOptions.length) {
          e.preventDefault();
          studyState.quizPickedIdx = idx;
          renderStudyWorkbench();
        }
      } else if (studyState.quizPickedIdx >= 0 && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        const ok = Boolean(studyState.quizOptions[studyState.quizPickedIdx]?.correct);
        void completeCurrentStudyCard(ok ? 'good' : 'again', !ok);
      }
      return;
    }

    if ((studyState.mode === 'spelling' || studyState.mode === 'cloze') && studyState.spellChecked && e.key === 'Enter') {
      e.preventDefault();
      void completeCurrentStudyCard(studyState.spellOk ? 'good' : 'again', !studyState.spellOk);
    }
  });

  function exportExamBookCsv() {
    const book = findBook(prefs.activeBookId);
    if (!book || book.isPersonal) return;
    const esc = (v) => `"${String(v || '').replace(/"/g, '""')}"`;
    const lines = ['Word,Phonetic,Translation,Chapter,Tags'];
    for (const item of book.words) {
      const w = Array.isArray(item) ? item[0] : item;
      const ch = Array.isArray(item) ? item[1] || '' : '';
      const rec = decodeRow(w);
      lines.push([esc(rec.word), esc(rec.phonetic), esc(rec.translation), esc(ch), esc(rec.tag)].join(','));
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lumina-${book.id}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  // Wire UI listeners
  shelfToggleBtn.addEventListener('click', () => {
    prefs.folded.shelf = !prefs.folded.shelf;
    savePrefs();
    applyFoldUI();
  });

  dictToggleBtn.addEventListener('click', () => {
    prefs.folded.dict = !prefs.folded.dict;
    savePrefs();
    applyFoldUI();
  });

  examBookToggleBtn.addEventListener('click', () => {
    prefs.folded.list = !prefs.folded.list;
    savePrefs();
    applyFoldUI();
  });

  let dictTimer = null;
  dictSearchInput.addEventListener('input', () => {
    if (dictTimer) clearTimeout(dictTimer);
    dictTimer = setTimeout(() => runOfflineDictSearch(dictSearchInput.value), 120);
  });

  examFilterTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn || !btn.dataset.bfilter) return;
    bookFilter = btn.dataset.bfilter;
    bookPage = 1;
    renderActiveBookView();
  });

  examChapterSelect.addEventListener('change', () => {
    bookChapter = examChapterSelect.value || 'all';
    bookPage = 1;
    renderActiveBookView();
  });

  let searchTimer = null;
  examSearchInput.addEventListener('input', () => {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      bookSearch = examSearchInput.value;
      bookPage = 1;
      renderActiveBookView();
    }, 150);
  });

  const newBookRow = document.getElementById('newCustomBookRow');
  const newBookInput = document.getElementById('newCustomBookInput');
  const newBookDefaultCheck = document.getElementById('newCustomBookDefaultCheck');
  const confirmNewBookBtn = document.getElementById('confirmCustomBookBtn');
  const cancelNewBookBtn = document.getElementById('cancelCustomBookBtn');

  function commitNewCustomBook() {
    const name = String(newBookInput?.value || '').trim().slice(0, 40);
    if (!name) return;
    const setAsDefault = Boolean(newBookDefaultCheck?.checked);
    const id = `custom-${Date.now()}`;
    customBooks.push({
      id,
      name,
      category: 'custom',
      description: '自定义离线词书（支持划词收藏与离线词典一键添加词条）',
      isCustom: true,
      words: [],
    });
    saveCustomBooks();
    if (newBookInput) newBookInput.value = '';
    if (newBookDefaultCheck) newBookDefaultCheck.checked = false;
    if (newBookRow) newBookRow.hidden = true;
    prefs.activeBookId = id;
    prefs.activeCategory = 'all';
    if (setAsDefault) {
      prefs.defaultFavoriteBookId = id;
    }
    savePrefs();
    renderCategoryTabs();
    renderBookShelf();
    renderActiveBookView();
    showWhisper(
      setAsDefault
        ? `· 已创建自定义词本「${name}」并设为默认收藏词本`
        : `· 已创建自定义词本「${name}」，点击卡片上的「设为默认」可设为默认收藏`,
    );
  }

  newBookBtn.addEventListener('click', () => {
    if (prefs.folded.shelf) {
      prefs.folded.shelf = false;
      savePrefs();
      applyFoldUI();
    }
    if (newBookRow) {
      newBookRow.hidden = !newBookRow.hidden;
      if (!newBookRow.hidden) {
        if (newBookInput) newBookInput.focus();
      }
    }
  });
  confirmNewBookBtn?.addEventListener('click', commitNewCustomBook);
  cancelNewBookBtn?.addEventListener('click', () => {
    if (newBookRow) newBookRow.hidden = true;
    if (newBookInput) newBookInput.value = '';
    if (newBookDefaultCheck) newBookDefaultCheck.checked = false;
  });
  newBookInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitNewCustomBook();
    } else if (e.key === 'Escape' && newBookRow) {
      newBookRow.hidden = true;
    }
  });

  examDeleteBookBtn.addEventListener('click', () => {
    const book = findBook(prefs.activeBookId);
    if (!book || !book.isCustom) return;
    const wasDefault = prefs.defaultFavoriteBookId === book.id;
    customBooks = customBooks.filter((b) => b.id !== book.id);
    saveCustomBooks();
    prefs.activeBookId = 'my-favorites';
    if (wasDefault) {
      prefs.defaultFavoriteBookId = 'my-favorites';
    }
    savePrefs();
    renderBookShelf();
    renderActiveBookView();
    showWhisper(
      wasDefault
        ? `· 已删除自定义词本「${book.name}」，默认收藏已自动恢复为「我的生词本」`
        : `· 已删除自定义词本「${book.name}」`,
    );
  });

  examReviewBtn.addEventListener('click', () => openStudyWorkbench(prefs.activeBookId));
  examEarBtn?.addEventListener('click', () => {
    const picked = selectedExamWords.size > 0 ? Array.from(selectedExamWords) : undefined;
    openStudyWorkbench(prefs.activeBookId, 'ear', picked);
  });
  earFloatStartBtn?.addEventListener('click', () => {
    const picked = Array.from(selectedExamWords);
    openStudyWorkbench(prefs.activeBookId, 'ear', picked);
  });
  earFloatClearBtn?.addEventListener('click', () => {
    selectedExamWords.clear();
    lastExamSelectIdx = -1;
    renderActiveBookView();
  });
  examExportCsvBtn.addEventListener('click', exportExamBookCsv);

  // Boot offline library
  async function bootOfflineLibrary() {
    try {
      const stored = await chrome.storage.local.get([
        PREFS_KEY,
        CUSTOM_BOOKS_KEY,
        PRESET_OVERRIDES_KEY,
        BOOK_PROGRESS_KEY,
        STUDY_STATS_KEY,
      ]);
      if (stored?.[PREFS_KEY] && typeof stored[PREFS_KEY] === 'object') {
        prefs = {
          ...DEFAULT_PREFS,
          ...stored[PREFS_KEY],
          folded: { ...DEFAULT_PREFS.folded, ...(stored[PREFS_KEY].folded || {}) },
        };
      }
      if (Array.isArray(stored?.[CUSTOM_BOOKS_KEY])) customBooks = stored[CUSTOM_BOOKS_KEY];
      if (stored?.[PRESET_OVERRIDES_KEY] && typeof stored[PRESET_OVERRIDES_KEY] === 'object') {
        presetBookOverrides = stored[PRESET_OVERRIDES_KEY];
      }
      if (stored?.[BOOK_PROGRESS_KEY] && typeof stored[BOOK_PROGRESS_KEY] === 'object') {
        bookProgress = stored[BOOK_PROGRESS_KEY];
        // Unify legacy book-prefixed progress into cross-wordbook wordMemoryMap (highest mastery wins)
        const mergeMem = globalThis.LuminaCore?.fsrs?.mergeMemorySnapshots;
        for (const [k, v] of Object.entries(bookProgress)) {
          if (!v || typeof v !== 'object') continue;
          const idx = k.indexOf(':');
          const word = normalizeMemKey(idx >= 0 ? k.slice(idx + 1) : k);
          if (!word) continue;
          const existing = wordMemoryMap.get(word);
          wordMemoryMap.set(word, existing && mergeMem ? mergeMem(existing, v) : { ...v, word });
        }
      }
      if (globalThis.LuminaCore?.db?.getAllWordMemory) {
        try {
          const idbMemories = await globalThis.LuminaCore.db.getAllWordMemory();
          const mergeMem = globalThis.LuminaCore?.fsrs?.mergeMemorySnapshots;
          for (const m of idbMemories) {
            const word = normalizeMemKey(m?.word);
            if (!word) continue;
            const existing = wordMemoryMap.get(word);
            wordMemoryMap.set(word, existing && mergeMem ? mergeMem(existing, m) : m);
          }
        } catch {
          // ignore
        }
      }
      if (stored?.[STUDY_STATS_KEY] && typeof stored[STUDY_STATS_KEY] === 'object') {
        const s = stored[STUDY_STATS_KEY];
        const today = todayKey();
        studyStats = {
          date: today,
          completedToday: s.date === today ? Number(s.completedToday || 0) : 0,
          dailyGoal: Number(s.dailyGoal || 20),
          streakDays: Number(s.streakDays || 0),
          lastActiveDate: String(s.lastActiveDate || ''),
        };
      }
    } catch {
      // ignore
    }

    syncDailyStatsHeader();
    applyFoldUI();

    async function loadOfflineDictFromShards() {
      const dbCore = globalThis.LuminaCore?.db;
      const defaultKeys = [
        'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm',
        'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z', 'other',
      ];
      let shardKeys = defaultKeys;
      try {
        const mRes = await fetch(chrome.runtime.getURL('data/shards/manifest.json'));
        if (mRes.ok) {
          const m = await mRes.json();
          if (m?.shards && typeof m.shards === 'object') {
            shardKeys = Object.keys(m.shards);
          }
        }
      } catch {
        // use defaultKeys
      }

      const mergedDict = {};
      const mergedLemmas = {};
      const CONCURRENCY = 6;
      for (let i = 0; i < shardKeys.length; i += CONCURRENCY) {
        const batch = shardKeys.slice(i, i + CONCURRENCY);
        const shards = await Promise.all(
          batch.map(async (sk) => {
            try {
              const gzRes = await fetch(chrome.runtime.getURL(`data/shards/${sk}.json.gz`));
              if (gzRes.ok && dbCore?.decompressGzipJson) {
                return await dbCore.decompressGzipJson(gzRes);
              }
            } catch {
              // fallback below
            }
            try {
              const res = await fetch(chrome.runtime.getURL(`data/shards/${sk}.json`));
              if (res.ok) return await res.json();
            } catch {
              // ignore
            }
            return null;
          }),
        );
        for (const shard of shards) {
          if (!shard || !shard.words) continue;
          Object.assign(mergedDict, shard.words);
          if (dbCore?.expandExchangeLemmas) {
            Object.assign(mergedLemmas, dbCore.expandExchangeLemmas(shard.words, shard.lemmas));
          } else if (shard.lemmas) {
            Object.assign(mergedLemmas, shard.lemmas);
          }
        }
      }
      return { dict: mergedDict, lemmas: mergedLemmas };
    }

    try {
      const dbCore = globalThis.LuminaCore?.db;
      const [booksRes, idbSnapshot] = await Promise.all([
        fetch(chrome.runtime.getURL('data/wordbooks.json')),
        dbCore?.loadAllDictFromIdb ? dbCore.loadAllDictFromIdb() : Promise.resolve(null),
      ]);
      const dictBundle = idbSnapshot || (await loadOfflineDictFromShards());
      if (booksRes.ok && dictBundle && Object.keys(dictBundle.dict).length > 0) {
        const booksData = await booksRes.json();
        const rawBooks = Array.isArray(booksData?.books) ? booksData.books : [];
        presetBooks = rawBooks.map((b) => {
          const expanded = dbCore?.expandWordbookWords
            ? dbCore.expandWordbookWords(b).map((e) => (e.chapter ? [e.word, e.chapter] : e.word))
            : Array.isArray(b.words)
              ? b.words
              : [];
          return {
            id: b.id,
            name: b.name,
            category: b.category,
            description: b.description || '',
            isPreset: true,
            baseWords: expanded,
            words: expanded,
          };
        });
        offlineDict = dictBundle.dict || {};
        offlineLemmas = dictBundle.lemmas || {};
        dictKeys = Object.keys(offlineDict).sort();
        applyAllPresetOverrides();
        loaded = true;
        if (shelfMetaEl) {
          shelfMetaEl.textContent = `离线词库已就绪 · ${presetBooks.length} 本预置词书 · ${dictKeys.length.toLocaleString()} 词 ECDICT 词典`;
        }
      }
    } catch {
      if (shelfMetaEl) shelfMetaEl.textContent = '仅使用个人生词本（未检测到离线词库包）';
    }

    renderCategoryTabs();
    renderBookShelf();
    renderActiveBookView();

    const params = new URLSearchParams(window.location.search);
    const initialWord = params.get('word');
    if (initialWord) {
      jumpToWordInWordbook(initialWord);
    }
  }

  function jumpToWordInWordbook(rawWord) {
    const clean = String(rawWord || '').trim();
    if (!clean) return;
    if (prefs.folded.dict) {
      prefs.folded.dict = false;
      savePrefs();
      applyFoldUI();
    }
    if (dictSearchInput) {
      dictSearchInput.value = clean;
    }
    runOfflineDictSearch(clean);
    if (dictSection && typeof dictSection.scrollIntoView === 'function') {
      dictSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  window.addEventListener('lumina:jump-wordbook', (ev) => {
    const word = ev?.detail?.word;
    if (word) jumpToWordInWordbook(word);
  });

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      let shouldRefreshShelf = false;
      let shouldRefreshActive = false;
      if (changes[CUSTOM_BOOKS_KEY]) {
        customBooks = Array.isArray(changes[CUSTOM_BOOKS_KEY].newValue)
          ? changes[CUSTOM_BOOKS_KEY].newValue
          : [];
        shouldRefreshShelf = true;
        if (prefs.activeBookId !== 'my-favorites') shouldRefreshActive = true;
      }
      if (changes[PRESET_OVERRIDES_KEY]) {
        presetBookOverrides =
          changes[PRESET_OVERRIDES_KEY].newValue &&
          typeof changes[PRESET_OVERRIDES_KEY].newValue === 'object'
            ? changes[PRESET_OVERRIDES_KEY].newValue
            : {};
        applyAllPresetOverrides();
        shouldRefreshShelf = true;
        if (prefs.activeBookId !== 'my-favorites') shouldRefreshActive = true;
      }
      if (changes[PREFS_KEY]?.newValue && typeof changes[PREFS_KEY].newValue === 'object') {
        const nextFav = changes[PREFS_KEY].newValue.defaultFavoriteBookId;
        if (typeof nextFav === 'string' && nextFav !== prefs.defaultFavoriteBookId) {
          prefs.defaultFavoriteBookId = nextFav;
          shouldRefreshShelf = true;
          shouldRefreshActive = true;
        }
      }
      if (changes.luminaVocab) {
        shouldRefreshShelf = true;
      }
      if (shouldRefreshShelf) renderBookShelf();
      if (shouldRefreshActive) renderActiveBookView();
    });
  } catch {
    // ignore
  }

  void bootOfflineLibrary();
})();
