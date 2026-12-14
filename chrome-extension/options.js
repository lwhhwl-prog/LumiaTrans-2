const $ = (id) => document.getElementById(id);
const statusEl = $('status');
const rateInput = $('speakingRate');
const rateVal = $('rateVal');
const ttsTestStatusEl = $('ttsTestStatus');

const VALID_MAIN_TABS = new Set(['general', 'models', 'tts', 'backup']);
const KEYED_PROVIDERS = ['deepseek', 'gemini', 'qwen', 'youdao', 'custom-openai'];
const VALID_PROVIDER_TABS = new Set(KEYED_PROVIDERS);
const TAB_STORAGE_KEY = 'lumina_options_active_tab';
const PROVIDER_TAB_STORAGE_KEY = 'lumina_options_active_provider';
const DEFAULT_STATUS_HINT = '切换标签不会丢失未保存修改，修改后点击右侧保存';

let activeMainTab = 'general';
let activeProviderTab = 'deepseek';
let isHydrating = false;
let hasUnsavedChanges = false;
let statusResetTimer = null;

let currentTtsAudio = null;
let currentTtsBlobUrl = null;
let activeTtsLang = null;
let testUtterances = [];
let ttsTestSeq = 0;
try {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.getVoices();
  }
} catch {
  // ignore
}

function setFooterStatus(text, kind = 'idle') {
  if (!statusEl) return;
  if (statusResetTimer !== null) {
    clearTimeout(statusResetTimer);
    statusResetTimer = null;
  }
  statusEl.textContent = text;
  statusEl.classList.remove('is-saved', 'is-dirty');
  if (kind === 'saved') statusEl.classList.add('is-saved');
  else if (kind === 'dirty') statusEl.classList.add('is-dirty');
}

function markDirty() {
  if (isHydrating) return;
  hasUnsavedChanges = true;
  setFooterStatus('有未保存的更改，点击右侧「保存全部配置」生效', 'dirty');
}

function clearDirty(savedText) {
  hasUnsavedChanges = false;
  if (savedText) {
    setFooterStatus(savedText, 'saved');
    statusResetTimer = setTimeout(() => {
      statusResetTimer = null;
      if (!hasUnsavedChanges) setFooterStatus(DEFAULT_STATUS_HINT, 'idle');
    }, 2600);
  } else {
    setFooterStatus(DEFAULT_STATUS_HINT, 'idle');
  }
}

function isProviderConfiguredInForm(providerId) {
  if (providerId === 'deepseek') return Boolean($('deepseekKey')?.value.trim());
  if (providerId === 'gemini') return Boolean($('geminiKey')?.value.trim());
  if (providerId === 'qwen') return Boolean($('qwenKey')?.value.trim());
  if (providerId === 'youdao') {
    return Boolean($('youdaoAppKey')?.value.trim() && $('youdaoAppSecret')?.value.trim());
  }
  if (providerId === 'custom-openai') {
    const ep = $('customOpenAiEndpoint')?.value.trim() || '';
    const key = $('customOpenAiKey')?.value.trim() || '';
    const isLocal = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?/i.test(ep);
    return Boolean(key || isLocal);
  }
  return false;
}

function refreshProviderIndicators() {
  const defaultProvider = $('provider')?.value || 'deepseek';
  let configuredCount = 0;

  KEYED_PROVIDERS.forEach((pid) => {
    const configured = isProviderConfiguredInForm(pid);
    if (configured) configuredCount += 1;
    const isDefault = defaultProvider === pid;

    const subBtn = document.querySelector(`.subtab-btn[data-provider-tab="${pid}"]`);
    if (subBtn) {
      subBtn.classList.toggle('is-configured', configured);
      subBtn.classList.toggle('is-default', isDefault);
      subBtn.title = `${configured ? '已配置密钥' : '未配置密钥'}${isDefault ? ' · 当前首选引擎' : ''}`;
    }

    const setDefBtn = document.querySelector(`[data-set-default-provider="${pid}"]`);
    if (setDefBtn) {
      setDefBtn.textContent = isDefault ? '✓ 当前首选引擎' : '设为首选引擎';
      setDefBtn.classList.toggle('is-muted', isDefault);
      setDefBtn.disabled = isDefault;
    }
  });

  const countBadge = $('modelsConfiguredCount');
  if (countBadge) {
    countBadge.textContent = `${configuredCount}/${KEYED_PROVIDERS.length}`;
  }

  const jumpBtn = $('jumpToProviderConfigBtn');
  if (jumpBtn) {
    const canJump = VALID_PROVIDER_TABS.has(defaultProvider);
    jumpBtn.style.display = canJump ? 'inline' : 'none';
  }
}

function switchProviderSubTab(providerId, options = {}) {
  const next = VALID_PROVIDER_TABS.has(providerId) ? providerId : 'deepseek';
  activeProviderTab = next;

  document.querySelectorAll('.subtab-btn[data-provider-tab]').forEach((btn) => {
    const isMatch = btn.getAttribute('data-provider-tab') === next;
    btn.classList.toggle('is-active', isMatch);
    btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
  });

  document.querySelectorAll('.provider-panel[data-provider-panel]').forEach((panel) => {
    const isMatch = panel.getAttribute('data-provider-panel') === next;
    panel.classList.toggle('is-active', isMatch);
  });

  if (!options.skipPersist) {
    try {
      localStorage.setItem(PROVIDER_TAB_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }
  if (!options.skipHash && activeMainTab === 'models') {
    try {
      history.replaceState(null, '', `#models/${next}`);
    } catch {
      // ignore
    }
  }
}

function switchMainTab(tabId, options = {}) {
  const next = VALID_MAIN_TABS.has(tabId) ? tabId : 'general';
  activeMainTab = next;

  document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
    const isMatch = btn.getAttribute('data-tab') === next;
    btn.classList.toggle('is-active', isMatch);
    btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
  });

  document.querySelectorAll('.tab-panel[data-tab-panel]').forEach((panel) => {
    const isMatch = panel.getAttribute('data-tab-panel') === next;
    panel.classList.toggle('is-active', isMatch);
  });

  if (next === 'models' && options.providerTab) {
    switchProviderSubTab(options.providerTab, { skipHash: true, skipPersist: options.skipPersist });
  }

  if (!options.skipPersist) {
    try {
      localStorage.setItem(TAB_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }
  if (!options.skipHash) {
    try {
      const hashVal = next === 'models' ? `#models/${activeProviderTab}` : `#${next}`;
      history.replaceState(null, '', hashVal);
    } catch {
      // ignore
    }
  }
}

function initTabsNavigation() {
  const mainButtons = Array.from(document.querySelectorAll('.tab-btn[data-tab]'));
  const subButtons = Array.from(document.querySelectorAll('.subtab-btn[data-provider-tab]'));

  mainButtons.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      switchMainTab(btn.getAttribute('data-tab') || 'general');
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
      e.preventDefault();
      const nextIdx =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? mainButtons.length - 1
            : e.key === 'ArrowRight'
              ? (idx + 1) % mainButtons.length
              : (idx - 1 + mainButtons.length) % mainButtons.length;
      const target = mainButtons[nextIdx];
      if (target) {
        switchMainTab(target.getAttribute('data-tab') || 'general');
        target.focus();
      }
    });
  });

  subButtons.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      switchProviderSubTab(btn.getAttribute('data-provider-tab') || 'deepseek');
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
      e.preventDefault();
      const nextIdx =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? subButtons.length - 1
            : e.key === 'ArrowRight'
              ? (idx + 1) % subButtons.length
              : (idx - 1 + subButtons.length) % subButtons.length;
      const target = subButtons[nextIdx];
      if (target) {
        switchProviderSubTab(target.getAttribute('data-provider-tab') || 'deepseek');
        target.focus();
      }
    });
  });

  // Quick jump from General -> Models/<current provider>
  $('jumpToProviderConfigBtn')?.addEventListener('click', () => {
    const p = $('provider')?.value || 'deepseek';
    switchMainTab('models', { providerTab: VALID_PROVIDER_TABS.has(p) ? p : 'deepseek' });
  });

  // Quick jump from Gemini-TTS -> Models/gemini
  $('jumpToGeminiKeyBtn')?.addEventListener('click', () => {
    switchMainTab('models', { providerTab: 'gemini' });
    setTimeout(() => $('geminiKey')?.focus(), 60);
  });

  // "设为首选引擎" quick action inside each provider card
  document.querySelectorAll('[data-set-default-provider]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = btn.getAttribute('data-set-default-provider');
      if (!pid || !$('provider')) return;
      $('provider').value = pid;
      refreshProviderIndicators();
      chrome.runtime.sendMessage({
        type: 'LUMINA_UPDATE_PREF',
        payload: { provider: pid }
      });
      clearDirty('已切换为默认首选引擎并生效');
    });
  });

  // Resolve initial tab from URL hash first, then localStorage
  const rawHash = (window.location.hash || '').replace(/^#/, '').trim();
  const [hashMain, hashSub] = rawHash.split('/');
  let initMain = 'general';
  let initSub = 'deepseek';
  try {
    const savedMain = localStorage.getItem(TAB_STORAGE_KEY);
    const savedSub = localStorage.getItem(PROVIDER_TAB_STORAGE_KEY);
    if (savedMain && VALID_MAIN_TABS.has(savedMain)) initMain = savedMain;
    if (savedSub && VALID_PROVIDER_TABS.has(savedSub)) initSub = savedSub;
  } catch {
    // ignore
  }
  if (hashMain && VALID_MAIN_TABS.has(hashMain)) {
    initMain = hashMain;
    if (hashMain === 'models' && hashSub && VALID_PROVIDER_TABS.has(hashSub)) {
      initSub = hashSub;
    }
  } else if (hashMain && VALID_PROVIDER_TABS.has(hashMain)) {
    initMain = 'models';
    initSub = hashMain;
  }

  switchProviderSubTab(initSub, { skipHash: true, skipPersist: true });
  switchMainTab(initMain, { skipHash: true, skipPersist: true });
}

initTabsNavigation();

function mergeSettings(raw = {}) {
  const base = globalThis.LUMINA_DEFAULTS;
  const rawTts = raw.tts || {};
  const validEngines = new Set(['edge-tts', 'google-free-tts', 'baidu-free-tts', 'gemini-tts', 'google-cloud-tts']);
  const validRawEngine = validEngines.has(rawTts.engine) ? rawTts.engine : base.tts.engine;
  return {
    ...base,
    ...raw,
    models: { ...base.models, ...(raw.models || {}) },
    endpoints: { ...base.endpoints, ...(raw.endpoints || {}) },
    apiKeys: { ...base.apiKeys, ...(raw.apiKeys || {}) },
    tts: {
      ...base.tts,
      ...rawTts,
      engine: rawTts.defaultMigratedToEdge ? validRawEngine : 'edge-tts',
      defaultMigratedToEdge: true
    }
  };
}

function syncPresetDropdown(selectId, inputId) {
  const select = $(selectId);
  const input = $(inputId);
  if (!select || !input) return;
  const val = input.value.trim();
  const hasOption = Array.from(select.options).some((opt) => opt.value === val && val !== '__custom__');
  select.value = hasOption ? val : '__custom__';
}

function bindPresetAndManual(selectId, inputId) {
  const select = $(selectId);
  const input = $(inputId);
  if (!select || !input) return;

  select.addEventListener('change', () => {
    if (select.value !== '__custom__') {
      input.value = select.value;
    } else {
      input.focus();
    }
  });

  input.addEventListener('input', () => {
    syncPresetDropdown(selectId, inputId);
  });
}

function updateTtsVoiceBindingHint() {
  const bindingEl = $('ttsVoiceBindingHint');
  if (!bindingEl) return;
  const engine = $('ttsEngine')?.value || 'edge-tts';
  const accent = $('englishAccent')?.value === 'en-GB' ? 'en-GB' : 'en-US';
  if (engine === 'edge-tts') {
    const edgeVoice = $('edgeVoice')?.value || 'en-US-AvaMultilingualNeural';
    bindingEl.textContent = `微软神经语音（免 Key）：${edgeVoice} · 默认英语口音：${accent === 'en-GB' ? '英音 en-GB' : '美音 en-US'}`;
    return;
  }
  if (engine === 'google-free-tts') {
    bindingEl.textContent = `Google 免费云端语音（中/英/美音统一）：中文 zh-CN · 默认英语口音：${accent === 'en-GB' ? '英音 en-GB' : '美音 en-US'}`;
    return;
  }
  if (engine === 'baidu-free-tts') {
    bindingEl.textContent = `百度免费云端语音（国内直连 · 中/英/美音统一）：中文 zh · 默认英语口音：${accent === 'en-GB' ? '英音 uk' : '美音 en'}`;
    return;
  }
  const persona = $('voicePersona')?.value || 'Kore';
  if (engine === 'gemini-tts') {
    const model = $('geminiTtsModel')?.value.trim() || 'gemini-3.8-flash-lite-tts';
    bindingEl.textContent = `当前声线：${model} · ${persona}（默认英语口音：${accent === 'en-GB' ? '英音 en-GB' : '美音 en-US'}）`;
  } else {
    bindingEl.textContent = `三语同声线绑定：cmn-CN-Chirp3-HD-${persona} · en-US-Chirp3-HD-${persona}${accent === 'en-US' ? '（默认）' : ''} · en-GB-Chirp3-HD-${persona}${accent === 'en-GB' ? '（默认）' : ''}`;
  }
}

function updateTtsEngineUI() {
  const engine = $('ttsEngine').value || 'edge-tts';
  const isEdgeTts = engine === 'edge-tts';
  const isGoogleFree = engine === 'google-free-tts';
  const isBaiduFree = engine === 'baidu-free-tts';
  const isFreeUnified = isGoogleFree || isBaiduFree;
  const isGeminiTts = engine === 'gemini-tts';
  const isGcpTts = engine === 'google-cloud-tts';
  if ($('edgeTtsFields')) $('edgeTtsFields').style.display = isEdgeTts ? 'flex' : 'none';
  if ($('freeUnifiedTtsFields')) $('freeUnifiedTtsFields').style.display = isFreeUnified ? 'flex' : 'none';
  if (isFreeUnified) {
    if ($('freeUnifiedTtsTitle')) {
      $('freeUnifiedTtsTitle').textContent = isGoogleFree
        ? 'Google 免费云端语音（开箱即用 · 无需注册与 API Key）'
        : '百度免费云端语音（开箱即用 · 国内免代理直连）';
    }
    if ($('freeUnifiedTtsDesc')) {
      $('freeUnifiedTtsDesc').textContent = isGoogleFree
        ? '全部中文、美式英语、英式英语及中英混读统一由 Google 免费云端语音合成，单词、例句与磨耳朵音色始终一致，支持自定义倍速且零 403 报错。'
        : '全部中文、美式英语、英式英语及中英混读统一由百度免费云端语音合成，无需代理国内直连、支持原生语速调节，全场景音色完全统一。';
    }
  }
  if ($('gcpTtsFields')) $('gcpTtsFields').style.display = isGcpTts ? 'flex' : 'none';
  if ($('geminiTtsFields')) $('geminiTtsFields').style.display = isGeminiTts ? 'flex' : 'none';
  if ($('edgeVoiceField')) $('edgeVoiceField').style.display = isEdgeTts ? 'flex' : 'none';
  if ($('voicePersonaField')) $('voicePersonaField').style.display = (isGcpTts || isGeminiTts) ? 'flex' : 'none';
  const hint = $('ttsEngineHint');
  if (hint) {
    hint.textContent = isEdgeTts
      ? '微软免费神经语音（免 Key）：中/英/美音统一由微软 24kHz Neural 神经音色朗读；若在非 Edge 浏览器遭遇微软风控，会全语种统一回退到同一云端引擎。'
      : isGoogleFree
        ? 'Google 免费云端语音（免 Key）：所有中文、美音、英音及中英混读均统一由 Google 云端语音朗读，Chrome 下开箱即用零报错。'
        : isBaiduFree
          ? '百度免费云端语音（免 Key）：所有中文、美音、英音及中英混读均统一由百度云端语音朗读，国内网络免代理直连。'
          : isGeminiTts
            ? 'Gemini-TTS 原生端到端多语合成：单次请求直出中文、美音、英音及中英混读音频；留空专用密钥时自动复用上方 Gemini API Key，自动兼容 Gemini 3.8 WAV 与 Gemini 2.5 PCM 音频流。'
            : '三语同声线混读：同一音色无缝覆盖中文（cmn-CN）、美音（en-US）与英音（en-GB）；划词点击音标可直切美音/英音，中英混排自动并发合成同声线 Chirp 3: HD 音频并在本地自然拼接。';
  }
  updateTtsVoiceBindingHint();
}

function setVoicePersonaValue(persona) {
  const validPersonas = new Set(['Kore', 'Aoede', 'Leda', 'Zephyr', 'Charon', 'Fenrir', 'Puck', 'Orus']);
  const val = validPersonas.has(persona) ? persona : 'Kore';
  const hiddenInput = $('voicePersona');
  if (hiddenInput) hiddenInput.value = val;

  const displayEl = $('voicePersonaDisplay');
  const menuEl = $('voicePersonaMenu');
  if (menuEl) {
    menuEl.querySelectorAll('.voice-option').forEach((btn) => {
      const isMatch = btn.getAttribute('data-voice') === val;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
      if (isMatch && displayEl) {
        const lbl = btn.getAttribute('data-label') || val;
        const note = btn.getAttribute('data-note') || '';
        displayEl.textContent = note ? `${lbl} — ${note}` : lbl;
      }
    });
  }
  updateTtsVoiceBindingHint();
}

(function initVoicePersonaMenu() {
  const wrap = $('voicePersonaSelect');
  const trigger = $('voicePersonaTrigger');
  const menu = $('voicePersonaMenu');
  if (!wrap || !trigger || !menu) return;

  const setOpen = (open) => {
    if (open) {
      const rect = trigger.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      wrap.classList.toggle('flip-up', spaceBelow < 260 && spaceAbove > spaceBelow);
    } else {
      wrap.classList.remove('flip-up');
    }
    wrap.classList.toggle('open', open);
    trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      const activeOpt = menu.querySelector('.voice-option.active');
      if (activeOpt) {
        activeOpt.scrollIntoView({ block: 'nearest' });
      }
    }
  };

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(!wrap.classList.contains('open'));
  });

  menu.querySelectorAll('.voice-option').forEach((btn) => {
    btn.addEventListener('click', () => {
      setVoicePersonaValue(btn.getAttribute('data-voice') || 'Kore');
      setOpen(false);
    });
  });

  document.addEventListener('click', (e) => {
    if (!wrap.contains(e.target)) setOpen(false);
  });

  document.addEventListener('keydown', (e) => {
    if (!wrap.classList.contains('open')) return;
    if (e.key === 'Escape') {
      setOpen(false);
      trigger.focus();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const opts = Array.from(menu.querySelectorAll('.voice-option'));
      if (!opts.length) return;
      const curIdx = Math.max(0, opts.findIndex((b) => b.classList.contains('active')));
      const nextIdx =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? opts.length - 1
            : e.key === 'ArrowDown'
              ? (curIdx + 1) % opts.length
              : (curIdx - 1 + opts.length) % opts.length;
      const nextBtn = opts[nextIdx];
      if (nextBtn) {
        setVoicePersonaValue(nextBtn.getAttribute('data-voice') || 'Kore');
        nextBtn.scrollIntoView({ block: 'nearest' });
      }
    }
  });

  setVoicePersonaValue($('voicePersona')?.value || 'Kore');
})();

const VALID_EDGE_VOICES = new Set([
  'en-US-AvaMultilingualNeural',
  'zh-CN-XiaoxiaoNeural',
  'en-GB-SoniaNeural',
  'en-US-AndrewMultilingualNeural',
  'zh-CN-YunxiNeural',
  'en-GB-RyanNeural'
]);

function setEdgeVoiceValue(voiceId) {
  const val = VALID_EDGE_VOICES.has(voiceId) ? voiceId : 'en-US-AvaMultilingualNeural';
  const hiddenInput = $('edgeVoice');
  if (hiddenInput) hiddenInput.value = val;

  const displayEl = $('edgeVoiceDisplay');
  const menuEl = $('edgeVoiceMenu');
  if (menuEl) {
    menuEl.querySelectorAll('.voice-option').forEach((btn) => {
      const isMatch = btn.getAttribute('data-edge-voice') === val;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
      if (isMatch && displayEl) {
        const lbl = btn.getAttribute('data-label') || val;
        const note = btn.getAttribute('data-note') || '';
        displayEl.textContent = note ? `${lbl} — ${note}` : lbl;
      }
    });
  }
  updateTtsVoiceBindingHint();
}

(function initEdgeVoiceMenu() {
  const wrap = $('edgeVoiceSelect');
  const trigger = $('edgeVoiceTrigger');
  const menu = $('edgeVoiceMenu');
  if (!wrap || !trigger || !menu) return;

  const setOpen = (open) => {
    if (open) {
      const rect = trigger.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      wrap.classList.toggle('flip-up', spaceBelow < 260 && spaceAbove > spaceBelow);
    } else {
      wrap.classList.remove('flip-up');
    }
    wrap.classList.toggle('open', open);
    trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      const activeOpt = menu.querySelector('.voice-option.active');
      if (activeOpt) activeOpt.scrollIntoView({ block: 'nearest' });
    }
  };

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(!wrap.classList.contains('open'));
  });

  menu.querySelectorAll('.voice-option').forEach((btn) => {
    btn.addEventListener('click', () => {
      setEdgeVoiceValue(btn.getAttribute('data-edge-voice') || 'en-US-AvaMultilingualNeural');
      setOpen(false);
    });
  });

  document.addEventListener('click', (e) => {
    if (!wrap.contains(e.target)) setOpen(false);
  });

  document.addEventListener('keydown', (e) => {
    if (!wrap.classList.contains('open')) return;
    if (e.key === 'Escape') {
      setOpen(false);
      trigger.focus();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const opts = Array.from(menu.querySelectorAll('.voice-option'));
      if (!opts.length) return;
      const curIdx = Math.max(0, opts.findIndex((b) => b.classList.contains('active')));
      const nextIdx =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? opts.length - 1
            : e.key === 'ArrowDown'
              ? (curIdx + 1) % opts.length
              : (curIdx - 1 + opts.length) % opts.length;
      const nextBtn = opts[nextIdx];
      if (nextBtn) {
        setEdgeVoiceValue(nextBtn.getAttribute('data-edge-voice') || 'en-US-AvaMultilingualNeural');
        nextBtn.scrollIntoView({ block: 'nearest' });
      }
    }
  });

  setEdgeVoiceValue($('edgeVoice')?.value || 'en-US-AvaMultilingualNeural');
})();

function updateTtsAuthUI() {
  const mode = $('ttsAuthMode').value;
  const isSa = mode === 'service_account';
  $('saJsonField').style.display = isSa ? 'flex' : 'none';
  $('saImportWrap').style.display = isSa ? 'flex' : 'none';
  $('apiKeyField').style.display = isSa ? 'none' : 'flex';
}

function updateSaHint(rawJson) {
  const hint = $('saParsedHint');
  const trimmed = (rawJson || '').trim();
  if (!trimmed) {
    hint.textContent = '仅保存在本机 chrome.storage.local 中，通过浏览器原生 Web Crypto 本地签名换取 Google OAuth2 Token，不会上传至任何第三方服务器。';
    return;
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed.type === 'service_account' && parsed.client_email && parsed.private_key) {
      hint.textContent = `已识别服务账号：${parsed.client_email}（项目 ${parsed.project_id || '未命名'}）`;
    } else {
      hint.textContent = 'JSON 格式有效，但缺少 service_account 所需的 client_email 或 private_key 字段。';
    }
  } catch {
    hint.textContent = 'JSON 解析失败，请检查是否完整粘贴了 Google Cloud 密钥文件内容。';
  }
}

async function ensureHostPermission(urlStr) {
  try {
    const parsed = new URL(String(urlStr || '').trim());
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]');
    if (parsed.protocol !== 'https:' && !isLocalHttp) return;
    const originPattern = `${parsed.origin}/*`;
    if (chrome.permissions?.contains && chrome.permissions?.request) {
      const granted = await chrome.permissions.contains({ origins: [originPattern] });
      if (!granted) {
        await chrome.permissions.request({ origins: [originPattern] });
      }
    }
  } catch {
    // Let URL validation in background report exact error
  }
}

function hydrateForm(s) {
  isHydrating = true;
  try {
    $('provider').value = s.provider;
    $('targetLang').value = s.targetLang;
    $('style').value = s.style;
    $('triggerMode').value = s.triggerMode;
    $('theme').value = s.theme;
    if ($('streamingEnabled')) $('streamingEnabled').value = s.streamingEnabled === false ? 'false' : 'true';
    if ($('dictOverlayWriteback')) {
      $('dictOverlayWriteback').checked = s.dictOverlayWriteback === true;
      updateOverlaySwitchLabel();
    }
    const fs = Math.min(20, Math.max(12, Math.round(Number(s.popoverFontSize) || 14)));
    if ($('popoverFontSize')) $('popoverFontSize').value = String(fs);
    if ($('popoverFontSizeVal')) $('popoverFontSizeVal').textContent = `${fs} px`;

    $('geminiKey').value = s.apiKeys.gemini || '';
    $('geminiModel').value = s.models.gemini || 'gemini-3.1-flash-lite';
    $('geminiEndpoint').value = s.endpoints.gemini || 'https://generativelanguage.googleapis.com/v1beta';
    syncPresetDropdown('geminiModelPreset', 'geminiModel');

    $('deepseekKey').value = s.apiKeys.deepseek || '';
    $('deepseekModel').value = s.models.deepseek || 'deepseek-flash';
    $('deepseekEndpoint').value = s.endpoints.deepseek || 'https://api.deepseek.com';
    $('deepseekThinking').value = s.deepseekThinking || 'disabled';
    syncPresetDropdown('deepseekModelPreset', 'deepseekModel');

    $('qwenKey').value = s.apiKeys.qwen || '';
    $('qwenModel').value = s.models.qwen || 'qwen3.8-flash';
    $('qwenEndpoint').value = s.endpoints.qwen || 'https://maas.qianwenaiapi.com/compatible-mode/v1';
    $('qwenThinking').value = s.qwenThinking || 'disabled';
    syncPresetDropdown('qwenModelPreset', 'qwenModel');

    if ($('customOpenAiEndpoint')) $('customOpenAiEndpoint').value = s.endpoints['custom-openai'] || 'https://openrouter.ai/api/v1';
    if ($('customOpenAiModel')) $('customOpenAiModel').value = s.models['custom-openai'] || 'gpt-4o-mini';
    if ($('customOpenAiKey')) $('customOpenAiKey').value = s.apiKeys['custom-openai'] || '';
    if ($('customOpenAiTemperature')) {
      const temp = Number(s.customOpenAiTemperature);
      $('customOpenAiTemperature').value = Number.isFinite(temp) ? String(temp) : '0.2';
    }
    if ($('customOpenAiThinking')) $('customOpenAiThinking').value = s.customOpenAiThinking || 'disabled';

    $('youdaoAppKey').value = s.apiKeys.youdaoAppKey || '';
    $('youdaoAppSecret').value = s.apiKeys.youdaoAppSecret || '';
    $('youdaoModel').value = s.models.youdao || 'general';
    $('youdaoEndpoint').value = s.endpoints.youdao || 'https://openapi.youdao.com/api';
    syncPresetDropdown('youdaoDomainPreset', 'youdaoModel');

    const validEngines = new Set(['edge-tts', 'google-free-tts', 'baidu-free-tts', 'gemini-tts', 'google-cloud-tts']);
    $('ttsEngine').value = validEngines.has(s.tts.engine) ? s.tts.engine : 'edge-tts';
    $('ttsAuthMode').value = s.tts.authMode || 'service_account';
    $('englishAccent').value = s.tts.englishAccent === 'en-GB' ? 'en-GB' : 'en-US';
    $('googleTtsKey').value = s.apiKeys.googleTts || '';
    $('googleTtsSaJson').value = s.apiKeys.googleTtsServiceAccount || '';
    $('geminiTtsModel').value = s.tts.geminiTtsModel || 'gemini-3.8-flash-lite-tts';
    $('geminiTtsEndpoint').value = s.endpoints.geminiTts || 'https://generativelanguage.googleapis.com/v1beta';
    $('geminiTtsKey').value = s.apiKeys.geminiTts || '';
    $('ttsStylePrompt').value = s.tts.ttsStylePrompt || '';
    syncPresetDropdown('geminiTtsModelPreset', 'geminiTtsModel');
    updateTtsAuthUI();
    updateSaHint(s.apiKeys.googleTtsServiceAccount || '');

    const validPersonas = new Set(['Kore', 'Aoede', 'Leda', 'Zephyr', 'Charon', 'Fenrir', 'Puck', 'Orus']);
    const rawVoice = String(s.tts.voicePersona || s.tts.voiceZh || s.tts.voiceEn || 'Kore').trim();
    const matchedPersona = validPersonas.has(rawVoice)
      ? rawVoice
      : (/Chirp3-HD-([A-Za-z]+)$/.exec(rawVoice)?.[1] || 'Kore');
    setVoicePersonaValue(matchedPersona);
    setEdgeVoiceValue(s.tts.edgeVoice || 'en-US-AvaMultilingualNeural');
    updateTtsEngineUI();
    rateInput.value = String(s.tts.speakingRate || 1.0);
    rateVal.textContent = Number(rateInput.value).toFixed(2);
    refreshProviderIndicators();
  } finally {
    isHydrating = false;
  }
}

function collectForm() {
  return {
    provider: $('provider').value,
    targetLang: $('targetLang').value,
    style: $('style').value,
    triggerMode: $('triggerMode').value,
    theme: $('theme').value,
    streamingEnabled: $('streamingEnabled') ? $('streamingEnabled').value !== 'false' : true,
    dictOverlayWriteback: Boolean($('dictOverlayWriteback')?.checked),
    popoverFontSize: Math.min(20, Math.max(12, Math.round(Number($('popoverFontSize')?.value) || 14))),
    deepseekThinking: $('deepseekThinking').value || 'disabled',
    qwenThinking: $('qwenThinking').value || 'disabled',
    customOpenAiTemperature: Math.min(1.5, Math.max(0, Number($('customOpenAiTemperature')?.value ?? 0.2))),
    customOpenAiThinking: $('customOpenAiThinking')?.value || 'disabled',
    endpoints: {
      gemini: $('geminiEndpoint').value.trim() || 'https://generativelanguage.googleapis.com/v1beta',
      deepseek: $('deepseekEndpoint').value.trim() || 'https://api.deepseek.com',
      qwen: $('qwenEndpoint').value.trim() || 'https://maas.qianwenaiapi.com/compatible-mode/v1',
      youdao: $('youdaoEndpoint').value.trim() || 'https://openapi.youdao.com/api',
      bing: 'https://www.bing.com/translator',
      google: 'https://translate.googleapis.com/translate_a/single',
      'custom-openai': $('customOpenAiEndpoint')?.value.trim() || 'https://openrouter.ai/api/v1',
      geminiTts: $('geminiTtsEndpoint').value.trim() || 'https://generativelanguage.googleapis.com/v1beta'
    },
    models: {
      gemini: $('geminiModel').value.trim() || 'gemini-3.1-flash-lite',
      deepseek: $('deepseekModel').value.trim() || 'deepseek-flash',
      qwen: $('qwenModel').value.trim() || 'qwen3.8-flash',
      youdao: $('youdaoModel').value.trim() || 'general',
      bing: 'bing-web-free',
      google: 'gtx-free',
      'custom-openai': $('customOpenAiModel')?.value.trim() || 'gpt-4o-mini'
    },
    apiKeys: {
      gemini: $('geminiKey').value.trim(),
      deepseek: $('deepseekKey').value.trim(),
      qwen: $('qwenKey').value.trim(),
      'custom-openai': $('customOpenAiKey')?.value.trim() || '',
      youdaoAppKey: $('youdaoAppKey').value.trim(),
      youdaoAppSecret: $('youdaoAppSecret').value.trim(),
      googleTts: $('googleTtsKey').value.trim(),
      googleTtsServiceAccount: $('googleTtsSaJson').value.trim(),
      geminiTts: $('geminiTtsKey').value.trim()
    },
    tts: {
      enabled: true,
      engine:
        ['edge-tts', 'google-free-tts', 'baidu-free-tts', 'gemini-tts', 'google-cloud-tts'].includes($('ttsEngine').value)
          ? $('ttsEngine').value
          : 'edge-tts',
      defaultMigratedToEdge: true,
      edgeVoice: $('edgeVoice')?.value || 'en-US-AvaMultilingualNeural',
      authMode: $('ttsAuthMode').value,
      geminiTtsModel: $('geminiTtsModel').value.trim() || 'gemini-3.8-flash-lite-tts',
      ttsStylePrompt: $('ttsStylePrompt').value.trim(),
      voicePersona: $('voicePersona').value || 'Kore',
      englishAccent: $('englishAccent').value === 'en-GB' ? 'en-GB' : 'en-US',
      speakingRate: Number(rateInput.value),
      pitch: 0
    }
  };
}

// Bind preset dropdowns <-> manual inputs
bindPresetAndManual('geminiModelPreset', 'geminiModel');
bindPresetAndManual('deepseekModelPreset', 'deepseekModel');
bindPresetAndManual('qwenModelPreset', 'qwenModel');
bindPresetAndManual('youdaoDomainPreset', 'youdaoModel');
bindPresetAndManual('geminiTtsModelPreset', 'geminiTtsModel');

// Quick URL fill buttons
document.querySelectorAll('[data-fill-url]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const targetId = btn.getAttribute('data-fill-url');
    const url = btn.getAttribute('data-url');
    if (targetId && url && $(targetId)) {
      $(targetId).value = url;
      refreshProviderIndicators();
      markDirty();
    }
  });
});

// Show/hide password eye toggles
document.querySelectorAll('[data-toggle-secret]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const targetId = btn.getAttribute('data-toggle-secret');
    const input = targetId ? $(targetId) : null;
    if (!input) return;
    input.type = input.type === 'password' ? 'text' : 'password';
  });
});

// Clear Youdao credentials button
$('clearYoudaoBtn').addEventListener('click', () => {
  $('youdaoAppKey').value = '';
  $('youdaoAppSecret').value = '';
  $('testMsgYoudao').className = 'test-msg';
  $('testMsgYoudao').textContent = '已清空有道应用 ID 与应用密钥，点击底部「保存全部配置」后生效';
  refreshProviderIndicators();
  markDirty();
});

// Live configured/default indicators + unsaved change detection across all tabs
['deepseekKey', 'geminiKey', 'qwenKey', 'youdaoAppKey', 'youdaoAppSecret', 'customOpenAiKey', 'customOpenAiEndpoint'].forEach((id) => {
  $(id)?.addEventListener('input', refreshProviderIndicators);
});
document.querySelectorAll('.tab-panel input:not([type="file"]):not([type="hidden"]), .tab-panel select, .tab-panel textarea').forEach((el) => {
  el.addEventListener('input', markDirty);
  el.addEventListener('change', markDirty);
});
document.querySelectorAll('.voice-option').forEach((btn) => {
  btn.addEventListener('click', markDirty);
});

async function runProviderConnectivityTest(provider, btnId, msgId) {
  const btn = $(btnId);
  const msgEl = $(msgId);
  if (!btn || !msgEl) return;
  const form = collectForm();
  const isFree = provider === 'bing' || provider === 'google';
  const endpoint = isFree ? '' : form.endpoints[provider];
  if (endpoint) {
    await ensureHostPermission(endpoint);
  }

  btn.disabled = true;
  const origLabel = btn.textContent;
  btn.textContent = '测试中…';
  msgEl.className = 'test-msg';
  msgEl.textContent = '正在请求接口探测连通性…';

  const payload = isFree
    ? { provider }
    : provider === 'youdao'
      ? {
          provider: 'youdao',
          endpoint,
          model: form.models.youdao,
          appKey: form.apiKeys.youdaoAppKey,
          appSecret: form.apiKeys.youdaoAppSecret
        }
      : {
          provider,
          endpoint,
          model: form.models[provider],
          apiKey: form.apiKeys[provider],
          deepseekThinking: provider === 'deepseek' ? form.deepseekThinking : undefined,
          qwenThinking: provider === 'qwen' ? form.qwenThinking : undefined,
          customOpenAiTemperature: provider === 'custom-openai' ? form.customOpenAiTemperature : undefined,
          customOpenAiThinking: provider === 'custom-openai' ? form.customOpenAiThinking : undefined
        };

  chrome.runtime.sendMessage({ type: 'LUMINA_TEST_MODEL', payload }, (res) => {
    btn.disabled = false;
    btn.textContent = origLabel;

    if (chrome.runtime.lastError || !res?.ok) {
      msgEl.className = 'test-msg err';
      msgEl.textContent = res?.error || chrome.runtime.lastError?.message || '连通性测试失败';
      return;
    }
    const { latencyMs, model, sampleOutput, fallbackNotice } = res.data;
    const latestForm = collectForm();
    const hasKeyFor = (p) => {
      if (p === 'bing' || p === 'google') return true;
      if (p === 'custom-openai') return Boolean(latestForm.endpoints['custom-openai']);
      if (p === 'youdao') return Boolean(latestForm.apiKeys.youdaoAppKey && latestForm.apiKeys.youdaoAppSecret);
      return Boolean(latestForm.apiKeys[p]);
    };
    let switchedNote = '';
    if (!isFree && latestForm.provider !== provider && !hasKeyFor(latestForm.provider)) {
      latestForm.provider = provider;
      $('provider').value = provider;
      switchedNote = ' · 已自动设为首选引擎';
    }
    const noticeSuffix = fallbackNotice ? ` · ${fallbackNotice}` : '';
    if (isFree) {
      const freeLabel = provider === 'bing' ? '必应翻译' : 'Google 翻译';
      msgEl.className = 'test-msg ok';
      msgEl.textContent = `${freeLabel}可用（${model}）· ${latencyMs}ms · 响应：“${sampleOutput}”${noticeSuffix}`;
      return;
    }
    chrome.storage.local.set({ luminaSettings: latestForm }, () => {
      msgEl.className = 'test-msg ok';
      msgEl.textContent = `已连通（${model}）· ${latencyMs}ms · 响应：“${sampleOutput}” · 已自动保存${switchedNote}${noticeSuffix}`;
      refreshProviderIndicators();
      clearDirty('配置已自动保存');
    });
  });
}

$('testGeminiBtn').addEventListener('click', () =>
  runProviderConnectivityTest('gemini', 'testGeminiBtn', 'testMsgGemini')
);
$('testDeepseekBtn').addEventListener('click', () =>
  runProviderConnectivityTest('deepseek', 'testDeepseekBtn', 'testMsgDeepseek')
);
$('testQwenBtn').addEventListener('click', () =>
  runProviderConnectivityTest('qwen', 'testQwenBtn', 'testMsgQwen')
);
$('testCustomOpenAiBtn')?.addEventListener('click', () =>
  runProviderConnectivityTest('custom-openai', 'testCustomOpenAiBtn', 'testMsgCustomOpenAi')
);
$('testYoudaoBtn').addEventListener('click', () =>
  runProviderConnectivityTest('youdao', 'testYoudaoBtn', 'testMsgYoudao')
);
$('testBingBtn')?.addEventListener('click', () =>
  runProviderConnectivityTest('bing', 'testBingBtn', 'testMsgFree')
);
$('testGoogleBtn')?.addEventListener('click', () =>
  runProviderConnectivityTest('google', 'testGoogleBtn', 'testMsgFree')
);

$('ttsEngine').addEventListener('change', updateTtsEngineUI);
$('ttsAuthMode').addEventListener('change', updateTtsAuthUI);
$('englishAccent').addEventListener('change', updateTtsVoiceBindingHint);
$('geminiTtsModel').addEventListener('input', updateTtsVoiceBindingHint);
$('geminiTtsModelPreset').addEventListener('change', updateTtsVoiceBindingHint);
$('googleTtsSaJson').addEventListener('input', (e) => updateSaHint(e.target.value));
$('saFileInput').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const text = typeof reader.result === 'string' ? reader.result : '';
    $('googleTtsSaJson').value = text;
    updateSaHint(text);
  };
  reader.readAsText(file);
});

rateInput.addEventListener('input', () => {
  rateVal.textContent = Number(rateInput.value).toFixed(2);
});

$('popoverFontSize')?.addEventListener('input', () => {
  const fs = Math.min(20, Math.max(12, Math.round(Number($('popoverFontSize').value) || 14)));
  if ($('popoverFontSizeVal')) $('popoverFontSizeVal').textContent = `${fs} px`;
});

chrome.storage.local.get('luminaSettings', (res) => {
  hydrateForm(mergeSettings(res?.luminaSettings || {}));
});

(function loadStorageOverview() {
  const el = $('storageOverviewHint');
  if (!el) return;
  chrome.runtime.sendMessage({ type: 'LUMINA_STORAGE_OVERVIEW' }, (res) => {
    if (chrome.runtime.lastError || !res?.ok || !res.data) {
      el.textContent = 'IndexedDB 本地存储已就绪（支持无限容量词典、FSRS 记忆库与持久化语音缓存）';
      return;
    }
    const d = res.data;
    const ttsMb = ((Number(d.ttsBytes ?? d.ttsCacheBytes) || 0) / (1024 * 1024)).toFixed(2);
    const dictCount = Number(d.dictCount ?? d.dictWords ?? 0);
    const lemmaCount = Number(d.lemmaCount ?? d.dictLemmas ?? 0);
    const overlayCount = Number(d.overlayCount ?? d.dictOverlayCount ?? 0);
    const memoryCount = Number(d.memoryCount ?? d.wordMemory ?? 0);
    const docCount = Number(d.documentCount ?? d.documents ?? 0);
    const ttsCount = Number(d.ttsCount ?? d.ttsCacheEntries ?? 0);
    el.textContent = `IndexedDB (lumina_db_v2)：权威词典 ${dictCount.toLocaleString()} 词 · 词形 ${lemmaCount.toLocaleString()} · 扩展隔离层 ${overlayCount} 词 · 跨词书记忆 ${memoryCount} 词 · 阅读书架 ${docCount} 篇 · TTS 缓存 ${ttsCount} 条 (${ttsMb} MB)`;
  });
})();

const OVERLAY_SOURCE_LABELS = {
  youdao: '有道',
  deepseek: 'DeepSeek',
  gemini: 'Gemini',
  qwen: '通义千问',
  'custom-openai': '自定义 AI'
};

let overlayDrawerOpen = false;
let overlayClearArmed = false;
let overlayClearTimer = null;

function updateOverlaySwitchLabel() {
  const checked = Boolean($('dictOverlayWriteback')?.checked);
  const lbl = $('dictOverlaySwitchLabel');
  if (lbl) lbl.textContent = checked ? '已开启（智能补缺）' : '已关闭（默认）';
}

function setOverlayStatus(msg, kind = 'idle') {
  const el = $('overlayStatusMsg');
  if (!el) return;
  if (!msg) {
    el.style.display = 'none';
    el.textContent = '';
    return;
  }
  el.style.display = 'block';
  el.className = kind === 'ok' ? 'test-msg ok' : kind === 'err' ? 'test-msg err' : 'hint';
  el.textContent = msg;
}

function resetOverlayClearConfirm() {
  overlayClearArmed = false;
  if (overlayClearTimer !== null) {
    clearTimeout(overlayClearTimer);
    overlayClearTimer = null;
  }
  if ($('clearOverlayBtn')) $('clearOverlayBtn').textContent = '清空扩展词库';
}

function refreshOverlayCount() {
  chrome.runtime.sendMessage({ type: 'LUMINA_OVERLAY_COUNT' }, (res) => {
    if (chrome.runtime.lastError || !res?.ok) return;
    const count = Number(res.data?.count || 0);
    if ($('overlayCountText')) $('overlayCountText').textContent = `已沉淀 ${count} 词`;
  });
}

function renderOverlayEntries(entries) {
  const drawer = $('overlayListDrawer');
  if (!drawer) return;
  drawer.textContent = '';
  if (!Array.isArray(entries) || entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'hint';
    empty.style.padding = '10px';
    empty.textContent = '暂无已沉淀词条。开启开关后，使用有道或 AI 大模型查询新词或展开词源即可自动补缺入库。';
    drawer.appendChild(empty);
    return;
  }
  entries.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'overlay-row';

    const main = document.createElement('div');
    main.className = 'overlay-row-main';

    const head = document.createElement('div');
    head.className = 'overlay-row-head';

    const wordEl = document.createElement('span');
    wordEl.className = 'overlay-word';
    wordEl.textContent = item.word || '';
    head.appendChild(wordEl);

    const kindTag = document.createElement('span');
    kindTag.className = item.kind === 'enrich' ? 'overlay-tag is-enrich' : 'overlay-tag';
    kindTag.textContent = item.kind === 'enrich' ? '字段补缺' : '新增词条';
    head.appendChild(kindTag);

    const srcTag = document.createElement('span');
    srcTag.className = 'overlay-tag';
    srcTag.textContent = OVERLAY_SOURCE_LABELS[item.source] || item.source || 'AI';
    head.appendChild(srcTag);

    const desc = document.createElement('div');
    desc.className = 'overlay-desc';
    const parts = [];
    if (item.p_us) parts.push(`美 /${item.p_us}/`);
    if (item.p_uk && item.p_uk !== item.p_us) parts.push(`英 /${item.p_uk}/`);
    if (item.t) parts.push(item.t.replace(/\n+/g, '；'));
    if (item.etym?.mnemonic) parts.push(`词源：${item.etym.mnemonic}`);
    else if (item.etym?.summary) parts.push(`词根：${item.etym.summary}`);
    if (item.eg) parts.push(`例句：${item.eg}`);
    desc.textContent = parts.join(' · ') || '已补缺扩展字段';

    main.appendChild(head);
    main.appendChild(desc);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'overlay-del-btn';
    delBtn.textContent = '删除';
    delBtn.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'LUMINA_OVERLAY_DELETE', payload: { word: item.word } }, (res) => {
        if (chrome.runtime.lastError || !res?.ok) {
          setOverlayStatus(res?.error || '删除词条失败', 'err');
          return;
        }
        const count = Number(res.data?.count || 0);
        if ($('overlayCountText')) $('overlayCountText').textContent = `已沉淀 ${count} 词`;
        setOverlayStatus(`已删除扩展词条「${item.word}」，原始权威词库不受影响。`, 'ok');
        loadOverlayList();
      });
    });

    row.appendChild(main);
    row.appendChild(delBtn);
    drawer.appendChild(row);
  });
}

function loadOverlayList() {
  chrome.runtime.sendMessage({ type: 'LUMINA_OVERLAY_LIST', payload: { limit: 200 } }, (res) => {
    if (chrome.runtime.lastError || !res?.ok) {
      setOverlayStatus(res?.error || '读取本地扩展词库失败', 'err');
      return;
    }
    const entries = res.data?.entries || [];
    if ($('overlayCountText')) $('overlayCountText').textContent = `已沉淀 ${entries.length} 词`;
    renderOverlayEntries(entries);
  });
}

$('dictOverlayWriteback')?.addEventListener('change', () => {
  updateOverlaySwitchLabel();
  const enabled = Boolean($('dictOverlayWriteback').checked);
  chrome.runtime.sendMessage({
    type: 'LUMINA_UPDATE_PREF',
    payload: { dictOverlayWriteback: enabled }
  });
  setOverlayStatus(
    enabled
      ? '已开启智能补缺回写：仅将有道与 AI 大模型查到的新词/缺失字段存入隔离层，绝不修改原始权威词库。'
      : '已关闭智能补缺回写：恢复纯原始权威词库查询，已有扩展词条不会生效（可随时再次开启或清空）。',
    'ok'
  );
});

$('toggleOverlayListBtn')?.addEventListener('click', () => {
  resetOverlayClearConfirm();
  overlayDrawerOpen = !overlayDrawerOpen;
  const drawer = $('overlayListDrawer');
  const btn = $('toggleOverlayListBtn');
  if (drawer) drawer.classList.toggle('is-open', overlayDrawerOpen);
  if (btn) btn.textContent = overlayDrawerOpen ? '收起词条' : '查看词条';
  if (overlayDrawerOpen) loadOverlayList();
});

$('exportOverlayBtn')?.addEventListener('click', () => {
  resetOverlayClearConfirm();
  chrome.runtime.sendMessage({ type: 'LUMINA_OVERLAY_LIST', payload: { limit: 5000 } }, (res) => {
    if (chrome.runtime.lastError || !res?.ok) {
      setOverlayStatus(res?.error || '导出失败', 'err');
      return;
    }
    const entries = res.data?.entries || [];
    if (entries.length === 0) {
      setOverlayStatus('当前扩展词库为空，暂无可导出的词条。', 'idle');
      return;
    }
    const payload = {
      app: 'Lumina Translate',
      store: 'dict_user_overlay',
      exportedAt: new Date().toISOString(),
      count: entries.length,
      entries
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'lumina-dict-overlay.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setOverlayStatus(`已导出 ${entries.length} 条本地扩展词库记录（lumina-dict-overlay.json）。`, 'ok');
  });
});

$('clearOverlayBtn')?.addEventListener('click', () => {
  const btn = $('clearOverlayBtn');
  if (!overlayClearArmed) {
    overlayClearArmed = true;
    if (btn) btn.textContent = '确认清空';
    setOverlayStatus('再次点击「确认清空」将删除全部扩展词条，原始 38,626 权威词库不受影响（4 秒后自动取消）。', 'err');
    overlayClearTimer = setTimeout(() => {
      resetOverlayClearConfirm();
      setOverlayStatus('已取消清空操作。', 'idle');
    }, 4000);
    return;
  }
  resetOverlayClearConfirm();
  chrome.runtime.sendMessage({ type: 'LUMINA_OVERLAY_CLEAR' }, (res) => {
    if (chrome.runtime.lastError || !res?.ok) {
      setOverlayStatus(res?.error || '清空扩展词库失败', 'err');
      return;
    }
    if ($('overlayCountText')) $('overlayCountText').textContent = '已沉淀 0 词';
    if (overlayDrawerOpen) renderOverlayEntries([]);
    setOverlayStatus('已清空本地扩展隔离层，原始权威词库完好无损。', 'ok');
  });
});

refreshOverlayCount();

$('provider').addEventListener('change', () => {
  refreshProviderIndicators();
  chrome.runtime.sendMessage({
    type: 'LUMINA_UPDATE_PREF',
    payload: { provider: $('provider').value }
  });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.luminaSettings?.newValue) {
    const nextVal = changes.luminaSettings.newValue;
    if (nextVal.provider) $('provider').value = nextVal.provider;
    if (nextVal.targetLang) $('targetLang').value = nextVal.targetLang;
    if (typeof nextVal.popoverFontSize === 'number' && $('popoverFontSize')) {
      const fs = Math.min(20, Math.max(12, Math.round(nextVal.popoverFontSize)));
      $('popoverFontSize').value = String(fs);
      if ($('popoverFontSizeVal')) $('popoverFontSizeVal').textContent = `${fs} px`;
    }
    refreshProviderIndicators();
  }
});

$('saveBtn').addEventListener('click', async () => {
  const next = collectForm();
  await ensureHostPermission(next.endpoints[next.provider]);
  if (next.tts.engine === 'gemini-tts') {
    await ensureHostPermission(next.endpoints.geminiTts);
  }
  chrome.storage.local.set({ luminaSettings: next }, () => {
    refreshProviderIndicators();
    clearDirty('配置已保存并立即生效');
  });
});

function countConfiguredSecrets(cfg) {
  const keys = cfg?.apiKeys || {};
  let count = 0;
  if (keys.deepseek) count++;
  if (keys.gemini) count++;
  if (keys.qwen) count++;
  if (keys['custom-openai']) count++;
  if (keys.youdaoAppKey && keys.youdaoAppSecret) count++;
  if (keys.googleTtsServiceAccount || keys.googleTts) count++;
  if (keys.geminiTts) count++;
  return count;
}

let clearConfirmTimer = null;
let clearConfirmArmed = false;

function resetClearConfirmState() {
  clearConfirmArmed = false;
  if (clearConfirmTimer !== null) {
    clearTimeout(clearConfirmTimer);
    clearConfirmTimer = null;
  }
  const btn = $('clearConfigBtn');
  if (btn) btn.textContent = '清空当前配置';
}

$('exportConfigBtn').addEventListener('click', () => {
  resetClearConfirmState();
  const current = collectForm();
  const payload = {
    app: 'Lumina Translate',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    settings: current
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'lumina-translate-config.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);

  const count = countConfiguredSecrets(current);
  const backupStatus = $('backupStatus');
  backupStatus.className = 'test-msg ok';
  backupStatus.textContent = `已导出配置备份 lumina-translate-config.json（包含 ${count} 项已配置密钥），请妥善保存在本地。`;
});

$('importConfigBtn').addEventListener('click', () => {
  resetClearConfirmState();
  $('importConfigFile').value = '';
  $('importConfigFile').click();
});

$('clearConfigBtn')?.addEventListener('click', () => {
  const backupStatus = $('backupStatus');
  const btn = $('clearConfigBtn');
  if (!clearConfirmArmed) {
    clearConfirmArmed = true;
    if (btn) btn.textContent = '确认清空配置';
    backupStatus.className = 'test-msg err';
    backupStatus.textContent = '再次点击「确认清空配置」将清空全部 API 密钥并恢复默认设置（4 秒后自动取消）。';
    clearConfirmTimer = setTimeout(() => {
      resetClearConfirmState();
      if (backupStatus.textContent.includes('再次点击「确认清空配置」')) {
        backupStatus.className = 'hint';
        backupStatus.textContent = '已取消清空操作。';
      }
    }, 4000);
    return;
  }

  resetClearConfirmState();
  stopTtsPlayback();
  const defaults = mergeSettings({});
  hydrateForm(defaults);
  const cleanSaved = collectForm();

  ['testMsgGemini', 'testMsgDeepseek', 'testMsgQwen', 'testMsgCustomOpenAi', 'testMsgYoudao', 'testMsgFree', 'ttsTestStatus'].forEach((id) => {
    const el = $(id);
    if (el) {
      el.className = 'test-msg';
      el.textContent = '';
    }
  });

  chrome.storage.local.set({ luminaSettings: cleanSaved }, () => {
    backupStatus.className = 'test-msg ok';
    backupStatus.textContent = '已清空全部 API 密钥并恢复默认配置，所有变更已立即生效。';
    refreshProviderIndicators();
    clearDirty('已清空并恢复默认配置');
  });
});

$('importConfigFile').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const backupStatus = $('backupStatus');
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(typeof reader.result === 'string' ? reader.result : '');
      const rawSettings = parsed?.settings && typeof parsed.settings === 'object' ? parsed.settings : parsed;
      if (!rawSettings || typeof rawSettings !== 'object' || (!rawSettings.apiKeys && !rawSettings.models && !rawSettings.provider)) {
        throw new Error('文件格式不匹配，请选择由 Lumina 导出的 .json 备份文件。');
      }
      const restored = mergeSettings(rawSettings);
      hydrateForm(restored);
      const saved = collectForm();
      chrome.storage.local.set({ luminaSettings: saved }, () => {
        const count = countConfiguredSecrets(saved);
        backupStatus.className = 'test-msg ok';
        backupStatus.textContent = `已一键恢复配置并自动保存（含 ${count} 项 API 密钥，所有配置立即生效）。`;
        refreshProviderIndicators();
        clearDirty('已导入并保存配置');
      });
    } catch (err) {
      backupStatus.className = 'test-msg err';
      backupStatus.textContent = err?.message || '配置文件解析失败，请检查文件是否为有效的 JSON 备份。';
    }
  };
  reader.readAsText(file);
});

function base64ToUint8Array(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function stopTtsPlayback() {
  ttsTestSeq += 1;
  if (currentTtsAudio) {
    currentTtsAudio.onended = null;
    currentTtsAudio.onerror = null;
    currentTtsAudio.pause();
    currentTtsAudio = null;
  }
  if (currentTtsBlobUrl) {
    try {
      URL.revokeObjectURL(currentTtsBlobUrl);
    } catch {
      // ignore
    }
    currentTtsBlobUrl = null;
  }
  testUtterances = [];
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
  activeTtsLang = null;
  const ttsSection = $('ttsSection');
  if (ttsSection) ttsSection.classList.remove('is-auditioning');
  if ($('testTtsEnUsBtn')) $('testTtsEnUsBtn').textContent = '测试美音';
  if ($('testTtsEnGbBtn')) $('testTtsEnGbBtn').textContent = '测试英音';
  if ($('testTtsZhBtn')) $('testTtsZhBtn').textContent = '测试中文';
  if ($('testTtsMixBtn')) $('testTtsMixBtn').textContent = '测试混读';
}

function pickSystemVoice(voices, targetLang) {
  const lower = String(targetLang || 'en-US').toLowerCase();
  const isZh = lower.startsWith('zh');
  const isGb = lower === 'en-gb';
  const qualityRe = /natural|enhanced|google|daniel|serena|martha|samantha|alex|ting-ting|tingting|mei-jia|xiaoxiao|yunxi/i;
  if (!isZh) {
    const exactCode = isGb ? 'en-gb' : 'en-us';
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
}

function runTtsTest(langKey) {
  if (activeTtsLang === langKey) {
    stopTtsPlayback();
    ttsTestStatusEl.className = 'test-msg';
    ttsTestStatusEl.textContent = '已停止朗读';
    return;
  }

  stopTtsPlayback();
  const next = collectForm();
  const isEnUs = langKey === 'en-us';
  const isEnGb = langKey === 'en-gb';
  const isMix = langKey === 'mix';
  const voicePersona = next.tts.voicePersona || 'Kore';
  const defaultEnglishAccent = next.tts.englishAccent === 'en-GB' ? 'en-GB' : 'en-US';
  const lang = isEnGb ? 'en-GB' : isEnUs ? 'en-US' : 'zh-CN';
  const englishAccent = isEnGb ? 'en-GB' : isEnUs ? 'en-US' : defaultEnglishAccent;
  const labelText = isMix ? '混读' : isEnGb ? '英音' : isEnUs ? '美音' : '中文';
  const btnId = isMix ? 'testTtsMixBtn' : isEnGb ? 'testTtsEnGbBtn' : isEnUs ? 'testTtsEnUsBtn' : 'testTtsZhBtn';
  const sampleText = isMix
    ? '好的工具应当安静克制，让 clarity and focus 融入每一次划词阅读。'
    : isEnGb
      ? 'Precision and restraint turn software into an effortless, rather remarkable instrument.'
      : isEnUs
        ? 'Precision and restraint turn software into an effortless instrument.'
        : '极简与克制，让阅读与翻译在指尖自然流淌。';

  const isEdgeTts = next.tts.engine === 'edge-tts';
  const isGoogleFree = next.tts.engine === 'google-free-tts';
  const isBaiduFree = next.tts.engine === 'baidu-free-tts';
  const isGeminiTts = next.tts.engine === 'gemini-tts';
  const edgeVoice = next.tts.edgeVoice || 'en-US-AvaMultilingualNeural';
  const geminiTtsModel = next.tts.geminiTtsModel || 'gemini-3.8-flash-lite-tts';

  chrome.storage.local.set({ luminaSettings: next }, async () => {
    const reqId = ttsTestSeq;
    if (isGeminiTts) {
      await ensureHostPermission(next.endpoints.geminiTts);
    }
    if (reqId !== ttsTestSeq) return;
    activeTtsLang = langKey;
    const ttsSection = $('ttsSection');
    if (ttsSection) ttsSection.classList.add('is-auditioning');
    $(btnId).textContent = `停止${labelText}`;
    ttsTestStatusEl.className = 'test-msg';
    ttsTestStatusEl.textContent = isEdgeTts
      ? `正在请求微软神经语音（免 Key · ${edgeVoice.replace(/^(en-US|zh-CN|en-GB)-|MultilingualNeural$|Neural$/g, '')} · ${labelText}）…`
      : isGoogleFree
        ? `正在请求 Google 免费云端语音（免 Key · ${labelText}）…`
        : isBaiduFree
          ? `正在请求百度免费云端语音（免 Key · ${labelText}）…`
          : isGeminiTts
            ? `正在请求 Gemini-TTS（${geminiTtsModel} · ${voicePersona} · ${labelText}）…`
            : isMix
              ? `正在并行合成 Chirp 3: HD · ${voicePersona}（中文 + ${englishAccent === 'en-GB' ? '英音' : '美音'}混读）…`
              : `正在请求 Google Cloud TTS（Chirp 3: HD · ${voicePersona} · ${labelText}）…`;

    const startedAt = Date.now();
    chrome.runtime.sendMessage(
      {
        type: 'LUMINA_TTS',
        payload: {
          text: sampleText,
          lang,
          englishAccent,
          voicePersona,
          edgeVoice,
          ttsEngine: next.tts.engine,
          geminiTtsModel,
          ttsStylePrompt: next.tts.ttsStylePrompt,
          bypassCache: true
        }
      },
      (res) => {
        if (reqId !== ttsTestSeq) return;
        if (chrome.runtime.lastError || !res?.ok) {
          stopTtsPlayback();
          ttsTestStatusEl.className = 'test-msg err';
          ttsTestStatusEl.textContent = res?.error || chrome.runtime.lastError?.message || '语音合成失败';
          return;
        }
        if (res.data?.fallbackToSystemTts || !res.data?.audioContent) {
          if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
            stopTtsPlayback();
            ttsTestStatusEl.className = 'test-msg err';
            ttsTestStatusEl.textContent = '未配置云端 TTS，且当前浏览器不支持系统语音。';
            return;
          }
          window.speechSynthesis.cancel();
          const voices = window.speechSynthesis.getVoices();
          const queue =
            Array.isArray(res.data?.segments) && res.data.segments.length > 0
              ? res.data.segments
              : [{ lang, text: sampleText }];
          const rate = Math.min(1.6, Math.max(0.65, Number(res.data?.speakingRate || 1.0)));
          ttsTestStatusEl.className = 'test-msg ok';
          ttsTestStatusEl.textContent = `${res.data?.reason || '未配置云端 TTS，已降级为系统自带语音'}（正在朗读${labelText}）`;
          testUtterances = [];
          queue.forEach((seg, idx) => {
            const utter = new SpeechSynthesisUtterance(seg.text);
            const targetLang = seg.lang && seg.lang.startsWith('zh')
              ? 'zh-CN'
              : (seg.lang === 'en-GB' || (!seg.lang && englishAccent === 'en-GB') ? 'en-GB' : englishAccent);
            utter.lang = targetLang;
            utter.rate = rate;
            const preferred = pickSystemVoice(voices, targetLang);
            if (preferred) utter.voice = preferred;
            utter.onend = () => {
              testUtterances = testUtterances.filter((u) => u !== utter);
              if (idx === queue.length - 1 && reqId === ttsTestSeq) {
                stopTtsPlayback();
                ttsTestStatusEl.className = 'test-msg ok';
                ttsTestStatusEl.textContent = `${labelText}系统自带语音朗读完成（推荐使用微软免费神经语音，或配置 GCP TTS / Gemini-TTS）`;
              }
            };
            utter.onerror = () => {
              testUtterances = testUtterances.filter((u) => u !== utter);
              if (reqId === ttsTestSeq) stopTtsPlayback();
            };
            testUtterances.push(utter);
            window.speechSynthesis.speak(utter);
          });
          return;
        }
        const elapsed = Date.now() - startedAt;
        const segNote = res.data.bilingualStitched ? ` · ${res.data.segmentCount} 段无缝拼接` : '';
        ttsTestStatusEl.className = 'test-msg ok';
        ttsTestStatusEl.textContent = `正在播放${labelText}：${res.data.voiceName}${segNote}（${elapsed}ms）`;

        const safeMime = res.data.mimeType === 'audio/mp3' ? 'audio/mpeg' : (res.data.mimeType || 'audio/mpeg');
        const blob = new Blob([base64ToUint8Array(res.data.audioContent)], { type: safeMime });
        const blobUrl = URL.createObjectURL(blob);
        const audio = new Audio(blobUrl);
        if (typeof res.data.playbackRate === 'number' && Number.isFinite(res.data.playbackRate) && res.data.playbackRate > 0) {
          audio.playbackRate = Math.min(2.0, Math.max(0.6, res.data.playbackRate));
        }
        currentTtsAudio = audio;
        currentTtsBlobUrl = blobUrl;
        audio.onended = () => {
          if (reqId !== ttsTestSeq) return;
          stopTtsPlayback();
          ttsTestStatusEl.className = 'test-msg ok';
          ttsTestStatusEl.textContent = `${labelText}朗读测试通过（${res.data.voiceName}${segNote}）`;
        };
        audio.onerror = () => {
          if (reqId !== ttsTestSeq) return;
          stopTtsPlayback();
          ttsTestStatusEl.className = 'test-msg err';
          ttsTestStatusEl.textContent = '音频播放失败，请检查系统音量或重试。';
        };
        audio.play().catch(() => {
          if (reqId !== ttsTestSeq) return;
          stopTtsPlayback();
          ttsTestStatusEl.className = 'test-msg err';
          ttsTestStatusEl.textContent = '浏览器阻止了自动播放，请再次点击测试按钮。';
        });
      }
    );
  });
}

$('testTtsEnUsBtn').addEventListener('click', () => runTtsTest('en-us'));
$('testTtsEnGbBtn').addEventListener('click', () => runTtsTest('en-gb'));
$('testTtsZhBtn').addEventListener('click', () => runTtsTest('zh'));
$('testTtsMixBtn').addEventListener('click', () => runTtsTest('mix'));

// Localized cursor border spotlight on provider cards (zero 3D tilt, rAF-coalesced)
document.querySelectorAll('.provider-card').forEach((card) => {
  let rafId = null;
  let lastX = 0;
  let lastY = 0;
  card.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    lastX = e.clientX;
    lastY = e.clientY;
    if (rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      card.style.setProperty('--mx', `${(lastX - rect.left).toFixed(1)}px`);
      card.style.setProperty('--my', `${(lastY - rect.top).toFixed(1)}px`);
      card.style.setProperty('--spot-opacity', '1');
    });
  }, { passive: true });
  card.addEventListener('pointerleave', () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    card.style.setProperty('--spot-opacity', '0');
  }, { passive: true });
});
