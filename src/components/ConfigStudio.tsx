import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Volume2,
  Square,
  CheckCircle2,
  AlertCircle,
  Loader2,
  PlugZap,
  AudioLines,
  Check,
  ChevronDown,
  ArrowRight,
} from 'lucide-react';
import {
  DEFAULT_ENDPOINTS,
  DEFAULT_GEMINI_TTS_ENDPOINT,
  DEEPSEEK_THINKING_OPTIONS,
  EDGE_TTS_VOICES,
  QWEN_THINKING_OPTIONS,
  ENDPOINT_PRESETS,
  GEMINI_TTS_MODEL_OPTIONS,
  MODEL_OPTIONS,
  TARGET_LANGUAGES,
  TRANSLATION_STYLES,
  TTS_STYLE_PRESETS,
  UNIFIED_BILINGUAL_VOICES,
  type DeepSeekThinkingMode,
  type EnglishAccent,
  type QwenThinkingMode,
  type TtsEngineId,
  type ExtensionConfig,
  type ProviderId,
  type ServerCapabilities,
} from '../types';
import {
  BorderBeamOverlay,
  ElasticPillIndicator,
  SpotlightOverlay,
  useElasticPill,
  useSpotlightPointer,
} from './GlassMotionPrimitives';
import {
  clearDictUserOverlay,
  countDictUserOverlays,
  deleteDictUserOverlay,
  listDictUserOverlays,
  type DictUserOverlayRecord,
} from '../shared/db/luminaDb';

interface ConfigStudioProps {
  config: ExtensionConfig;
  capabilities: ServerCapabilities | null;
  onChange: (patch: Partial<ExtensionConfig>) => void;
  onAuditionVoice: (langKey: 'en-us' | 'en-gb' | 'zh' | 'mix', text: string, lang: string) => Promise<void>;
  auditioningLang: 'en-us' | 'en-gb' | 'zh' | 'mix' | null;
  ttsEngineLabel: string;
}

interface ModelTestState {
  status: 'idle' | 'testing' | 'ok' | 'error';
  message: string;
  latencyMs?: number;
  sampleOutput?: string;
}

type StudioMainTab = 'general' | 'models' | 'tts';
type KeyedProviderId = 'deepseek' | 'gemini' | 'qwen' | 'youdao' | 'custom-openai';

const MAIN_TABS: Array<{ id: StudioMainTab; label: string }> = [
  { id: 'general', label: '常规与偏好' },
  { id: 'models', label: '模型与接口' },
  { id: 'tts', label: '语音朗读' },
];

const KEYED_PROVIDER_TABS: Array<{ id: KeyedProviderId; label: string; fullTitle: string }> = [
  { id: 'deepseek', label: 'DeepSeek', fullTitle: 'DeepSeek（1M 上下文 / 384K 输出）' },
  { id: 'gemini', label: 'Gemini', fullTitle: 'Google Gemini' },
  { id: 'qwen', label: '通义千问', fullTitle: 'Alibaba Qwen（千问 AI 平台）' },
  { id: 'youdao', label: '有道翻译', fullTitle: '有道翻译（Youdao OpenAPI v3）' },
  { id: 'custom-openai', label: '自定义聚合', fullTitle: '自定义 OpenAI 兼容通道（OpenRouter / Ollama 等）' },
];

const KEYED_PROVIDER_SET = new Set<string>(KEYED_PROVIDER_TABS.map((t) => t.id));

const TTS_ENGINE_TABS: Array<{ id: TtsEngineId; label: string }> = [
  { id: 'edge-tts', label: '微软免费 · 免 Key' },
  { id: 'google-cloud-tts', label: 'Google Cloud TTS' },
  { id: 'gemini-tts', label: 'Gemini-TTS' },
];

const TRIGGER_MODES = [
  { id: 'icon', label: '划词显标' },
  { id: 'instant', label: '划词即译' },
  { id: 'alt', label: 'Alt + 划词' },
] as const;

const FEMALE_VOICES = UNIFIED_BILINGUAL_VOICES.filter((v) => v.gender === '女声');
const MALE_VOICES = UNIFIED_BILINGUAL_VOICES.filter((v) => v.gender === '男声');
const EDGE_FEMALE_VOICES = EDGE_TTS_VOICES.filter((v) => v.gender === '女声');
const EDGE_MALE_VOICES = EDGE_TTS_VOICES.filter((v) => v.gender === '男声');

export const ConfigStudio: React.FC<ConfigStudioProps> = React.memo(({
  config,
  capabilities,
  onChange,
  onAuditionVoice,
  auditioningLang,
  ttsEngineLabel,
}) => {
  const [activeMainTab, setActiveMainTab] = useState<StudioMainTab>('general');
  const [activeModelTab, setActiveModelTab] = useState<KeyedProviderId>(() =>
    KEYED_PROVIDER_SET.has(config.provider) ? (config.provider as KeyedProviderId) : 'deepseek',
  );
  const [testState, setTestState] = useState<ModelTestState>({ status: 'idle', message: '' });
  const [freeTestState, setFreeTestState] = useState<ModelTestState & { provider?: 'bing' | 'google' }>({
    status: 'idle',
    message: '',
  });

  // Sliding elastic pills for top tab bar + inner segmented controls
  const mainTabTrackRef = useRef<HTMLDivElement | null>(null);
  const modelProviderTrackRef = useRef<HTMLDivElement | null>(null);
  const triggerTrackRef = useRef<HTMLDivElement | null>(null);
  const ttsEngineTrackRef = useRef<HTMLDivElement | null>(null);
  const accentTrackRef = useRef<HTMLDivElement | null>(null);

  const mainTabPillRef = useElasticPill(mainTabTrackRef, activeMainTab);
  const modelProviderPillRef = useElasticPill(modelProviderTrackRef, activeModelTab, {
    deps: [activeMainTab],
  });
  const triggerPillRef = useElasticPill(triggerTrackRef, config.triggerMode, {
    deps: [activeMainTab],
  });
  const ttsEnginePillRef = useElasticPill(ttsEngineTrackRef, config.ttsEngine, {
    deps: [activeMainTab],
  });
  const accentPillRef = useElasticPill(accentTrackRef, config.englishAccent, {
    deps: [activeMainTab],
  });

  // Localized border spotlight only — zero tilt on form controls
  const studioSpotlight = useSpotlightPointer<HTMLDivElement>({ tiltDeg: 0 });
  const testAbortRef = useRef<AbortController | null>(null);
  const freeTestAbortRef = useRef<AbortController | null>(null);

  const activeModelValue =
    activeModelTab === 'gemini'
      ? config.geminiModel
      : activeModelTab === 'deepseek'
        ? config.deepseekModel
        : activeModelTab === 'qwen'
          ? config.qwenModel
          : activeModelTab === 'custom-openai'
            ? config.customOpenAiModel
            : config.youdaoDomain;

  const activeEndpointValue =
    activeModelTab === 'gemini'
      ? config.geminiEndpoint
      : activeModelTab === 'deepseek'
        ? config.deepseekEndpoint
        : activeModelTab === 'qwen'
          ? config.qwenEndpoint
          : activeModelTab === 'custom-openai'
            ? config.customOpenAiEndpoint
            : config.youdaoEndpoint;

  const setActiveModel = useCallback(
    (value: string) => {
      if (activeModelTab === 'gemini') onChange({ geminiModel: value });
      else if (activeModelTab === 'deepseek') onChange({ deepseekModel: value });
      else if (activeModelTab === 'qwen') onChange({ qwenModel: value });
      else if (activeModelTab === 'custom-openai') onChange({ customOpenAiModel: value });
      else if (activeModelTab === 'youdao') onChange({ youdaoDomain: value });
    },
    [activeModelTab, onChange],
  );

  const setActiveEndpoint = useCallback(
    (value: string) => {
      if (activeModelTab === 'gemini') onChange({ geminiEndpoint: value });
      else if (activeModelTab === 'deepseek') onChange({ deepseekEndpoint: value });
      else if (activeModelTab === 'qwen') onChange({ qwenEndpoint: value });
      else if (activeModelTab === 'custom-openai') onChange({ customOpenAiEndpoint: value });
      else if (activeModelTab === 'youdao') onChange({ youdaoEndpoint: value });
    },
    [activeModelTab, onChange],
  );

  useEffect(() => {
    testAbortRef.current?.abort();
    testAbortRef.current = null;
    setTestState({ status: 'idle', message: '' });
  }, [activeModelTab, activeModelValue, activeEndpointValue, config.deepseekThinking, config.qwenThinking, config.customOpenAiThinking]);

  useEffect(() => {
    return () => {
      testAbortRef.current?.abort();
      freeTestAbortRef.current?.abort();
    };
  }, []);

  const isProviderReady = useCallback(
    (pid: KeyedProviderId): boolean => {
      if (!capabilities) return false;
      if (pid === 'deepseek') return Boolean(capabilities.deepseek);
      if (pid === 'gemini') return Boolean(capabilities.gemini);
      if (pid === 'qwen') return Boolean(capabilities.qwen);
      if (pid === 'youdao') return Boolean(capabilities.youdao);
      if (pid === 'custom-openai') {
        return Boolean(
          config.customOpenAiEndpoint &&
            /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?/i.test(config.customOpenAiEndpoint.trim()),
        );
      }
      return false;
    },
    [capabilities, config.customOpenAiEndpoint],
  );

  const readyProviderCount = useMemo(
    () => KEYED_PROVIDER_TABS.filter((t) => isProviderReady(t.id)).length,
    [isProviderReady],
  );

  const presetList = MODEL_OPTIONS[activeModelTab];
  const matchedPreset = useMemo(
    () => presetList.find((m) => m.id === activeModelValue),
    [presetList, activeModelValue],
  );
  const matchedGeminiTts = useMemo(
    () => GEMINI_TTS_MODEL_OPTIONS.find((m) => m.id === config.geminiTtsModel),
    [config.geminiTtsModel],
  );
  const endpointPresets = ENDPOINT_PRESETS[activeModelTab];
  const isYoudao = activeModelTab === 'youdao';
  const isDeepSeek = activeModelTab === 'deepseek';
  const isQwen = activeModelTab === 'qwen';
  const isCustomOpenAi = activeModelTab === 'custom-openai';
  const isQwenMt = isQwen && /^qwen-mt/i.test(activeModelValue.trim());
  const isGemini38Tts = /^gemini-3\.8-/i.test(config.geminiTtsModel.trim());
  const activeModelMeta = KEYED_PROVIDER_TABS.find((t) => t.id === activeModelTab) || KEYED_PROVIDER_TABS[0];

  const handleTestConnectivity = useCallback(async () => {
    testAbortRef.current?.abort();
    const controller = new AbortController();
    testAbortRef.current = controller;

    setTestState({ status: 'testing', message: '正在测试接口连通性…' });
    try {
      const res = await fetch('/api/test-model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          provider: activeModelTab,
          model: activeModelValue.trim(),
          endpoint: activeEndpointValue.trim(),
          deepseekThinking: config.deepseekThinking,
          qwenThinking: config.qwenThinking,
          customOpenAiTemperature: config.customOpenAiTemperature,
          customOpenAiThinking: config.customOpenAiThinking,
        }),
      });
      if (controller.signal.aborted) return;
      const data = await res.json();
      if (controller.signal.aborted) return;
      if (!res.ok || !data.ok) {
        setTestState({
          status: 'error',
          message: data.error || `连接失败（HTTP ${res.status}）`,
        });
        return;
      }
      setTestState({
        status: 'ok',
        message: data.fallbackNotice ? `${data.fallbackNotice}（${data.model}）` : `已连通（${data.model}）`,
        latencyMs: typeof data.latencyMs === 'number' ? data.latencyMs : undefined,
        sampleOutput: data.sampleOutput,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setTestState({
        status: 'error',
        message: '网络请求异常，未能连接到测试服务。',
      });
    }
  }, [
    activeEndpointValue,
    activeModelTab,
    activeModelValue,
    config.customOpenAiTemperature,
    config.customOpenAiThinking,
    config.deepseekThinking,
    config.qwenThinking,
  ]);

  const [overlayCount, setOverlayCount] = useState<number>(0);
  const [overlayEntries, setOverlayEntries] = useState<DictUserOverlayRecord[]>([]);
  const [overlayOpen, setOverlayOpen] = useState<boolean>(false);
  const [overlayStatus, setOverlayStatus] = useState<{ kind: 'idle' | 'ok' | 'err'; text: string } | null>(null);
  const [overlayClearArmed, setOverlayClearArmed] = useState<boolean>(false);
  const overlayClearTimerRef = useRef<number | null>(null);

  const refreshOverlayData = useCallback(async (withList: boolean) => {
    try {
      if (withList) {
        const list = await listDictUserOverlays({ limit: 200 });
        setOverlayEntries(list);
        setOverlayCount(list.length);
      } else {
        const c = await countDictUserOverlays();
        setOverlayCount(c);
      }
    } catch {
      // ignore IndexedDB unavailability
    }
  }, []);

  useEffect(() => {
    if (activeMainTab === 'general') {
      void refreshOverlayData(overlayOpen);
    }
  }, [activeMainTab, overlayOpen, refreshOverlayData]);

  useEffect(() => {
    return () => {
      if (overlayClearTimerRef.current !== null) {
        window.clearTimeout(overlayClearTimerRef.current);
      }
    };
  }, []);

  const resetOverlayClearConfirm = useCallback(() => {
    setOverlayClearArmed(false);
    if (overlayClearTimerRef.current !== null) {
      window.clearTimeout(overlayClearTimerRef.current);
      overlayClearTimerRef.current = null;
    }
  }, []);

  const handleToggleOverlayWriteback = useCallback(() => {
    const nextEnabled = !config.dictOverlayWriteback;
    onChange({ dictOverlayWriteback: nextEnabled });
    setOverlayStatus({
      kind: 'ok',
      text: nextEnabled
        ? '已开启智能补缺回写：仅将有道与 AI 大模型查到的新词/缺失字段存入隔离层，绝不修改原始权威词库。'
        : '已关闭智能补缺回写：恢复纯原始权威词库查询，已有扩展词条不会生效（可随时再次开启或清空）。',
    });
  }, [config.dictOverlayWriteback, onChange]);

  const handleDeleteOverlayWord = useCallback(
    async (word: string) => {
      try {
        await deleteDictUserOverlay(word);
        await refreshOverlayData(true);
        setOverlayStatus({ kind: 'ok', text: `已删除扩展词条「${word}」，原始权威词库不受影响。` });
      } catch {
        setOverlayStatus({ kind: 'err', text: '删除扩展词条失败，请重试。' });
      }
    },
    [refreshOverlayData],
  );

  const handleExportOverlay = useCallback(async () => {
    resetOverlayClearConfirm();
    try {
      const entries = await listDictUserOverlays({ limit: 5000 });
      if (entries.length === 0) {
        setOverlayStatus({ kind: 'idle', text: '当前扩展词库为空，暂无可导出的词条。' });
        return;
      }
      const payload = {
        app: 'Lumina Translate',
        store: 'dict_user_overlay',
        exportedAt: new Date().toISOString(),
        count: entries.length,
        entries,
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
      setOverlayStatus({ kind: 'ok', text: `已导出 ${entries.length} 条本地扩展词库记录（lumina-dict-overlay.json）。` });
    } catch {
      setOverlayStatus({ kind: 'err', text: '导出本地扩展词库失败。' });
    }
  }, [resetOverlayClearConfirm]);

  const handleClearOverlay = useCallback(async () => {
    if (!overlayClearArmed) {
      setOverlayClearArmed(true);
      setOverlayStatus({
        kind: 'err',
        text: '再次点击「确认清空」将删除全部扩展词条，原始 38,626 权威词库不受影响（4 秒后自动取消）。',
      });
      overlayClearTimerRef.current = window.setTimeout(() => {
        resetOverlayClearConfirm();
        setOverlayStatus({ kind: 'idle', text: '已取消清空操作。' });
      }, 4000);
      return;
    }
    resetOverlayClearConfirm();
    try {
      await clearDictUserOverlay();
      setOverlayEntries([]);
      setOverlayCount(0);
      setOverlayStatus({ kind: 'ok', text: '已清空本地扩展隔离层，原始权威词库完好无损。' });
    } catch {
      setOverlayStatus({ kind: 'err', text: '清空扩展词库失败。' });
    }
  }, [overlayClearArmed, resetOverlayClearConfirm]);

  const handleTestFreeProvider = useCallback(async (provider: 'bing' | 'google') => {
    freeTestAbortRef.current?.abort();
    const controller = new AbortController();
    freeTestAbortRef.current = controller;
    const label = provider === 'bing' ? '必应翻译' : 'Google 翻译';

    setFreeTestState({ status: 'testing', provider, message: `正在测试${label}连通性…` });
    try {
      const res = await fetch('/api/test-model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          provider,
          model: provider === 'bing' ? 'bing-web-free' : 'google-gtx-free',
          endpoint: DEFAULT_ENDPOINTS[provider],
        }),
      });
      if (controller.signal.aborted) return;
      const data = await res.json();
      if (controller.signal.aborted) return;
      if (!res.ok || !data.ok) {
        setFreeTestState({
          status: 'error',
          provider,
          message: data.error || `${label}连接失败（HTTP ${res.status}）`,
        });
        return;
      }
      setFreeTestState({
        status: 'ok',
        provider,
        message: data.fallbackNotice
          ? `${data.fallbackNotice}（${data.model}）`
          : `${label}可用（${data.model}）`,
        latencyMs: typeof data.latencyMs === 'number' ? data.latencyMs : undefined,
        sampleOutput: data.sampleOutput,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setFreeTestState({
        status: 'error',
        provider,
        message: `网络请求异常，未能测试${label}。`,
      });
    }
  }, []);

  const handleJumpToProviderModels = useCallback(() => {
    if (KEYED_PROVIDER_SET.has(config.provider)) {
      setActiveModelTab(config.provider as KeyedProviderId);
    }
    setActiveMainTab('models');
  }, [config.provider]);

  const handleTestEnUsTts = useCallback(() => {
    onAuditionVoice(
      'en-us',
      'Precision and restraint turn software into an effortless instrument.',
      'en-US',
    );
  }, [onAuditionVoice]);

  const handleTestEnGbTts = useCallback(() => {
    onAuditionVoice(
      'en-gb',
      'Clarity and thoughtful typography make bilingual reading feel remarkably natural.',
      'en-GB',
    );
  }, [onAuditionVoice]);

  const handleTestZhTts = useCallback(() => {
    onAuditionVoice(
      'zh',
      '极简与克制，让阅读与翻译在指尖自然流淌。',
      'zh-CN',
    );
  }, [onAuditionVoice]);

  const handleTestMixTts = useCallback(() => {
    onAuditionVoice(
      'mix',
      '好的工具应当安静克制，让 clarity and focus 融入每一次划词阅读。',
      'zh-CN',
    );
  }, [onAuditionVoice]);

  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);
  const [voiceMenuFlipUp, setVoiceMenuFlipUp] = useState(false);
  const voiceMenuRef = useRef<HTMLDivElement | null>(null);
  const voiceTriggerRef = useRef<HTMLButtonElement | null>(null);

  const toggleVoiceMenu = useCallback(() => {
    setVoiceMenuOpen((prev) => {
      const next = !prev;
      if (next && voiceTriggerRef.current) {
        const rect = voiceTriggerRef.current.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom;
        setVoiceMenuFlipUp(spaceBelow < 320 && rect.top > spaceBelow);
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (activeMainTab !== 'tts') setVoiceMenuOpen(false);
  }, [activeMainTab]);

  useEffect(() => {
    if (!voiceMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (voiceMenuRef.current && !voiceMenuRef.current.contains(e.target as Node)) {
        setVoiceMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setVoiceMenuOpen(false);
        voiceTriggerRef.current?.focus();
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        if (config.ttsEngine === 'edge-tts') {
          const idx = EDGE_TTS_VOICES.findIndex((v) => v.id === config.edgeVoice);
          const last = EDGE_TTS_VOICES.length - 1;
          const nextIdx =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? last
                : e.key === 'ArrowDown'
                  ? (idx + 1) % EDGE_TTS_VOICES.length
                  : (idx - 1 + EDGE_TTS_VOICES.length) % EDGE_TTS_VOICES.length;
          const nextVoice = EDGE_TTS_VOICES[nextIdx];
          if (nextVoice) onChange({ edgeVoice: nextVoice.id });
        } else {
          const idx = UNIFIED_BILINGUAL_VOICES.findIndex((v) => v.id === config.voicePersona);
          const last = UNIFIED_BILINGUAL_VOICES.length - 1;
          const nextIdx =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? last
                : e.key === 'ArrowDown'
                  ? (idx + 1) % UNIFIED_BILINGUAL_VOICES.length
                  : (idx - 1 + UNIFIED_BILINGUAL_VOICES.length) % UNIFIED_BILINGUAL_VOICES.length;
          const nextVoice = UNIFIED_BILINGUAL_VOICES[nextIdx];
          if (nextVoice) onChange({ voicePersona: nextVoice.id });
        }
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [config.edgeVoice, config.ttsEngine, config.voicePersona, onChange, voiceMenuOpen]);

  const activeVoiceOption = useMemo(
    () => UNIFIED_BILINGUAL_VOICES.find((v) => v.id === config.voicePersona) || UNIFIED_BILINGUAL_VOICES[0],
    [config.voicePersona],
  );
  const activeEdgeVoiceOption = useMemo(
    () => EDGE_TTS_VOICES.find((v) => v.id === config.edgeVoice) || EDGE_TTS_VOICES[0],
    [config.edgeVoice],
  );
  const isEdgeTts = config.ttsEngine === 'edge-tts';

  return (
    <section id="studio" className="py-20 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
      <div className="mx-auto max-w-[1160px] px-6 lg:px-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-8">
          <div className="max-w-2xl">
            <h2 className="font-display text-[28px] md:text-[32px] font-semibold tracking-[-0.025em] text-slate-950 dark:text-white">
              翻译引擎与多引擎神经语音配置
            </h2>
            <p className="mt-2 text-[15px] leading-relaxed text-slate-600 dark:text-slate-400">
              按上方标签快速切换常用偏好、大模型与词典接口、多引擎神经语音朗读；所有配置导出 Chrome 扩展时自动写入默认参数。
            </p>
          </div>

          {/* Plan A: Top Horizontal Segmented Tab Bar (R=16, b=1, p=6 -> d=7 <= 0.5R=8 -> r=9px) */}
          <div
            ref={mainTabTrackRef}
            className="liquid-segment gm-pill-track grid grid-cols-3 gap-1 p-1.5 rounded-2xl w-full md:w-auto md:min-w-[390px] shrink-0"
            role="tablist"
            aria-label="配置中心分类"
          >
            <ElasticPillIndicator pillRef={mainTabPillRef} variant="segment" className="rounded-[9px]" />
            {MAIN_TABS.map((tab) => {
              const isSelected = activeMainTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  data-pill-key={tab.id}
                  aria-selected={isSelected}
                  onClick={() => setActiveMainTab(tab.id)}
                  className={`relative z-10 py-2 px-3 rounded-[9px] text-[13px] font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                    isSelected
                      ? 'text-slate-950 dark:text-white font-semibold'
                      : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.id === 'models' && (
                    <span
                      className={`text-[11px] font-mono tabular-nums ${
                        isSelected ? 'text-[#0071e3] dark:text-[#60aeff]' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {readyProviderCount}/{KEYED_PROVIDER_TABS.length}
                    </span>
                  )}
                  {tab.id === 'tts' && auditioningLang !== null && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-[#0071e3] dark:bg-[#60aeff] animate-pulse"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Unified Single-Elevation Configuration Deck */}
        <div
          onPointerMove={studioSpotlight.onPointerMove}
          onPointerLeave={studioSpotlight.onPointerLeave}
          className="crystal-panel rounded-[28px] p-6 sm:p-8 lg:p-10"
        >
          <SpotlightOverlay />

          {/* TAB 1: General & Preferences */}
          {activeMainTab === 'general' && (
            <div role="tabpanel" className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-start">
              {/* Left: Core Engine & Translation Preferences */}
              <div className="space-y-6">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-display text-[16px] font-semibold text-slate-950 dark:text-white">
                    默认翻译引擎与偏好
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    实时作用于上方划词演示与导出配置
                  </span>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="studio-default-provider" className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      首选翻译引擎
                    </label>
                    {KEYED_PROVIDER_SET.has(config.provider) && (
                      <button
                        type="button"
                        onClick={handleJumpToProviderModels}
                        className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#0071e3] dark:text-[#60aeff] hover:underline cursor-pointer"
                      >
                        <span>配置当前引擎模型</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <select
                    id="studio-default-provider"
                    value={config.provider}
                    onChange={(e) => {
                      const next = e.target.value as ProviderId;
                      onChange({ provider: next });
                      if (KEYED_PROVIDER_SET.has(next)) {
                        setActiveModelTab(next as KeyedProviderId);
                      }
                    }}
                    className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                  >
                    <optgroup label="AI 大模型与词典" className="bg-white dark:bg-slate-900">
                      <option value="deepseek">DeepSeek（默认 deepseek-flash）</option>
                      <option value="youdao">有道翻译 (Youdao OpenAPI v3)</option>
                      <option value="gemini">Google Gemini</option>
                      <option value="qwen">Alibaba Qwen (通义千问)</option>
                      <option value="custom-openai">自定义 OpenAI 兼容（OpenRouter / Ollama 等）</option>
                    </optgroup>
                    <optgroup label="免配置免费引擎（零 Key）" className="bg-white dark:bg-slate-900">
                      <option value="bing">必应翻译（免费直连 · 国内稳定）</option>
                      <option value="google">Google 翻译（免费直连 · 不可达自动切必应）</option>
                    </optgroup>
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">默认目标语言</span>
                    <select
                      value={config.targetLang}
                      onChange={(e) => onChange({ targetLang: e.target.value })}
                      className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                    >
                      {TARGET_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code} className="bg-white dark:bg-slate-900">
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">译文风格</span>
                    <select
                      value={config.style}
                      onChange={(e) => onChange({ style: e.target.value as ExtensionConfig['style'] })}
                      className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                    >
                      {TRANSLATION_STYLES.map((s) => (
                        <option key={s.id} value={s.id} className="bg-white dark:bg-slate-900">
                          {s.label} — {s.desc}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    流式实时输出（SSE Streaming）
                  </span>
                  <select
                    value={config.streamingEnabled === false ? 'off' : 'on'}
                    onChange={(e) => onChange({ streamingEnabled: e.target.value !== 'off' })}
                    className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                  >
                    <option value="on" className="bg-white dark:bg-slate-900">
                      开启（默认 · 首字秒出，自动剥离思考过程）
                    </option>
                    <option value="off" className="bg-white dark:bg-slate-900">
                      关闭（整段等待返回后再渲染）
                    </option>
                  </select>
                </label>
              </div>

              {/* Right: Interaction Trigger, Popover Font Size & Free Zero-Key Engines */}
              <div className="space-y-6 lg:pl-8 lg:border-l lg:border-slate-900/[0.06] lg:dark:border-white/[0.08]">
                <div className="space-y-2.5">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300 block">划词触发交互</span>
                  <div
                    ref={triggerTrackRef}
                    className="liquid-segment gm-pill-track grid grid-cols-3 gap-1 p-1 rounded-xl"
                  >
                    <ElasticPillIndicator pillRef={triggerPillRef} variant="segment" className="rounded-[7px]" />
                    {TRIGGER_MODES.map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        data-pill-key={mode.id}
                        onClick={() => onChange({ triggerMode: mode.id })}
                        className={`relative z-10 py-2 px-2.5 rounded-[7px] text-xs font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                          config.triggerMode === mode.id
                            ? 'text-slate-950 dark:text-white'
                            : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'
                        }`}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="studio-popover-font-size"
                      className="text-xs font-medium text-slate-600 dark:text-slate-300"
                    >
                      划词弹窗字体大小
                    </label>
                    <span className="font-mono text-xs font-medium text-[#0071e3] dark:text-[#60aeff] tabular-nums">
                      {config.popoverFontSize ?? 14} px
                    </span>
                  </div>
                  <input
                    id="studio-popover-font-size"
                    type="range"
                    min={12}
                    max={20}
                    step={1}
                    value={config.popoverFontSize ?? 14}
                    onChange={(e) => onChange({ popoverFontSize: Number(e.target.value) })}
                    className="w-full accent-[#0071e3] cursor-pointer"
                  />
                  <div className="flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500">
                    <span>12px 紧凑</span>
                    <span>14px 默认</span>
                    <span>20px 大字</span>
                  </div>
                </div>

                {/* Free Zero-Key Engines Card */}
                <div className="liquid-well rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        免配置免费引擎（必应 / Google · 零 Key）
                      </div>
                      <p className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                        必应国内直连稳定；Google 不可达时自动静默回退必应。
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleTestFreeProvider('bing')}
                        disabled={freeTestState.status === 'testing'}
                        className="liquid-btn-glass px-3 py-1.5 rounded-lg text-xs font-medium text-slate-900 dark:text-white hover:text-[#0071e3] dark:hover:text-[#60aeff] whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        {freeTestState.status === 'testing' && freeTestState.provider === 'bing' ? '测试中…' : '测试必应'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTestFreeProvider('google')}
                        disabled={freeTestState.status === 'testing'}
                        className="liquid-btn-glass px-3 py-1.5 rounded-lg text-xs font-medium text-slate-900 dark:text-white hover:text-[#0071e3] dark:hover:text-[#60aeff] whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        {freeTestState.status === 'testing' && freeTestState.provider === 'google' ? '测试中…' : '测试 Google'}
                      </button>
                    </div>
                  </div>
                  <div className="text-xs leading-relaxed">
                    {freeTestState.status === 'testing' && (
                      <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span>{freeTestState.message}</span>
                      </span>
                    )}
                    {freeTestState.status === 'ok' && (
                      <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {freeTestState.message}
                          {typeof freeTestState.latencyMs === 'number' && (
                            <span className="font-mono tabular-nums"> · {freeTestState.latencyMs}ms</span>
                          )}
                          {freeTestState.sampleOutput ? ` · “${freeTestState.sampleOutput}”` : ''}
                        </span>
                      </span>
                    )}
                    {freeTestState.status === 'error' && (
                      <span className="inline-flex items-start gap-1.5 text-rose-600 dark:text-rose-400">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{freeTestState.message}</span>
                      </span>
                    )}
                    {freeTestState.status === 'idle' && (
                      <span className="text-slate-500 dark:text-slate-400">
                        开箱即用，浮窗底部按数字键 1–7 可随时在全部引擎间秒切。
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Full-width Smart Fill-Only Local Extended Dictionary Card */}
              <div className="lg:col-span-2 liquid-well rounded-2xl p-4 sm:p-5 space-y-3.5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1 max-w-2xl">
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      本地扩展词库（智能补缺 · 隔离增量层）
                    </div>
                    <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      开启后，仅将有道与 AI 大模型（DeepSeek / Gemini / Qwen / 自定义）查询到的新词及缺失的音标、词源、例句写入独立隔离表{' '}
                      <code className="font-mono text-[11px] px-1 py-0.5 rounded bg-slate-900/5 dark:bg-white/10">
                        dict_user_overlay
                      </code>
                      ，绝不覆盖原始 38,626 权威词库，自动过滤必应 / Google 机翻、长句与代码片段。
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={config.dictOverlayWriteback === true}
                    onClick={handleToggleOverlayWriteback}
                    className="inline-flex items-center gap-2.5 shrink-0 cursor-pointer select-none"
                  >
                    <span
                      className={`relative inline-flex h-6 w-10 items-center rounded-full border transition-colors ${
                        config.dictOverlayWriteback
                          ? 'bg-[#0071e3] border-[#0071e3]'
                          : 'bg-slate-300/70 dark:bg-slate-700/80 border-slate-900/10 dark:border-white/15'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
                          config.dictOverlayWriteback ? 'translate-x-5' : 'translate-x-1'
                        }`}
                      />
                    </span>
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {config.dictOverlayWriteback ? '已开启（智能补缺）' : '已关闭（默认）'}
                    </span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
                  <span className="text-xs font-semibold text-[#0071e3] dark:text-[#60aeff] tabular-nums">
                    已沉淀 {overlayCount} 词
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        resetOverlayClearConfirm();
                        const nextOpen = !overlayOpen;
                        setOverlayOpen(nextOpen);
                        if (nextOpen) void refreshOverlayData(true);
                      }}
                      className="liquid-btn-glass px-3 py-1.5 rounded-lg text-xs font-medium text-slate-900 dark:text-white hover:text-[#0071e3] dark:hover:text-[#60aeff] whitespace-nowrap cursor-pointer"
                    >
                      {overlayOpen ? '收起词条' : '查看词条'}
                    </button>
                    <button
                      type="button"
                      onClick={handleExportOverlay}
                      className="liquid-btn-glass px-3 py-1.5 rounded-lg text-xs font-medium text-slate-900 dark:text-white hover:text-[#0071e3] dark:hover:text-[#60aeff] whitespace-nowrap cursor-pointer"
                    >
                      导出 JSON
                    </button>
                    <button
                      type="button"
                      onClick={handleClearOverlay}
                      className={`liquid-btn-glass px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                        overlayClearArmed
                          ? 'text-rose-600 dark:text-rose-400 border-rose-500/40'
                          : 'text-slate-700 dark:text-slate-200 hover:text-rose-600 dark:hover:text-rose-400'
                      }`}
                    >
                      {overlayClearArmed ? '确认清空' : '清空扩展词库'}
                    </button>
                  </div>
                </div>

                {overlayStatus && (
                  <div
                    className={`text-xs leading-relaxed ${
                      overlayStatus.kind === 'ok'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : overlayStatus.kind === 'err'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {overlayStatus.text}
                  </div>
                )}

                {overlayOpen && (
                  <div className="rounded-xl border border-slate-900/10 dark:border-white/10 bg-white/60 dark:bg-slate-950/40 max-h-64 overflow-y-auto divide-y divide-slate-900/[0.06] dark:divide-white/[0.06]">
                    {overlayEntries.length === 0 ? (
                      <div className="p-3.5 text-xs text-slate-500 dark:text-slate-400">
                        暂无已沉淀词条。开启开关后，使用有道或 AI 大模型查询新词或展开词源即可自动补缺入库。
                      </div>
                    ) : (
                      overlayEntries.map((item) => {
                        const sourceLabel =
                          item.source === 'youdao'
                            ? '有道'
                            : item.source === 'deepseek'
                              ? 'DeepSeek'
                              : item.source === 'gemini'
                                ? 'Gemini'
                                : item.source === 'qwen'
                                  ? '通义千问'
                                  : '自定义 AI';
                        const summaryParts: string[] = [];
                        if (item.p_us) summaryParts.push(`美 /${item.p_us}/`);
                        if (item.p_uk && item.p_uk !== item.p_us) summaryParts.push(`英 /${item.p_uk}/`);
                        if (item.t) summaryParts.push(item.t.replace(/\n+/g, '；'));
                        if (item.etym?.mnemonic) summaryParts.push(`词源：${item.etym.mnemonic}`);
                        else if (item.etym?.summary) summaryParts.push(`词根：${item.etym.summary}`);
                        if (item.eg) summaryParts.push(`例句：${item.eg}`);
                        return (
                          <div key={item.word} className="flex items-start justify-between gap-3 px-3.5 py-2.5">
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-semibold text-slate-900 dark:text-white">{item.word}</span>
                                <span
                                  className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                                    item.kind === 'enrich'
                                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-[#0071e3]/12 text-[#0071e3] dark:text-[#60aeff]'
                                  }`}
                                >
                                  {item.kind === 'enrich' ? '字段补缺' : '新增词条'}
                                </span>
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                                  {sourceLabel}
                                </span>
                              </div>
                              <p className="text-[11.5px] text-slate-600 dark:text-slate-400 leading-relaxed break-words">
                                {summaryParts.join(' · ') || '已补缺扩展字段'}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleDeleteOverlayWord(item.word)}
                              className="shrink-0 text-[11px] px-2 py-1 rounded-md border border-slate-900/10 dark:border-white/10 text-slate-500 hover:text-rose-600 hover:border-rose-500/40 dark:text-slate-400 dark:hover:text-rose-400 cursor-pointer"
                            >
                              删除
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: Models & API Providers with 5-Provider Sub-Tabs */}
          {activeMainTab === 'models' && (
            <div role="tabpanel" className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-[16px] font-semibold text-slate-950 dark:text-white">
                    翻译模型与接口配置
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    切换下方服务商标签按需配置模型预设、自定义端点与思考模式，绿点表示服务端演示密钥已就绪
                  </p>
                </div>
                {config.provider === activeModelTab ? (
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                    ✓ 当前首选引擎
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onChange({ provider: activeModelTab })}
                    className="liquid-btn-glass px-3 py-1.5 rounded-lg text-xs font-medium text-[#0071e3] dark:text-[#60aeff] hover:brightness-105 whitespace-nowrap cursor-pointer"
                  >
                    将 {activeModelMeta.label} 设为首选引擎
                  </button>
                )}
              </div>

              {/* Secondary Provider Sub-Tab Bar (R=12, b=1, p=4 -> d=5 <= 0.5R=6 -> r=7px) */}
              <div
                ref={modelProviderTrackRef}
                className="liquid-segment gm-pill-track grid grid-cols-2 sm:grid-cols-5 gap-1 p-1 rounded-xl"
                role="tablist"
                aria-label="选择模型服务商"
              >
                <ElasticPillIndicator pillRef={modelProviderPillRef} variant="segment" className="rounded-[7px]" />
                {KEYED_PROVIDER_TABS.map((item) => {
                  const isActive = activeModelTab === item.id;
                  const ready = isProviderReady(item.id);
                  const isDefault = config.provider === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      data-pill-key={item.id}
                      aria-selected={isActive}
                      onClick={() => setActiveModelTab(item.id)}
                      className={`relative z-10 py-2 px-2 rounded-[7px] text-xs font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                        isActive
                          ? 'text-slate-950 dark:text-white font-semibold'
                          : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          ready ? 'bg-emerald-500' : 'bg-slate-400/45 dark:bg-slate-500/45'
                        }`}
                        aria-hidden="true"
                      />
                      <span>{item.label}</span>
                      {isDefault && (
                        <span className="text-[10px] font-semibold text-[#0071e3] dark:text-[#60aeff]">
                          默认
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Active Provider Form Body */}
              <div className="liquid-well rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-900/[0.06] dark:border-white/[0.08]">
                  <span className="text-sm font-semibold text-slate-900 dark:text-white">
                    {activeModelMeta.fullTitle}
                  </span>
                  <div className="flex flex-wrap items-center gap-2.5 text-[11.5px]">
                    {endpointPresets.map((preset) => (
                      <button
                        key={preset.url}
                        type="button"
                        onClick={() => setActiveEndpoint(preset.url)}
                        className={`transition-colors cursor-pointer ${
                          activeEndpointValue === preset.url
                            ? 'text-[#0071e3] dark:text-[#60aeff] font-medium'
                            : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                    {activeEndpointValue !== DEFAULT_ENDPOINTS[activeModelTab] && (
                      <button
                        type="button"
                        onClick={() => setActiveEndpoint(DEFAULT_ENDPOINTS[activeModelTab])}
                        className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors cursor-pointer"
                      >
                        恢复默认
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  <label className="block space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        {isYoudao ? '官方预设翻译领域（下拉选择）' : '官方最新模型预设（下拉选择）'}
                      </span>
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        共 {presetList.length} 项预设
                      </span>
                    </div>
                    <select
                      value={matchedPreset ? matchedPreset.id : '__custom__'}
                      onChange={(e) => {
                        if (e.target.value !== '__custom__') {
                          setActiveModel(e.target.value);
                        }
                      }}
                      className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                    >
                      {presetList.map((m) => (
                        <option key={m.id} value={m.id} className="bg-white dark:bg-slate-900">
                          {m.label} — {m.id}
                        </option>
                      ))}
                      {!matchedPreset && (
                        <option value="__custom__" className="bg-white dark:bg-slate-900">
                          自定义：{activeModelValue || '手工输入'}
                        </option>
                      )}
                    </select>
                    {matchedPreset && (
                      <p className="text-[11.5px] text-slate-500 dark:text-slate-400">
                        {matchedPreset.note}
                      </p>
                    )}
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      {isYoudao ? '领域参数（支持手工输入）' : '模型名称（支持手工输入任意最新型号）'}
                    </span>
                    <input
                      type="text"
                      value={activeModelValue}
                      onChange={(e) => setActiveModel(e.target.value)}
                      placeholder={isYoudao ? 'general' : presetList[0]?.id}
                      spellCheck={false}
                      className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-white"
                    />
                  </label>

                  <label className="block space-y-1.5 lg:col-span-2">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      API 接口地址（URL）
                    </span>
                    <input
                      id="activeEndpointInput"
                      type="url"
                      value={activeEndpointValue}
                      onChange={(e) => setActiveEndpoint(e.target.value)}
                      placeholder={DEFAULT_ENDPOINTS[activeModelTab]}
                      spellCheck={false}
                      className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-[13px] font-mono text-slate-900 dark:text-white"
                    />
                  </label>
                </div>

                {isDeepSeek && (
                  <label className="block space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        DeepSeek 思考模式（官方 thinking / reasoning_effort）
                      </span>
                      <span className="text-[11px] text-slate-400">
                        1M 上下文 · 384K 输出
                      </span>
                    </div>
                    <select
                      value={config.deepseekThinking}
                      onChange={(e) => onChange({ deepseekThinking: e.target.value as DeepSeekThinkingMode })}
                      className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                    >
                      {DEEPSEEK_THINKING_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id} className="bg-white dark:bg-slate-900">
                          {opt.label} — {opt.desc}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {isQwen && !isQwenMt && (
                  <label className="block space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        千问思考模式（官方 enable_thinking）
                      </span>
                      <span className="text-[11px] text-slate-400">
                        qianwenai.com · 1M 上下文
                      </span>
                    </div>
                    <select
                      value={config.qwenThinking}
                      onChange={(e) => onChange({ qwenThinking: e.target.value as QwenThinkingMode })}
                      className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                    >
                      {QWEN_THINKING_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id} className="bg-white dark:bg-slate-900">
                          {opt.label} — {opt.desc}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {isQwenMt && (
                  <div className="rounded-xl bg-white/55 dark:bg-white/[0.04] border border-slate-900/[0.06] dark:border-white/[0.08] px-3.5 py-2.5 text-[11.5px] leading-relaxed text-slate-600 dark:text-slate-400">
                    已选择千问专用机器翻译模型（<code className="font-mono">{activeModelValue}</code>），调用时将自动启用官方 <code className="font-mono">translation_options</code> 专用翻译协议。
                  </div>
                )}

                {isCustomOpenAi && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        采样温度（Temperature）
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={2}
                        step={0.1}
                        value={config.customOpenAiTemperature ?? 0.2}
                        onChange={(e) =>
                          onChange({
                            customOpenAiTemperature: Math.min(2, Math.max(0, Number(e.target.value) || 0.2)),
                          })
                        }
                        className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-white"
                      />
                    </label>
                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        思考过滤 / 推理模式
                      </span>
                      <select
                        value={config.customOpenAiThinking || 'disabled'}
                        onChange={(e) =>
                          onChange({ customOpenAiThinking: e.target.value === 'enabled' ? 'enabled' : 'disabled' })
                        }
                        className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                      >
                        <option value="disabled" className="bg-white dark:bg-slate-900">
                          关闭（自动过滤 &lt;think&gt;）
                        </option>
                        <option value="enabled" className="bg-white dark:bg-slate-900">
                          开启思考（过滤推理链输出）
                        </option>
                      </select>
                    </label>
                  </div>
                )}

                {isYoudao && (
                  <div className="rounded-xl bg-white/55 dark:bg-white/[0.04] border border-slate-900/[0.06] dark:border-white/[0.08] px-4 py-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400 space-y-1">
                    <div className="font-medium text-slate-800 dark:text-slate-200">
                      有道翻译认证说明（应用 ID + 应用密钥）
                    </div>
                    <p>
                      采用有道智云官方 OpenAPI v3（SHA-256 签名）。导出的 Chrome 扩展设置页「模型与接口 → 有道翻译」中可直接填入你的<strong>应用 ID</strong>与<strong>应用密钥</strong>；网页预览环境可通过环境变量配置 <code className="font-mono">YOUDAO_APP_KEY</code> 与 <code className="font-mono">YOUDAO_APP_SECRET</code>。
                    </p>
                  </div>
                )}

                {/* Connectivity Test Row */}
                <div className="pt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
                  <div className="flex items-center gap-2 min-w-0 flex-1 text-xs">
                    {testState.status === 'testing' && (
                      <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span>{testState.message}</span>
                      </span>
                    )}
                    {testState.status === 'ok' && (
                      <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          {testState.message}
                          {typeof testState.latencyMs === 'number' && (
                            <span className="font-mono tabular-nums"> · {testState.latencyMs}ms</span>
                          )}
                          {testState.sampleOutput ? ` · “${testState.sampleOutput}”` : ''}
                        </span>
                      </span>
                    )}
                    {testState.status === 'error' && (
                      <span className="inline-flex items-start gap-1.5 text-rose-600 dark:text-rose-400 leading-relaxed">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{testState.message}</span>
                      </span>
                    )}
                    {testState.status === 'idle' && (
                      <span className="text-slate-500 dark:text-slate-400">
                        {isProviderReady(activeModelTab)
                          ? '服务端密钥已就绪，点击右侧立即探测连通性'
                          : isYoudao
                            ? '有道翻译需配置「应用 ID」与「应用密钥」（插件本机设置页可直填）'
                            : '导出 Chrome 插件后可在本机设置页填入该引擎 API Key 与自定义 URL'}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleTestConnectivity}
                    disabled={testState.status === 'testing'}
                    className="liquid-btn-glass inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium text-slate-900 dark:text-white hover:text-[#0071e3] dark:hover:text-[#60aeff] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    <PlugZap className="w-3.5 h-3.5" />
                    <span>{testState.status === 'testing' ? '测试中…' : `测试 ${activeModelMeta.label} 连通`}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: Multi-Engine Bilingual Voice Studio */}
          {activeMainTab === 'tts' && (
            <div role="tabpanel" className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-start">
              {/* Left: TTS Engine, Voice Persona, Accent & Gemini-TTS Controls */}
              <div className="space-y-5">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-display text-[16px] font-semibold text-slate-950 dark:text-white whitespace-nowrap">
                    语音朗读引擎与声线
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                    {isEdgeTts
                      ? `Edge Neural · ${EDGE_TTS_VOICES.length} 款免费声线`
                      : config.ttsEngine === 'gemini-tts'
                        ? `Gemini-TTS · ${GEMINI_TTS_MODEL_OPTIONS.length} 款预设`
                        : `Chirp 3: HD · ${UNIFIED_BILINGUAL_VOICES.length} 款同声线`}
                  </span>
                </div>

                {/* TTS Engine Switcher */}
                <div
                  ref={ttsEngineTrackRef}
                  className="liquid-segment gm-pill-track grid grid-cols-3 gap-1 p-1 rounded-xl"
                  role="tablist"
                  aria-label="选择语音朗读引擎"
                >
                  <ElasticPillIndicator pillRef={ttsEnginePillRef} variant="segment" className="rounded-[7px]" />
                  {TTS_ENGINE_TABS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      data-pill-key={item.id}
                      aria-selected={config.ttsEngine === item.id}
                      onClick={() => {
                        setVoiceMenuOpen(false);
                        onChange({ ttsEngine: item.id });
                      }}
                      className={`relative z-10 py-2 px-1.5 rounded-[7px] text-[11.5px] font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                        config.ttsEngine === item.id
                          ? 'text-slate-950 dark:text-white'
                          : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {/* Gemini-TTS Specific Model + Endpoint + Style Controls */}
                {config.ttsEngine === 'gemini-tts' && (
                  <div className="space-y-4 pt-1">
                    <label className="block space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                          Gemini-TTS 官方最新语音模型预设
                        </span>
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          共 {GEMINI_TTS_MODEL_OPTIONS.length} 款模型
                        </span>
                      </div>
                      <select
                        value={matchedGeminiTts ? matchedGeminiTts.id : '__custom__'}
                        onChange={(e) => {
                          if (e.target.value !== '__custom__') {
                            onChange({ geminiTtsModel: e.target.value });
                          }
                        }}
                        className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                      >
                        {GEMINI_TTS_MODEL_OPTIONS.map((m) => (
                          <option key={m.id} value={m.id} className="bg-white dark:bg-slate-900">
                            {m.label} — {m.id}
                          </option>
                        ))}
                        {!matchedGeminiTts && (
                          <option value="__custom__" className="bg-white dark:bg-slate-900">
                            自定义：{config.geminiTtsModel || '手工输入'}
                          </option>
                        )}
                      </select>
                      {matchedGeminiTts && (
                        <p className="text-[11.5px] text-slate-500 dark:text-slate-400">
                          {matchedGeminiTts.note}
                        </p>
                      )}
                    </label>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                          语音模型名称（支持手工输入）
                        </span>
                        <input
                          type="text"
                          value={config.geminiTtsModel}
                          onChange={(e) => onChange({ geminiTtsModel: e.target.value })}
                          placeholder="gemini-3.8-flash-lite-tts"
                          spellCheck={false}
                          className="liquid-input w-full rounded-xl px-3 py-2 text-[13px] font-mono text-slate-900 dark:text-white"
                        />
                      </label>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label htmlFor="geminiTtsEndpointInput" className="text-xs font-medium text-slate-600 dark:text-slate-300">
                            Gemini-TTS 接口 URL
                          </label>
                          {config.geminiTtsEndpoint !== DEFAULT_GEMINI_TTS_ENDPOINT && (
                            <button
                              type="button"
                              onClick={() => onChange({ geminiTtsEndpoint: DEFAULT_GEMINI_TTS_ENDPOINT })}
                              className="text-[11px] text-[#0071e3] dark:text-[#60aeff] hover:underline cursor-pointer"
                            >
                              恢复默认
                            </button>
                          )}
                        </div>
                        <input
                          id="geminiTtsEndpointInput"
                          type="url"
                          value={config.geminiTtsEndpoint}
                          onChange={(e) => onChange({ geminiTtsEndpoint: e.target.value })}
                          placeholder={DEFAULT_GEMINI_TTS_ENDPOINT}
                          spellCheck={false}
                          className="liquid-input w-full rounded-xl px-3 py-2 text-[12.5px] font-mono text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label htmlFor="ttsStylePromptInput" className="text-xs font-medium text-slate-600 dark:text-slate-300">
                          朗读风格指令（可选{isGemini38Tts ? ' · 原生 speechMetadata.style' : ' · 语调提示'}）
                        </label>
                        <div className="flex items-center gap-2 text-[11px]">
                          {TTS_STYLE_PRESETS.map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => onChange({ ttsStylePrompt: preset.value })}
                              className={`transition-colors cursor-pointer ${
                                config.ttsStylePrompt === preset.value
                                  ? 'text-[#0071e3] dark:text-[#60aeff] font-medium'
                                  : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <input
                        id="ttsStylePromptInput"
                        type="text"
                        value={config.ttsStylePrompt}
                        onChange={(e) => onChange({ ttsStylePrompt: e.target.value })}
                        placeholder="留空即自动根据语速与中英混读语境生成最佳自然口音"
                        className="liquid-input w-full rounded-xl px-3.5 py-2 text-[13px] text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                )}

                {/* Unified Single Voice Persona Selector */}
                <div className={`space-y-1.5 relative ${voiceMenuOpen ? 'z-40' : ''}`} ref={voiceMenuRef}>
                  <div className="flex items-center justify-between gap-2">
                    <span id="voicePersonaLabel" className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      {isEdgeTts
                        ? '微软神经语音声线（支持纯中文 / 纯英文 / 中英混读）'
                        : '统一双语音色（自动适配纯中文 / 纯英文 / 中英混读）'}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">
                      {isEdgeTts
                        ? 'Edge Neural · 24kHz'
                        : config.ttsEngine === 'gemini-tts'
                          ? 'Gemini Prebuilt Voice'
                          : 'Chirp 3: HD'}
                    </span>
                  </div>
                  <div className="relative">
                    <button
                      ref={voiceTriggerRef}
                      type="button"
                      aria-haspopup="listbox"
                      aria-expanded={voiceMenuOpen}
                      aria-labelledby="voicePersonaLabel"
                      onClick={toggleVoiceMenu}
                      className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-left flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <AudioLines
                          className="w-4 h-4 shrink-0 text-slate-500 dark:text-slate-400"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        <span className="truncate text-sm text-slate-900 dark:text-white">
                          <span className="font-medium">
                            {isEdgeTts ? activeEdgeVoiceOption.label : activeVoiceOption.label}
                          </span>
                          <span className="text-slate-400 dark:text-slate-500 mx-1.5">—</span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {isEdgeTts ? activeEdgeVoiceOption.note : activeVoiceOption.note}
                          </span>
                        </span>
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 shrink-0 text-slate-400 transition-transform duration-150 ${
                          voiceMenuOpen ? 'rotate-180' : ''
                        }`}
                        strokeWidth={1.8}
                        aria-hidden="true"
                      />
                    </button>

                    {voiceMenuOpen && (
                      <div
                        role="listbox"
                        aria-labelledby="voicePersonaLabel"
                        className={`crystal-scroll absolute left-0 right-0 z-50 rounded-2xl p-1.5 max-h-[320px] overflow-y-auto overscroll-contain bg-white/[0.985] dark:bg-[#141a26]/[0.985] backdrop-blur-2xl border border-slate-900/[0.12] dark:border-white/[0.16] shadow-[0_20px_48px_-12px_rgba(15,23,42,0.24),0_4px_12px_-2px_rgba(15,23,42,0.08)] dark:shadow-[0_24px_56px_-12px_rgba(0,0,0,0.72),0_4px_14px_-2px_rgba(0,0,0,0.42)] ${
                          voiceMenuFlipUp ? 'bottom-[calc(100%+6px)]' : 'top-[calc(100%+6px)]'
                        }`}
                      >
                        {(isEdgeTts
                          ? [
                              { title: '女声 · 微软神经语音（免 Key）', items: EDGE_FEMALE_VOICES },
                              { title: '男声 · 微软神经语音（免 Key）', items: EDGE_MALE_VOICES },
                            ]
                          : [
                              { title: '女声 · Chirp 3: HD & Gemini-TTS', items: FEMALE_VOICES },
                              { title: '男声 · Chirp 3: HD & Gemini-TTS', items: MALE_VOICES },
                            ]
                        ).map((group, gIdx) => (
                          <div key={group.title} className={gIdx > 0 ? 'mt-1.5 pt-1.5 border-t border-slate-900/[0.06] dark:border-white/[0.08]' : ''}>
                            <div className="px-2.5 py-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                              {group.title}
                            </div>
                            <div className="space-y-0.5">
                              {group.items.map((v) => {
                                const isSelected = isEdgeTts ? config.edgeVoice === v.id : config.voicePersona === v.id;
                                return (
                                  <button
                                    key={v.id}
                                    type="button"
                                    role="option"
                                    aria-selected={isSelected}
                                    onClick={() => {
                                      onChange(isEdgeTts ? { edgeVoice: v.id } : { voicePersona: v.id });
                                      setVoiceMenuOpen(false);
                                    }}
                                    className={`w-full px-2.5 py-2 rounded-[9px] text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                                      isSelected
                                        ? 'bg-[#0071e3]/[0.09] dark:bg-[#4ea5ff]/[0.14]'
                                        : 'hover:bg-slate-900/[0.045] dark:hover:bg-white/[0.06]'
                                    }`}
                                  >
                                    <span className="flex items-center gap-2.5 min-w-0">
                                      <AudioLines
                                        className={`w-3.5 h-3.5 shrink-0 ${
                                          isSelected
                                            ? 'text-[#0071e3] dark:text-[#60aeff]'
                                            : 'text-slate-400 dark:text-slate-500'
                                        }`}
                                        strokeWidth={1.75}
                                        aria-hidden="true"
                                      />
                                      <span className="min-w-0">
                                        <span className="flex items-center gap-2">
                                          <span
                                            className={`text-[13px] ${
                                              isSelected
                                                ? 'font-semibold text-[#0071e3] dark:text-[#60aeff]'
                                                : 'font-medium text-slate-800 dark:text-slate-100'
                                            }`}
                                          >
                                            {v.label}
                                          </span>
                                          {v.recommended && (
                                            <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                              推荐
                                            </span>
                                          )}
                                        </span>
                                        <span className="block text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                                          {v.note}
                                        </span>
                                      </span>
                                    </span>
                                    {isSelected && (
                                      <Check
                                        className="w-3.5 h-3.5 shrink-0 text-[#0071e3] dark:text-[#60aeff]"
                                        strokeWidth={2.2}
                                        aria-hidden="true"
                                      />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Default English Accent Switcher */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      默认英语口音（同时作用于纯英与中英混读）
                    </span>
                    <span className="text-[11px] font-mono text-slate-400">
                      {config.englishAccent === 'en-GB' ? 'en-GB · 英音' : 'en-US · 美音'}
                    </span>
                  </div>
                  <div
                    ref={accentTrackRef}
                    className="liquid-segment gm-pill-track grid grid-cols-2 gap-1 p-1 rounded-xl"
                    role="radiogroup"
                    aria-label="选择默认英语口音"
                  >
                    <ElasticPillIndicator pillRef={accentPillRef} variant="segment" className="rounded-[7px]" />
                    {(
                      [
                        { id: 'en-US' as EnglishAccent, label: '美音 · en-US' },
                        { id: 'en-GB' as EnglishAccent, label: '英音 · en-GB' },
                      ]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        data-pill-key={opt.id}
                        aria-checked={config.englishAccent === opt.id}
                        onClick={() => onChange({ englishAccent: opt.id })}
                        className={`relative z-10 py-2 px-2.5 rounded-[7px] text-xs font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                          config.englishAccent === opt.id
                            ? 'text-slate-950 dark:text-white'
                            : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right: Engine Info Well, Speaking Rate & Audition Dock */}
              <div className="space-y-6 lg:pl-8 lg:border-l lg:border-slate-900/[0.06] lg:dark:border-white/[0.08]">
                {isEdgeTts ? (
                  <div className="liquid-well rounded-2xl px-4 py-3.5 text-[12px] leading-relaxed text-slate-600 dark:text-slate-400 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        微软 Edge 神经语音（<code className="font-mono text-[11.5px]">{activeEdgeVoiceOption.id}</code>）
                      </span>
                      <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
                        开箱即用 · 无需密钥
                      </span>
                    </div>
                    <p>
                      直连微软高质量 24kHz 神经网络语音（免 API Key、无额度限制）；<code className="font-mono">MultilingualNeural</code> 支持中英自然混读，点击美/英音标时自动匹配对应口音，弱网异常时静默降级为系统语音。
                    </p>
                  </div>
                ) : config.ttsEngine === 'gemini-tts' ? (
                  <div className="liquid-well rounded-2xl px-4 py-3.5 text-[12px] leading-relaxed text-slate-600 dark:text-slate-400 space-y-1.5">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      Gemini-TTS 原生端到端三语合成（<code className="font-mono text-[11.5px]">{config.geminiTtsModel}</code> · <code className="font-mono text-[11.5px]">{config.voicePersona}</code>）
                    </div>
                    <p>
                      单次请求即可在统一声线下自然完成中文、美音、英音及中英混读；导出 Chrome 插件后<strong>默认自动复用「模型与接口」中的 Gemini API Key</strong>，划词音标支持美/英即时点听切换。
                    </p>
                  </div>
                ) : (
                  <div className="liquid-well rounded-2xl px-4 py-3.5 text-[12px] leading-relaxed text-slate-600 dark:text-slate-400 space-y-1.5">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      中美英三语同声线架构（Chirp 3: HD · <code className="font-mono text-[11.5px]">{config.voicePersona}</code>）
                    </div>
                    <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 break-all">
                      cmn-CN-Chirp3-HD-{config.voicePersona} · en-US-Chirp3-HD-{config.voicePersona} · en-GB-Chirp3-HD-{config.voicePersona}
                    </p>
                    <p>
                      自动绑定普通话、美式与英式三套同说话人高保真声线；中英混排时并发合成并本地均衡拼接，划词音标区可随时点听美音或英音。
                    </p>
                  </div>
                )}

                {/* Speaking Rate Slider */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-600 dark:text-slate-300">朗读语速</span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                      {config.speakingRate.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.75"
                    max="1.40"
                    step="0.05"
                    value={config.speakingRate}
                    onChange={(e) => onChange({ speakingRate: Number(e.target.value) })}
                    className="w-full accent-[#0071e3] cursor-pointer"
                  />
                  <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-400">
                    <span>0.75× 慢速精听</span>
                    <span>1.00× 标准</span>
                    <span>1.40× 快捷</span>
                  </div>
                </div>

                {/* Dedicated US, UK, Chinese & Mixed Bilingual TTS Test Buttons */}
                <div className="pt-4 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
                  <div className="relative rounded-2xl p-3 -mx-3 space-y-3">
                    <BorderBeamOverlay active={auditioningLang !== null} />
                    <div className="relative z-10 grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <button
                        type="button"
                        onClick={handleTestEnUsTts}
                        className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2.5 rounded-lg text-xs font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                          auditioningLang === 'en-us'
                            ? 'liquid-btn-primary'
                            : 'bg-slate-950 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-100'
                        }`}
                      >
                        {auditioningLang === 'en-us' ? (
                          <Square className="w-3.5 h-3.5 fill-current" />
                        ) : (
                          <Volume2 className="w-3.5 h-3.5" />
                        )}
                        <span>{auditioningLang === 'en-us' ? '停止美音' : '测试美音'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleTestEnGbTts}
                        className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2.5 rounded-lg text-xs font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                          auditioningLang === 'en-gb'
                            ? 'liquid-btn-primary'
                            : 'liquid-btn-glass text-slate-900 dark:text-white hover:text-[#0071e3] dark:hover:text-[#60aeff]'
                        }`}
                      >
                        {auditioningLang === 'en-gb' ? (
                          <Square className="w-3.5 h-3.5 fill-current" />
                        ) : (
                          <Volume2 className="w-3.5 h-3.5" />
                        )}
                        <span>{auditioningLang === 'en-gb' ? '停止英音' : '测试英音'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleTestZhTts}
                        className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2.5 rounded-lg text-xs font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                          auditioningLang === 'zh'
                            ? 'liquid-btn-primary'
                            : 'liquid-btn-glass text-slate-900 dark:text-white hover:text-[#0071e3] dark:hover:text-[#60aeff]'
                        }`}
                      >
                        {auditioningLang === 'zh' ? (
                          <Square className="w-3.5 h-3.5 fill-current" />
                        ) : (
                          <Volume2 className="w-3.5 h-3.5" />
                        )}
                        <span>{auditioningLang === 'zh' ? '停止中文' : '测试中文'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleTestMixTts}
                        className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2.5 rounded-lg text-xs font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                          auditioningLang === 'mix'
                            ? 'liquid-btn-primary'
                            : 'liquid-btn-glass text-slate-900 dark:text-white hover:text-[#0071e3] dark:hover:text-[#60aeff]'
                        }`}
                      >
                        {auditioningLang === 'mix' ? (
                          <Square className="w-3.5 h-3.5 fill-current" />
                        ) : (
                          <Volume2 className="w-3.5 h-3.5" />
                        )}
                        <span>{auditioningLang === 'mix' ? '停止混读' : '测试混读'}</span>
                      </button>
                    </div>

                    <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
                      <span>
                        {auditioningLang === 'en-us'
                          ? isEdgeTts
                            ? `正在试听美音：微软神经语音 · ${activeEdgeVoiceOption.gender === '男声' ? 'Andrew' : 'Ava'}`
                            : config.ttsEngine === 'gemini-tts'
                              ? `正在试听美音：${config.geminiTtsModel} · ${config.voicePersona}`
                              : `正在试听美音：en-US-Chirp3-HD-${config.voicePersona}`
                          : auditioningLang === 'en-gb'
                            ? isEdgeTts
                              ? `正在试听英音：微软神经语音 · ${activeEdgeVoiceOption.gender === '男声' ? 'Ryan' : 'Sonia'}`
                              : config.ttsEngine === 'gemini-tts'
                                ? `正在试听英音：${config.geminiTtsModel} · ${config.voicePersona}`
                                : `正在试听英音：en-GB-Chirp3-HD-${config.voicePersona}`
                            : auditioningLang === 'zh'
                              ? isEdgeTts
                                ? `正在试听中文：微软神经语音 · ${activeEdgeVoiceOption.label}`
                                : config.ttsEngine === 'gemini-tts'
                                  ? `正在试听中文：${config.geminiTtsModel} · ${config.voicePersona}`
                                  : `正在试听中文：cmn-CN-Chirp3-HD-${config.voicePersona}`
                              : auditioningLang === 'mix'
                                ? isEdgeTts
                                  ? `正在试听中英混读：微软神经语音 · ${activeEdgeVoiceOption.label}`
                                  : config.ttsEngine === 'gemini-tts'
                                    ? `正在试听中英混读：${config.geminiTtsModel} · ${config.voicePersona}`
                                    : `正在试听中英混读：cmn-CN + ${config.englishAccent}-Chirp3-HD-${config.voicePersona}`
                                : `当前朗读引擎：${ttsEngineLabel}`}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {isEdgeTts
                          ? 'speech.platform.bing.com'
                          : config.ttsEngine === 'gemini-tts'
                            ? 'generativelanguage.googleapis.com'
                            : 'texttospeech.googleapis.com'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
});
