import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  Headphones,
  ListMusic,
  Minus,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import {
  parseDefinitionLines,
  type BookWordEntry,
  type WordbookSummary,
} from '../lib/vocabPrefs';
import type { VocabSrsGrade } from '../types';
import {
  DEFAULT_EAR_TRAINING_CONFIG,
  EAR_TRAINING_PRESETS,
  applyEarPreset,
  buildSpokenSpelling,
  buildWordPlaybackSteps,
  estimateEarSessionSeconds,
  exportEarTrainingWav,
  formatSpokenGloss,
  normalizeEarTrainingConfig,
  orderEarTrainingQueue,
  resolveWordExample,
  type EarAccentMode,
  type EarOrderMode,
  type EarPlaybackStep,
  type EarTrainingConfig,
  type EarTrainingPresetId,
} from '../shared/earTraining/index';

export const EAR_TRAINING_CONFIG_STORAGE_KEY = 'lumina_ear_training_cfg_v1';

export type FetchTtsBytesFn = (
  text: string,
  lang: 'en-US' | 'en-GB' | 'zh-CN',
  speakingRate?: number,
  signal?: AbortSignal,
) => Promise<Uint8Array | null>;

export function loadEarTrainingConfig(): EarTrainingConfig {
  try {
    const raw = localStorage.getItem(EAR_TRAINING_CONFIG_STORAGE_KEY);
    if (raw) {
      return normalizeEarTrainingConfig(JSON.parse(raw) as Partial<EarTrainingConfig>);
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_EAR_TRAINING_CONFIG };
}

export function saveEarTrainingConfig(cfg: EarTrainingConfig): void {
  try {
    localStorage.setItem(EAR_TRAINING_CONFIG_STORAGE_KEY, JSON.stringify(normalizeEarTrainingConfig(cfg)));
  } catch {
    // ignore
  }
}

export function formatDurationCompact(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m <= 0) return `${s} 秒`;
  return s > 0 ? `${m} 分 ${s} 秒` : `${m} 分钟`;
}

function formatCountdown(ms: number): string {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function compactGlossText(translation: string): string {
  const lines = parseDefinitionLines(translation);
  if (lines.length === 0) return translation.trim().slice(0, 44) || '暂无中文释义';
  const joined = lines
    .slice(0, 2)
    .map((l) => (l.pos ? `${l.pos} ${l.text}` : l.text))
    .join('；');
  return joined.length > 52 ? `${joined.slice(0, 50)}…` : joined;
}

function triggerBlobDownload(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 20_000);
}

const SPEED_OPTIONS = [0.75, 0.85, 1.0, 1.15, 1.3];
const THINK_OPTIONS = [
  { ms: 0, label: '关闭' },
  { ms: 1000, label: '1s' },
  { ms: 1500, label: '1.5s' },
  { ms: 2000, label: '2s' },
  { ms: 3000, label: '3s' },
];
const SLEEP_OPTIONS = [
  { min: 0, label: '不限' },
  { min: 15, label: '15 分' },
  { min: 30, label: '30 分' },
  { min: 45, label: '45 分' },
  { min: 60, label: '60 分' },
];

// ============================================================================
// Reusable Visual Rhythm Strip (shows exact acoustic cadence per word)
// ============================================================================
const EarRhythmStrip: React.FC<{
  config: EarTrainingConfig;
  activeStepKind?: EarPlaybackStep['kind'] | null;
}> = ({ config, activeStepKind = null }) => {
  const segments = useMemo(() => {
    const out: Array<{
      key: string;
      kind: EarPlaybackStep['kind'];
      label: string;
      tone: 'en' | 'think' | 'zh' | 'spell';
    }> = [];
    if (config.wordCount > 0) {
      const acc =
        config.wordAccent === 'alternate'
          ? '美英交替'
          : config.wordAccent === 'en-GB'
            ? '英音'
            : '美音';
      out.push({
        key: 'word',
        kind: 'word',
        label: `单词 ×${config.wordCount} (${acc})`,
        tone: 'en',
      });
    }
    if (config.spellCount > 0) {
      out.push({ key: 'spell', kind: 'spell', label: '字母拼读 ×1', tone: 'spell' });
    }
    if (config.thinkGapMs > 0 && config.glossCount > 0 && (config.wordCount > 0 || config.spellCount > 0)) {
      out.push({
        key: 'think',
        kind: 'think',
        label: `留白 ${(config.thinkGapMs / 1000).toFixed(config.thinkGapMs % 1000 === 0 ? 0 : 1)}s`,
        tone: 'think',
      });
    }
    if (config.glossCount > 0) {
      out.push({ key: 'gloss', kind: 'gloss', label: `中文释义 ×${config.glossCount}`, tone: 'zh' });
    }
    if (config.exampleEnCount > 0) {
      out.push({ key: 'exampleEn', kind: 'exampleEn', label: `英文例句 ×${config.exampleEnCount}`, tone: 'en' });
    }
    if (config.exampleZhCount > 0) {
      out.push({ key: 'exampleZh', kind: 'exampleZh', label: `中文例句 ×${config.exampleZhCount}`, tone: 'zh' });
    }
    return out;
  }, [config]);

  if (segments.length === 0) {
    return (
      <div className="rounded-xl bg-[#FAF8F3] border border-[#1E342A]/10 px-3.5 py-2.5 text-[12px] text-[#7B847E]">
        至少开启一项朗读内容（若全部为 0，将默认朗读单词 1 次）。
      </div>
    );
  }

  return (
    <div className="rounded-xl bg-[#FAF8F3] border border-[#1E342A]/10 px-3.5 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between text-[11.5px] text-[#7B847E]">
        <span>单节拍循环结构</span>
        <span className="font-mono tabular-nums">{config.speakingRate.toFixed(2).replace(/0$/, '')}× 语速</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {segments.map((seg, idx) => {
          const isActive = activeStepKind === seg.kind;
          const toneClass =
            seg.tone === 'think'
              ? isActive
                ? 'bg-[#C2781E] text-white border-[#C2781E]'
                : 'bg-[#FBF2E2] text-[#995B10] border-[#C2781E]/25'
              : seg.tone === 'zh'
                ? isActive
                  ? 'bg-[#2B3D35] text-white border-[#2B3D35]'
                  : 'bg-white text-[#3D4640] border-[#1E342A]/16'
                : seg.tone === 'spell'
                  ? isActive
                    ? 'bg-[#1E4D3B] text-white border-[#1E4D3B]'
                    : 'bg-[#F0F5F2] text-[#1E4D3B] border-[#1E4D3B]/25'
                  : isActive
                    ? 'bg-[#1E4D3B] text-white border-[#1E4D3B]'
                    : 'bg-[#EAF3EE] text-[#1E4D3B] border-[#1E4D3B]/25';
          return (
            <React.Fragment key={seg.key}>
              <span
                className={`px-2.5 py-1 rounded-lg border text-[12px] font-medium whitespace-nowrap tabular-nums transition-colors ${toneClass}`}
              >
                {seg.label}
              </span>
              {idx < segments.length - 1 && (
                <span className="text-[#9AA39D] text-[11px]" aria-hidden="true">
                  →
                </span>
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};

// ============================================================================
// Reusable Compact Stepper Control
// ============================================================================
const RepeatStepper: React.FC<{
  label: string;
  sublabel?: string;
  value: number;
  min?: number;
  max: number;
  unit?: string;
  onChange: (next: number) => void;
}> = ({ label, sublabel, value, min = 0, max, unit = '次', onChange }) => (
  <div className="flex items-center justify-between gap-3 py-2">
    <div className="min-w-0">
      <div className="text-[13px] font-medium text-[#1F2421] leading-snug">{label}</div>
      {sublabel && <div className="text-[11.5px] text-[#7B847E] truncate">{sublabel}</div>}
    </div>
    <div className="inline-flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
        aria-label={`减少${label}次数`}
        className="w-8 h-8 rounded-lg border border-[#1E342A]/14 bg-[#FAF8F3] hover:bg-[#EFE9DC] disabled:opacity-35 flex items-center justify-center text-[#1F2421] transition-colors cursor-pointer"
      >
        <Minus className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      <span
        className={`w-12 text-center font-mono text-[13px] font-semibold tabular-nums ${
          value === 0 ? 'text-[#9AA39D]' : 'text-[#1E4D3B]'
        }`}
      >
        {value === 0 ? '跳过' : `${value} ${unit}`}
      </span>
      <button
        type="button"
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
        aria-label={`增加${label}次数`}
        className="w-8 h-8 rounded-lg border border-[#1E342A]/14 bg-[#FAF8F3] hover:bg-[#EFE9DC] disabled:opacity-35 flex items-center justify-center text-[#1F2421] transition-colors cursor-pointer"
      >
        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  </div>
);

// ============================================================================
// PART 1: EAR-TRAINING SETUP SECTION (embedded inside Workbench Setup Phase)
// ============================================================================
export interface EarTrainingSetupSectionProps {
  bookId: string;
  bookName: string;
  chapter: string;
  config: EarTrainingConfig;
  onChangeConfig: (next: EarTrainingConfig) => void;
  sourceMode: 'scope' | 'custom';
  onChangeSourceMode: (next: 'scope' | 'custom') => void;
  selectedCustomWords: Set<string>;
  onChangeSelectedCustomWords: (next: Set<string>) => void;
  allBookWords: BookWordEntry[];
  loadingBookWords: boolean;
  estimatedWordCount: number;
  sampleEntriesForEstimate: BookWordEntry[];
}

export const EarTrainingSetupSection: React.FC<EarTrainingSetupSectionProps> = ({
  bookName,
  chapter,
  config,
  onChangeConfig,
  sourceMode,
  onChangeSourceMode,
  selectedCustomWords,
  onChangeSelectedCustomWords,
  allBookWords,
  loadingBookWords,
  estimatedWordCount,
  sampleEntriesForEstimate,
}) => {
  const [pickerSearch, setPickerSearch] = useState('');
  const lastClickedIdxRef = useRef<number | null>(null);

  const updateCfg = useCallback(
    (patch: Partial<EarTrainingConfig>, markCustom = true) => {
      onChangeConfig(
        normalizeEarTrainingConfig({
          ...config,
          ...patch,
          preset: markCustom ? 'custom' : patch.preset ?? config.preset,
        }),
      );
    },
    [config, onChangeConfig],
  );

  const filteredPickerWords = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return allBookWords.filter((w) => {
      if (chapter !== 'all' && w.chapter && w.chapter !== chapter) return false;
      if (!q) return true;
      return (
        w.word.toLowerCase().includes(q) ||
        (w.translation || '').toLowerCase().includes(q)
      );
    });
  }, [allBookWords, chapter, pickerSearch]);

  const handleToggleWord = (word: string, idx: number, shiftKey: boolean) => {
    const key = word.toLowerCase();
    const next = new Set(selectedCustomWords);
    if (shiftKey && lastClickedIdxRef.current !== null && lastClickedIdxRef.current !== idx) {
      const start = Math.min(lastClickedIdxRef.current, idx);
      const end = Math.max(lastClickedIdxRef.current, idx);
      const shouldCheck = !next.has(key);
      for (let i = start; i <= end; i++) {
        const w = filteredPickerWords[i]?.word.toLowerCase();
        if (!w) continue;
        if (shouldCheck) next.add(w);
        else next.delete(w);
      }
    } else {
      if (next.has(key)) next.delete(key);
      else next.add(key);
    }
    lastClickedIdxRef.current = idx;
    onChangeSelectedCustomWords(next);
  };

  const estSeconds = useMemo(() => {
    if (sourceMode === 'custom') {
      const chosen = allBookWords.filter((w) => selectedCustomWords.has(w.word.toLowerCase()));
      return estimateEarSessionSeconds(chosen, config);
    }
    if (sampleEntriesForEstimate.length > 0) {
      const avgPerWord =
        estimateEarSessionSeconds(sampleEntriesForEstimate, config) / sampleEntriesForEstimate.length;
      return Math.round(avgPerWord * Math.max(0, estimatedWordCount));
    }
    const avgDummy = estimateEarSessionSeconds(
      [{ word: 'resilient', translation: '有弹性的，能迅速恢复的', examples: [{ en: 'A resilient system recovers quickly.', zh: '有韧性的系统能迅速恢复。' }] }],
      config,
    );
    return Math.round(avgDummy * Math.max(0, estimatedWordCount));
  }, [sourceMode, allBookWords, selectedCustomWords, config, sampleEntriesForEstimate, estimatedWordCount]);

  return (
    <div className="space-y-5 pt-4 border-t border-[#1E342A]/10">
      {/* 1. Custom Word Picker Switcher */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Headphones className="w-4 h-4 text-[#1E4D3B]" aria-hidden="true" />
            <h3 className="text-[14px] font-semibold text-[#1F2421]">磨耳朵选词与复读编排</h3>
          </div>
          <span className="text-[12px] text-[#535C56] tabular-nums">
            预计单轮耗时 <strong className="font-mono text-[#1E4D3B]">{formatDurationCompact(estSeconds)}</strong>
          </span>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#EFE9DC] text-[12.5px] font-medium">
          <button
            type="button"
            onClick={() => onChangeSourceMode('scope')}
            className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
              sourceMode === 'scope'
                ? 'bg-white text-[#1E4D3B] font-semibold shadow-xs'
                : 'text-[#535C56] hover:text-[#1F2421]'
            }`}
          >
            按上方范围与词量快选
          </button>
          <button
            type="button"
            onClick={() => onChangeSourceMode('custom')}
            className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
              sourceMode === 'custom'
                ? 'bg-white text-[#1E4D3B] font-semibold shadow-xs'
                : 'text-[#535C56] hover:text-[#1F2421]'
            }`}
          >
            自选特定单词（已选 {selectedCustomWords.size} 词）
          </button>
        </div>

        {/* Inline Searchable Multi-Select Word Picker */}
        {sourceMode === 'custom' && (
          <div className="rounded-xl border border-[#1E342A]/12 bg-[#FAF8F3] overflow-hidden">
            <div className="px-3.5 py-2.5 bg-white border-b border-[#1E342A]/8 flex flex-wrap items-center justify-between gap-2">
              <label className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-[#7B847E] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                <input
                  type="search"
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder={`在「${bookName}」中搜索勾选特定词（支持 Shift 连选）…`}
                  className="w-full h-8 pl-8 pr-3 rounded-lg text-[12.5px] bg-[#FAF8F3] border border-[#1E342A]/12 text-[#1F2421] placeholder:text-[#8E9691] focus:outline-none focus:border-[#1E4D3B]"
                />
              </label>
              <div className="flex flex-wrap items-center gap-2.5 text-[12px] text-[#535C56]">
                <button
                  type="button"
                  onClick={() => {
                    const next = new Set(selectedCustomWords);
                    filteredPickerWords.slice(0, 200).forEach((w) => next.add(w.word.toLowerCase()));
                    onChangeSelectedCustomWords(next);
                  }}
                  className="hover:text-[#1E4D3B] font-medium cursor-pointer whitespace-nowrap"
                >
                  全选当前({Math.min(200, filteredPickerWords.length)})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const now = Date.now();
                    const next = new Set<string>();
                    filteredPickerWords
                      .filter((w) => w.status !== 'mastered' && (!w.nextReviewAt || w.nextReviewAt <= now))
                      .slice(0, 200)
                      .forEach((w) => next.add(w.word.toLowerCase()));
                    onChangeSelectedCustomWords(next);
                  }}
                  className="hover:text-[#1E4D3B] cursor-pointer whitespace-nowrap"
                >
                  仅选待复习
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = new Set<string>();
                    filteredPickerWords
                      .filter((w) => w.status !== 'mastered')
                      .slice(0, 200)
                      .forEach((w) => next.add(w.word.toLowerCase()));
                    onChangeSelectedCustomWords(next);
                  }}
                  className="hover:text-[#1E4D3B] cursor-pointer whitespace-nowrap"
                >
                  仅选未掌握
                </button>
                {selectedCustomWords.size > 0 && (
                  <button
                    type="button"
                    onClick={() => onChangeSelectedCustomWords(new Set())}
                    className="text-[#B83A32] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    清空
                  </button>
                )}
              </div>
            </div>

            {loadingBookWords ? (
              <div className="py-8 text-center text-[12.5px] text-[#7B847E]">
                正在载入词本全部词条…
              </div>
            ) : filteredPickerWords.length === 0 ? (
              <div className="py-8 text-center text-[12.5px] text-[#7B847E]">
                当前筛选条件下暂无可选单词
              </div>
            ) : (
              <div className="max-h-[228px] overflow-y-auto p-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {filteredPickerWords.slice(0, 300).map((item, idx) => {
                  const checked = selectedCustomWords.has(item.word.toLowerCase());
                  return (
                    <button
                      key={item.word}
                      type="button"
                      onClick={(e) => handleToggleWord(item.word, idx, e.shiftKey)}
                      className={`text-left px-2.5 py-2 rounded-lg border flex items-start gap-2.5 transition-colors cursor-pointer ${
                        checked
                          ? 'bg-[#EAF3EE] border-[#1E4D3B]/35 text-[#1F2421]'
                          : 'bg-white border-[#1E342A]/8 hover:border-[#1E4D3B]/30 text-[#1F2421]'
                      }`}
                    >
                      <span
                        className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border transition-colors ${
                          checked
                            ? 'bg-[#1E4D3B] border-[#1E4D3B] text-white'
                            : 'bg-[#FAF8F3] border-[#1E342A]/25 text-transparent'
                        }`}
                      >
                        <Check className="w-3 h-3 stroke-[2.5]" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-semibold text-[13.5px] truncate">{item.word}</span>
                          <span className="text-[11px] text-[#7B847E] shrink-0">
                            {item.status === 'mastered' ? '已掌握' : item.status === 'learning' ? '复习中' : '新词'}
                          </span>
                        </div>
                        <p className="text-[11.5px] text-[#535C56] truncate mt-0.5">
                          {compactGlossText(item.translation)}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
            {filteredPickerWords.length > 300 && (
              <div className="px-3.5 py-1.5 bg-white border-t border-[#1E342A]/8 text-[11.5px] text-[#7B847E]">
                已展示前 300 词，输入关键词可快速检索全书其余词条。
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. One-Click Scene Presets */}
      <div className="space-y-2.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[13px] font-semibold text-[#1F2421]">场景节奏预设</span>
          <span className="text-[11.5px] text-[#7B847E]">点选预设或自由微调下方复读次数</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {(['commute', 'deep', 'blind'] as Array<Exclude<EarTrainingPresetId, 'custom'>>).map((pid) => {
            const p = EAR_TRAINING_PRESETS[pid];
            const active = config.preset === pid;
            return (
              <button
                key={pid}
                type="button"
                onClick={() => onChangeConfig(applyEarPreset(config, pid))}
                className={`text-left px-3.5 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                  active
                    ? 'border-[#1E4D3B] bg-[#EAF3EE] text-[#1E4D3B]'
                    : 'border-[#1E342A]/12 bg-[#FAF8F3] text-[#3D4640] hover:border-[#1E4D3B]/40'
                }`}
              >
                <div className="text-[13px] font-semibold">{p.label}</div>
                <div className="text-[11.5px] text-[#535C56] mt-0.5 leading-snug">{p.desc}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Live Visual Rhythm Timeline */}
      <EarRhythmStrip config={config} />

      {/* 3. Per-Item Repeat Steppers */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 divide-y sm:divide-y-0 border-t border-b border-[#1E342A]/8 py-1.5">
        <div className="divide-y divide-[#1E342A]/8">
          <RepeatStepper
            label="单词朗读"
            sublabel="0 次跳过 · 最多 5 遍"
            value={config.wordCount}
            max={5}
            onChange={(wordCount) => updateCfg({ wordCount })}
          />
          <RepeatStepper
            label="中文释义"
            sublabel="自动提炼简洁核心义项"
            value={config.glossCount}
            max={3}
            onChange={(glossCount) => updateCfg({ glossCount })}
          />
          <div className="flex items-center justify-between gap-2 py-2.5">
            <span className="text-[13px] font-medium text-[#1F2421]">单词口音</span>
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#EFE9DC] text-[12px]">
              {(
                [
                  { id: 'en-US', label: '美音' },
                  { id: 'en-GB', label: '英音' },
                  { id: 'alternate', label: '美英交替' },
                ] as Array<{ id: EarAccentMode; label: string }>
              ).map((acc) => (
                <button
                  key={acc.id}
                  type="button"
                  onClick={() => updateCfg({ wordAccent: acc.id })}
                  className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    config.wordAccent === acc.id
                      ? 'bg-white text-[#1E4D3B] font-semibold shadow-xs'
                      : 'text-[#535C56] hover:text-[#1F2421]'
                  }`}
                >
                  {acc.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="divide-y divide-[#1E342A]/8">
          <RepeatStepper
            label="英文例句"
            sublabel="无例句时自动跳过不报错"
            value={config.exampleEnCount}
            max={3}
            onChange={(exampleEnCount) => updateCfg({ exampleEnCount })}
          />
          <RepeatStepper
            label="中文例句"
            sublabel="辅助理解整句语境"
            value={config.exampleZhCount}
            max={2}
            onChange={(exampleZhCount) => updateCfg({ exampleZhCount })}
          />
          <div className="flex items-center justify-between gap-2 py-2.5">
            <span className="text-[13px] font-medium text-[#1F2421]">字母拼读</span>
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#EFE9DC] text-[12px]">
              <button
                type="button"
                onClick={() => updateCfg({ spellCount: 0 })}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                  config.spellCount === 0
                    ? 'bg-white text-[#1E4D3B] font-semibold shadow-xs'
                    : 'text-[#535C56]'
                }`}
              >
                关闭
              </button>
              <button
                type="button"
                onClick={() => updateCfg({ spellCount: 1 })}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                  config.spellCount > 0
                    ? 'bg-white text-[#1E4D3B] font-semibold shadow-xs'
                    : 'text-[#535C56]'
                }`}
              >
                拼读 1 次
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 4. Thinking Pause, Speed, Order, Loop, Sleep Timer */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-[12.5px]">
        <div className="space-y-1.5">
          <span className="font-medium text-[#48524C] block">思考留白（英文后停顿回忆再出中文）</span>
          <div className="flex flex-wrap items-center gap-1">
            {THINK_OPTIONS.map((opt) => (
              <button
                key={opt.ms}
                type="button"
                onClick={() => updateCfg({ thinkGapMs: opt.ms })}
                className={`px-2.5 py-1 rounded-lg border font-mono tabular-nums transition-colors cursor-pointer ${
                  config.thinkGapMs === opt.ms
                    ? 'border-[#C2781E] bg-[#FBF2E2] text-[#995B10] font-semibold'
                    : 'border-[#1E342A]/12 bg-[#FAF8F3] text-[#535C56] hover:border-[#1E4D3B]/35'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="font-medium text-[#48524C] block">磨耳朵独立语速</span>
          <div className="flex flex-wrap items-center gap-1">
            {SPEED_OPTIONS.map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => updateCfg({ speakingRate: rate }, false)}
                className={`px-2.5 py-1 rounded-lg border font-mono tabular-nums transition-colors cursor-pointer ${
                  Math.abs(config.speakingRate - rate) < 0.02
                    ? 'border-[#1E4D3B] bg-[#EAF3EE] text-[#1E4D3B] font-semibold'
                    : 'border-[#1E342A]/12 bg-[#FAF8F3] text-[#535C56] hover:border-[#1E4D3B]/35'
                }`}
              >
                {rate}×
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="font-medium text-[#48524C] block">播放顺序</span>
          <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#EFE9DC]">
            {(
              [
                { id: 'sequential', label: '词表顺序' },
                { id: 'shuffle', label: '随机乱序' },
                { id: 'risk', label: '遗忘风险优先' },
              ] as Array<{ id: EarOrderMode; label: string }>
            ).map((ord) => (
              <button
                key={ord.id}
                type="button"
                onClick={() => updateCfg({ order: ord.id }, false)}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  config.order === ord.id
                    ? 'bg-white text-[#1E4D3B] font-semibold shadow-xs'
                    : 'text-[#535C56] hover:text-[#1F2421]'
                }`}
              >
                {ord.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <span className="font-medium text-[#48524C] block">循环与盲听</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  updateCfg({ loopMode: config.loopMode === 'loop' ? 'once' : 'loop' }, false)
                }
                className={`px-2.5 py-1 rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                  config.loopMode === 'loop'
                    ? 'border-[#1E4D3B] bg-[#EAF3EE] text-[#1E4D3B] font-semibold'
                    : 'border-[#1E342A]/12 bg-[#FAF8F3] text-[#535C56]'
                }`}
              >
                {config.loopMode === 'loop' ? '无限循环' : '单轮播完'}
              </button>
              <button
                type="button"
                onClick={() => updateCfg({ blindMask: !config.blindMask }, false)}
                className={`px-2.5 py-1 rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                  config.blindMask
                    ? 'border-[#C2781E] bg-[#FBF2E2] text-[#995B10] font-semibold'
                    : 'border-[#1E342A]/12 bg-[#FAF8F3] text-[#535C56]'
                }`}
              >
                {config.blindMask ? '盲听遮罩：开' : '盲听遮罩：关'}
              </button>
            </div>
          </div>

          <label className="space-y-1.5">
            <span className="font-medium text-[#48524C] block">睡眠定时</span>
            <select
              value={config.sleepMinutes}
              onChange={(e) => updateCfg({ sleepMinutes: Number(e.target.value) || 0 }, false)}
              className="h-8 px-2.5 rounded-lg border border-[#1E342A]/14 bg-[#FAF8F3] text-[#1F2421] text-[12px] cursor-pointer focus:outline-none focus:border-[#1E4D3B]"
            >
              {SLEEP_OPTIONS.map((opt) => (
                <option key={opt.min} value={opt.min}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// PART 2: IMMERSIVE ACOUSTIC EAR-TRAINING PLAYER (Studying Phase)
// ============================================================================
export interface EarTrainingPlayerProps {
  bookId: string;
  bookName: string;
  initialItems: BookWordEntry[];
  config: EarTrainingConfig;
  onChangeConfig: (next: EarTrainingConfig) => void;
  onSpeakFallback: (text: string, lang: string, key?: string, speakingRate?: number) => Promise<void> | void;
  onFetchTtsBytes?: FetchTtsBytesFn;
  onStopSpeech?: () => void;
  onGradeWord: (word: string, grade: VocabSrsGrade, bookId: string) => Promise<void>;
  onRecordDailyProgress: () => void;
  onBackToSetup: () => void;
  onCompleteOnce?: (completedCount: number) => void;
}

export const EarTrainingPlayer: React.FC<EarTrainingPlayerProps> = ({
  bookId,
  bookName,
  initialItems,
  config,
  onChangeConfig,
  onSpeakFallback,
  onFetchTtsBytes,
  onStopSpeech,
  onGradeWord,
  onRecordDailyProgress,
  onBackToSetup,
  onCompleteOnce,
}) => {
  const [playlist, setPlaylist] = useState<BookWordEntry[]>(() =>
    orderEarTrainingQueue(initialItems, config.order),
  );
  const [currentIdx, setCurrentIdx] = useState(0);
  const [roundNum, setRoundNum] = useState(1);
  const [isPlaying, setIsPlaying] = useState(true);
  const [activeStep, setActiveStep] = useState<EarPlaybackStep | null>(null);
  const [thinkRemainingMs, setThinkRemainingMs] = useState(0);
  const [peekRevealed, setPeekRevealed] = useState(false);
  const [rightTab, setRightTab] = useState<'queue' | 'tune'>('queue');
  const [prefetchedCount, setPrefetchedCount] = useState(0);
  const [masteredCount, setMasteredCount] = useState(0);
  const [playerNotice, setPlayerNotice] = useState<string | null>(null);
  const [sleepEndAt, setSleepEndAt] = useState<number | null>(() =>
    config.sleepMinutes > 0 ? Date.now() + config.sleepMinutes * 60_000 : null,
  );
  const [sleepRemainingMs, setSleepRemainingMs] = useState<number>(() =>
    config.sleepMinutes > 0 ? config.sleepMinutes * 60_000 : 0,
  );

  // Phase 2: Offline WAV export state
  const [exportingWav, setExportingWav] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  // Playback engine refs (strictly monotonic, abortable, zero overlap)
  const playSeqRef = useRef(0);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const activeTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const prefetchedWordsRef = useRef<Set<string>>(new Set());
  const configRef = useRef(config);
  configRef.current = config;
  const playlistRef = useRef(playlist);
  playlistRef.current = playlist;
  const activeQueueItemRef = useRef<HTMLButtonElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setPlayerNotice(msg);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setPlayerNotice(null);
    }, 3200);
  }, []);

  const stopActivePlayback = useCallback(() => {
    playSeqRef.current += 1;
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
    if (activeTimerRef.current !== null) {
      window.clearTimeout(activeTimerRef.current);
      activeTimerRef.current = null;
    }
    if (activeAudioRef.current) {
      activeAudioRef.current.onended = null;
      activeAudioRef.current.onerror = null;
      try {
        activeAudioRef.current.pause();
      } catch {
        // ignore
      }
      activeAudioRef.current = null;
    }
    if (activeObjectUrlRef.current) {
      try {
        URL.revokeObjectURL(activeObjectUrlRef.current);
      } catch {
        // ignore
      }
      activeObjectUrlRef.current = null;
    }
    onStopSpeech?.();
  }, [onStopSpeech]);

  // Cleanup everything on unmount
  useEffect(() => {
    return () => {
      stopActivePlayback();
      exportAbortRef.current?.abort();
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
      if ('mediaSession' in navigator) {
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
    };
  }, [stopActivePlayback]);

  // Sleep timer ticker
  useEffect(() => {
    if (!sleepEndAt || !isPlaying) return;
    const tick = () => {
      const rem = sleepEndAt - Date.now();
      if (rem <= 0) {
        setSleepRemainingMs(0);
        setSleepEndAt(null);
        setIsPlaying(false);
        stopActivePlayback();
        showToast('睡眠定时已到，已自动暂停磨耳朵播放');
      } else {
        setSleepRemainingMs(rem);
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [sleepEndAt, isPlaying, stopActivePlayback, showToast]);

  const currentItem = playlist[currentIdx] || null;
  const currentSteps = useMemo(
    () => (currentItem ? buildWordPlaybackSteps(currentItem, config) : []),
    [currentItem, config],
  );
  const currentExample = useMemo(
    () => (currentItem ? resolveWordExample(currentItem) : { en: '', zh: '' }),
    [currentItem],
  );
  const currentSpelled = useMemo(
    () => (currentItem ? buildSpokenSpelling(currentItem.word) : ''),
    [currentItem],
  );

  // Auto-scroll active item in right queue list
  useEffect(() => {
    activeQueueItemRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [currentIdx]);

  // Abortable sleep helper bound to current playback sequence
  const abortableWait = useCallback((ms: number, seq: number, onTick?: (remMs: number) => void): Promise<boolean> => {
    if (ms <= 0) return Promise.resolve(seq === playSeqRef.current);
    return new Promise((resolve) => {
      const start = Date.now();
      const finish = (ok: boolean) => {
        if (activeTimerRef.current !== null) {
          window.clearTimeout(activeTimerRef.current);
          activeTimerRef.current = null;
        }
        resolve(ok);
      };
      if (!onTick) {
        activeTimerRef.current = window.setTimeout(() => {
          finish(seq === playSeqRef.current);
        }, ms);
        return;
      }
      const stepTick = () => {
        if (seq !== playSeqRef.current) {
          finish(false);
          return;
        }
        const rem = Math.max(0, ms - (Date.now() - start));
        onTick(rem);
        if (rem <= 0) {
          finish(true);
        } else {
          activeTimerRef.current = window.setTimeout(stepTick, Math.min(100, rem));
        }
      };
      stepTick();
    });
  }, []);

  // Play one spoken step using IndexedDB-cached TTS audio bytes, falling back smoothly to system/app TTS
  const playSpokenStep = useCallback(
    async (step: EarPlaybackStep, rate: number, seq: number): Promise<boolean> => {
      if (seq !== playSeqRef.current) return false;
      if (!step.text || !step.lang) return true;

      if (onFetchTtsBytes) {
        const controller = new AbortController();
        activeAbortRef.current = controller;
        const bytes = await onFetchTtsBytes(step.text, step.lang, rate, controller.signal);
        if (seq !== playSeqRef.current) return false;

        if (bytes && bytes.byteLength > 0) {
          const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
            type: 'audio/mpeg',
          });
          const objectUrl = URL.createObjectURL(blob);
          activeObjectUrlRef.current = objectUrl;
          const audio = new Audio(objectUrl);
          activeAudioRef.current = audio;

          const played = await new Promise<boolean>((resolve) => {
            let settled = false;
            const done = (ok: boolean) => {
              if (settled) return;
              settled = true;
              audio.onended = null;
              audio.onerror = null;
              if (activeAudioRef.current === audio) activeAudioRef.current = null;
              if (activeObjectUrlRef.current === objectUrl) {
                try {
                  URL.revokeObjectURL(objectUrl);
                } catch {
                  // ignore
                }
                activeObjectUrlRef.current = null;
              }
              resolve(ok);
            };
            audio.onended = () => done(seq === playSeqRef.current);
            audio.onerror = () => done(false);
            audio.play().catch(() => done(false));
          });

          if (seq !== playSeqRef.current) return false;
          if (played) return true;
        }
      }

      // Graceful fallback to App's speech player (handles offline browser speechSynthesis)
      if (seq !== playSeqRef.current) return false;
      try {
        await onSpeakFallback(
          step.text,
          step.lang,
          `ear-${step.kind}-${step.repeatIndex}-${Date.now()}`,
          rate,
        );
      } catch {
        // ignore fallback errors
      }
      return seq === playSeqRef.current;
    },
    [onFetchTtsBytes, onSpeakFallback],
  );

  // N+1 Background Prefetcher: silently warms IndexedDB tts_audio_cache for upcoming word
  const prefetchWord = useCallback(
    async (item: BookWordEntry | undefined, cfg: EarTrainingConfig) => {
      if (!item || !onFetchTtsBytes) return;
      const wordKey = `${item.word.toLowerCase()}|${cfg.speakingRate}|${cfg.wordAccent}`;
      if (prefetchedWordsRef.current.has(wordKey)) return;
      const steps = buildWordPlaybackSteps(item, cfg);
      const unique = new Map<string, { text: string; lang: 'en-US' | 'en-GB' | 'zh-CN' }>();
      for (const s of steps) {
        if (s.kind === 'think' || !s.text || !s.lang) continue;
        unique.set(`${s.lang}|${s.text}`, { text: s.text, lang: s.lang });
      }
      for (const entry of unique.values()) {
        await onFetchTtsBytes(entry.text, entry.lang, cfg.speakingRate);
      }
      prefetchedWordsRef.current.add(wordKey);
      setPrefetchedCount(prefetchedWordsRef.current.size);
    },
    [onFetchTtsBytes],
  );

  // Main automatic word playback effect
  const [replayNonce, setReplayNonce] = useState(0);

  useEffect(() => {
    if (!isPlaying || !currentItem) {
      stopActivePlayback();
      return;
    }

    stopActivePlayback();
    const seq = ++playSeqRef.current;
    setPeekRevealed(false);

    const runWord = async () => {
      const cfg = configRef.current;
      const steps = buildWordPlaybackSteps(currentItem, cfg);

      // Fire-and-forget N+1 background prefetch into IndexedDB cache
      const list = playlistRef.current;
      if (list.length > 1) {
        const nextWord = list[(currentIdx + 1) % list.length];
        void prefetchWord(nextWord, cfg);
      }

      for (let i = 0; i < steps.length; i++) {
        if (seq !== playSeqRef.current) return;
        const step = steps[i];
        setActiveStep(step);

        if (step.kind === 'think') {
          const ok = await abortableWait(step.durationMs || cfg.thinkGapMs, seq, (rem) => {
            setThinkRemainingMs(rem);
          });
          setThinkRemainingMs(0);
          if (!ok) return;
          continue;
        }

        const ok = await playSpokenStep(step, cfg.speakingRate, seq);
        if (!ok || seq !== playSeqRef.current) return;

        if (i < steps.length - 1 && steps[i + 1]?.kind !== 'think') {
          const waited = await abortableWait(cfg.stepGapMs, seq);
          if (!waited) return;
        }
      }

      // Word finished: wait inter-word gap, then advance
      const waitedWord = await abortableWait(cfg.wordGapMs, seq);
      if (!waitedWord || seq !== playSeqRef.current) return;

      const latestList = playlistRef.current;
      if (currentIdx + 1 < latestList.length) {
        setCurrentIdx((idx) => Math.min(latestList.length - 1, idx + 1));
      } else if (configRef.current.loopMode === 'loop' && latestList.length > 0) {
        setRoundNum((r) => r + 1);
        if (configRef.current.order === 'shuffle' && latestList.length > 1) {
          setPlaylist((prev) => orderEarTrainingQueue(prev, 'shuffle'));
        }
        setCurrentIdx(0);
      } else {
        setIsPlaying(false);
        setActiveStep(null);
        showToast('本轮磨耳朵已全部播完');
        onCompleteOnce?.(latestList.length);
      }
    };

    void runWord();
    return () => {
      if (playSeqRef.current === seq) {
        stopActivePlayback();
      }
    };
  }, [
    isPlaying,
    currentIdx,
    currentItem,
    replayNonce,
    stopActivePlayback,
    abortableWait,
    playSpokenStep,
    prefetchWord,
    showToast,
    onCompleteOnce,
  ]);

  const handlePrev = useCallback(() => {
    if (playlist.length === 0) return;
    stopActivePlayback();
    setCurrentIdx((idx) => (idx > 0 ? idx - 1 : playlist.length - 1));
    setReplayNonce((n) => n + 1);
  }, [playlist.length, stopActivePlayback]);

  const handleNext = useCallback(() => {
    if (playlist.length === 0) return;
    stopActivePlayback();
    setCurrentIdx((idx) => (idx + 1 < playlist.length ? idx + 1 : 0));
    setReplayNonce((n) => n + 1);
  }, [playlist.length, stopActivePlayback]);

  const handleReplay = useCallback(() => {
    if (!currentItem) return;
    stopActivePlayback();
    setIsPlaying(true);
    setReplayNonce((n) => n + 1);
  }, [currentItem, stopActivePlayback]);

  const handleTogglePlay = useCallback(() => {
    setIsPlaying((prev) => {
      if (prev) {
        stopActivePlayback();
        return false;
      }
      return true;
    });
  }, [stopActivePlayback]);

  const handleMarkMastered = useCallback(async () => {
    if (!currentItem) return;
    const word = currentItem.word;
    const targetBookId = currentItem.bookId || bookId;
    stopActivePlayback();
    setMasteredCount((c) => c + 1);
    onRecordDailyProgress();
    void onGradeWord(word, 'easy', targetBookId).catch(() => {});

    setPlaylist((prev) => {
      const next = prev.filter((item) => item.word.toLowerCase() !== word.toLowerCase());
      if (next.length === 0) {
        setIsPlaying(false);
        setActiveStep(null);
        showToast(`已掌握「${word}」，当前队列已全部清空`);
      } else {
        setCurrentIdx((idx) => (idx >= next.length ? 0 : idx));
        setReplayNonce((n) => n + 1);
        showToast(`已将「${word}」标为掌握并移出后续循环`);
      }
      return next;
    });
  }, [currentItem, bookId, stopActivePlayback, onRecordDailyProgress, onGradeWord, showToast]);

  const handleRemoveFromQueue = useCallback(
    (word: string, idx: number) => {
      const removingCurrent = idx === currentIdx;
      if (removingCurrent) stopActivePlayback();
      setPlaylist((prev) => {
        const next = prev.filter((_, i) => i !== idx);
        if (next.length === 0) {
          setIsPlaying(false);
          setActiveStep(null);
        } else if (idx < currentIdx) {
          setCurrentIdx((c) => Math.max(0, c - 1));
        } else if (removingCurrent) {
          setCurrentIdx((c) => (c >= next.length ? 0 : c));
          setReplayNonce((n) => n + 1);
        }
        return next;
      });
      showToast(`已从本次播放列表移除「${word}」`);
    },
    [currentIdx, stopActivePlayback, showToast],
  );

  // Media Session API (Headphone / OS Media Keys Integration)
  useEffect(() => {
    if (!('mediaSession' in navigator) || !currentItem) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentItem.word,
        artist: formatSpokenGloss(currentItem.translation, currentItem.word) || bookName,
        album: `Lumina 磨耳朵 · ${bookName}`,
      });
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => setIsPlaying(true));
      navigator.mediaSession.setActionHandler('pause', () => {
        stopActivePlayback();
        setIsPlaying(false);
      });
      navigator.mediaSession.setActionHandler('previoustrack', handlePrev);
      navigator.mediaSession.setActionHandler('nexttrack', handleNext);
    } catch {
      // ignore unsupported environments
    }
  }, [currentItem, bookName, isPlaying, stopActivePlayback, handlePrev, handleNext]);

  // Dedicated Ear-Training Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === ' ') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        handleReplay();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        void handleMarkMastered();
      } else if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        onChangeConfig({ ...configRef.current, blindMask: !configRef.current.blindMask });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, handlePrev, handleNext, handleReplay, handleMarkMastered, onChangeConfig]);

  // Phase 2: One-click 100% local offline WAV compilation
  const handleExportWav = useCallback(async () => {
    if (exportingWav) return;
    if (playlist.length === 0) {
      showToast('当前队列为空，无法导出离线音频');
      return;
    }
    if (!onFetchTtsBytes) {
      showToast('当前语音服务不支持离线 WAV 合成');
      return;
    }
    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExportingWav(true);
    setExportProgress({ done: 0, total: playlist.length, label: '准备本地音频合成…' });
    try {
      const result = await exportEarTrainingWav({
        items: playlist,
        config,
        fetchTtsBytes: (text, lang, rate) => onFetchTtsBytes(text, lang, rate, controller.signal),
        signal: controller.signal,
        onProgress: (done, total, word) => {
          setExportProgress({ done, total, label: word });
        },
      });
      const slug = bookName.replace(/[^\w\u4e00-\u9fff-]+/g, '-').slice(0, 28) || 'lumina';
      const stamp = new Date().toISOString().slice(0, 10);
      triggerBlobDownload(`Lumina-磨耳朵-${slug}-${result.wordCount}词-${stamp}.wav`, result.blob);
      showToast(
        `已离线导出 .wav（${result.wordCount} 词 · 时长 ${formatDurationCompact(result.durationSec)}）`,
      );
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        showToast(err instanceof Error ? err.message : '离线音频导出失败');
      } else {
        showToast('已取消离线音频导出');
      }
    } finally {
      exportAbortRef.current = null;
      setExportingWav(false);
      setExportProgress(null);
    }
  }, [exportingWav, playlist, onFetchTtsBytes, config, bookName, showToast]);

  // Determine blind-listening mask visibility
  const glossPhaseReached =
    activeStep?.kind === 'gloss' || activeStep?.kind === 'exampleEn' || activeStep?.kind === 'exampleZh';
  const hideTextForBlind = config.blindMask && !peekRevealed && !glossPhaseReached;

  const updateLiveConfig = (patch: Partial<EarTrainingConfig>, markCustom = true) => {
    const next = normalizeEarTrainingConfig({
      ...config,
      ...patch,
      preset: markCustom ? 'custom' : patch.preset ?? config.preset,
    });
    if (patch.sleepMinutes !== undefined) {
      if (patch.sleepMinutes > 0) {
        setSleepEndAt(Date.now() + patch.sleepMinutes * 60_000);
        setSleepRemainingMs(patch.sleepMinutes * 60_000);
      } else {
        setSleepEndAt(null);
        setSleepRemainingMs(0);
      }
    }
    onChangeConfig(next);
  };

  // Click any karaoke section to audition it immediately
  const handleAuditionStep = (text: string, lang: 'en-US' | 'en-GB' | 'zh-CN') => {
    if (!text) return;
    setIsPlaying(false);
    stopActivePlayback();
    void onSpeakFallback(text, lang, `ear-manual-${Date.now()}`, config.speakingRate);
  };

  if (playlist.length === 0) {
    return (
      <div className="w-full max-w-[620px] rounded-2xl bg-white border border-[#1E342A]/10 shadow-[0_18px_46px_-24px_rgba(24,38,30,0.16)] p-8 text-center space-y-4">
        <div className="w-12 h-12 mx-auto rounded-full bg-[#EAF3EE] text-[#1E4D3B] flex items-center justify-center">
          <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
        </div>
        <h3 className="font-display text-[22px] font-semibold text-[#1F2421]">
          本次磨耳朵队列已全部掌握
        </h3>
        <p className="text-[13.5px] text-[#535C56]">
          本轮共标记掌握 {masteredCount} 词，复习计划已同步更新至 FSRS 记忆曲线。
        </p>
        <div className="pt-2">
          <button
            type="button"
            onClick={onBackToSetup}
            className="h-10 px-6 rounded-xl bg-[#1E4D3B] hover:bg-[#163B2D] text-white text-[13.5px] font-semibold cursor-pointer"
          >
            重新选词继续磨耳朵
          </button>
        </div>
      </div>
    );
  }

  const thinkPct =
    activeStep?.kind === 'think' && (activeStep.durationMs || config.thinkGapMs) > 0
      ? Math.max(0, Math.min(100, Math.round((thinkRemainingMs / (activeStep.durationMs || config.thinkGapMs)) * 100)))
      : 0;

  return (
    <div className="w-full max-w-[1040px] space-y-3.5">
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_328px] gap-4 items-start">
        {/* ==================== LEFT ZONE: ACOUSTIC KARAOKE STAGE ==================== */}
        <div className="rounded-2xl bg-white border border-[#1E342A]/10 shadow-[0_18px_46px_-24px_rgba(24,38,30,0.16)] overflow-hidden">
          {/* Top Quiet Status & Blind-Mode Strip */}
          <div className="px-6 py-3.5 bg-[#FAF8F3] border-b border-[#1E342A]/8 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-[#535C56]">
            <div className="flex flex-wrap items-center gap-2 tabular-nums">
              <span className="font-semibold text-[#1E4D3B]">
                第 {currentIdx + 1} / {playlist.length} 词
              </span>
              <span aria-hidden="true">·</span>
              <span>第 {roundNum} 轮</span>
              {masteredCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#1E4D3B]">已斩 {masteredCount} 词</span>
                </>
              )}
              {sleepEndAt && sleepRemainingMs > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-mono text-[#C2781E] font-medium">
                    <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                    {formatCountdown(sleepRemainingMs)}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => updateLiveConfig({ blindMask: !config.blindMask }, false)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                  config.blindMask
                    ? 'border-[#C2781E]/40 bg-[#FBF2E2] text-[#995B10]'
                    : 'border-[#1E342A]/12 bg-white text-[#535C56] hover:text-[#1F2421]'
                }`}
                title="盲听遮罩：隐藏拼写与释义，播到释义时自动揭晓 (快捷键 B)"
              >
                {config.blindMask ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{config.blindMask ? '盲听遮罩中' : '盲听遮罩'}</span>
              </button>
            </div>
          </div>

          {/* Core Acoustic Stage Body */}
          {currentItem && (
            <div className="px-6 sm:px-8 py-6 space-y-5">
              {/* Live Step Indicator + Subtle Equalizer */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-2.5 text-[12.5px] font-medium text-[#1E4D3B]">
                  {/* Compositor-only subtle 4-bar equalizer */}
                  <span className="inline-flex items-end gap-[2.5px] h-3.5" aria-hidden="true">
                    {[0.45, 0.9, 0.6, 0.8].map((h, i) => (
                      <span
                        key={i}
                        className="w-[2.5px] rounded-full bg-[#1E4D3B] transition-transform duration-150"
                        style={{
                          height: '14px',
                          transform: isPlaying && activeStep?.kind !== 'think' ? `scaleY(${h})` : 'scaleY(0.28)',
                          transformOrigin: 'bottom',
                          animation:
                            isPlaying && activeStep?.kind !== 'think'
                              ? `pulse ${0.65 + i * 0.14}s ease-in-out infinite alternate`
                              : 'none',
                        }}
                      />
                    ))}
                  </span>
                  <span>
                    {!isPlaying
                      ? '已暂停 · 按 Space 继续播放'
                      : activeStep
                        ? activeStep.kind === 'think'
                          ? `盲听思考留白 · ${(thinkRemainingMs / 1000).toFixed(1)}s`
                          : `${activeStep.label} ${activeStep.repeatIndex}/${activeStep.repeatTotal}${
                              activeStep.accentTag ? ` · ${activeStep.accentTag}` : ''
                            }`
                        : '准备朗读…'}
                  </span>
                </div>
                <span className="text-[12px] font-mono text-[#7B847E] tabular-nums">
                  {config.speakingRate}× · {config.loopMode === 'loop' ? '循环' : '单轮'}
                </span>
              </div>

              {/* Thinking Pause Progress Bar */}
              {activeStep?.kind === 'think' && (
                <div className="rounded-xl bg-[#FBF2E2] border border-[#C2781E]/25 px-4 py-3 space-y-2">
                  <div className="flex items-center justify-between text-[12.5px] font-medium text-[#995B10]">
                    <span>尝试在脑中主动回忆中文释义…</span>
                    <span className="font-mono tabular-nums">{(thinkRemainingMs / 1000).toFixed(1)}s</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#C2781E]/15 overflow-hidden">
                    <div
                      className="h-full bg-[#C2781E] transition-all duration-100"
                      style={{ width: `${thinkPct}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Hero Headword Block */}
              <div
                onClick={() => hideTextForBlind && setPeekRevealed(true)}
                className={`text-center py-3 rounded-2xl transition-colors ${
                  activeStep?.kind === 'word' ? 'bg-[#EAF3EE]/60' : 'bg-[#FAF8F3]/70'
                } ${hideTextForBlind ? 'cursor-pointer' : ''}`}
              >
                <h2
                  className={`font-display text-[36px] sm:text-[44px] font-semibold tracking-[-0.03em] text-[#1F2421] leading-tight transition-all duration-200 ${
                    hideTextForBlind ? 'blur-md select-none opacity-65' : ''
                  }`}
                >
                  {currentItem.word}
                </h2>
                <div
                  className={`mt-2 flex flex-wrap items-center justify-center gap-2.5 font-mono text-[13px] text-[#535C56] transition-all duration-200 ${
                    hideTextForBlind ? 'blur-sm select-none opacity-55' : ''
                  }`}
                >
                  {currentItem.pos && <span className="text-[#1E4D3B] font-semibold">{currentItem.pos}</span>}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleAuditionStep(currentItem.word, 'en-US');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#1E342A]/10 hover:border-[#1E4D3B]/40 text-[#3D4640] cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5 text-[#1E4D3B]" aria-hidden="true" />
                    <span>美 {currentItem.phoneticUs || currentItem.phonetic || '朗读'}</span>
                  </button>
                  {currentItem.phoneticUk && currentItem.phoneticUk !== currentItem.phoneticUs && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleAuditionStep(currentItem.word, 'en-GB');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#1E342A]/10 hover:border-[#1E4D3B]/40 text-[#3D4640] cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5 text-[#1E4D3B]" aria-hidden="true" />
                      <span>英 {currentItem.phoneticUk}</span>
                    </button>
                  )}
                </div>
                {hideTextForBlind && (
                  <p className="mt-2 text-[12px] text-[#995B10]">盲听遮罩已开启 · 点击此处偷看，或待释义播放时自动揭晓</p>
                )}
              </div>

              {/* Karaoke Interactive Track Rows (hairline-separated, no nested cards) */}
              <div className="divide-y divide-[#1E342A]/8 border-t border-b border-[#1E342A]/8">
                {/* Optional Spelling Row */}
                {config.spellCount > 0 && currentSpelled && (
                  <button
                    type="button"
                    onClick={() => handleAuditionStep(currentSpelled, config.wordAccent === 'en-GB' ? 'en-GB' : 'en-US')}
                    className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                      activeStep?.kind === 'spell' ? 'bg-[#EAF3EE]' : 'hover:bg-[#FAF8F3]'
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="text-[11.5px] font-medium text-[#7B847E] mr-2.5">字母拼读</span>
                      <span
                        className={`font-mono text-[14px] tracking-[0.22em] uppercase text-[#1E4D3B] font-semibold ${
                          hideTextForBlind ? 'blur-sm select-none' : ''
                        }`}
                      >
                        {currentItem.word.replace(/[^a-zA-Z]/g, '').split('').join(' ')}
                      </span>
                    </div>
                    <Volume2 className="w-3.5 h-3.5 text-[#7B847E] shrink-0" aria-hidden="true" />
                  </button>
                )}

                {/* Chinese Gloss Row */}
                <button
                  type="button"
                  onClick={() => {
                    setPeekRevealed(true);
                    const gloss = formatSpokenGloss(currentItem.translation, currentItem.word);
                    if (gloss) handleAuditionStep(gloss, 'zh-CN');
                  }}
                  className={`w-full text-left px-3.5 py-3 flex items-start justify-between gap-3 transition-colors cursor-pointer ${
                    activeStep?.kind === 'gloss' ? 'bg-[#EAF3EE]' : 'hover:bg-[#FAF8F3]'
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 text-[11.5px] text-[#7B847E]">
                      <span className="font-medium">中文释义</span>
                      <span className="font-mono tabular-nums">
                        {config.glossCount === 0 ? '已跳过' : `复读 ${config.glossCount} 次`}
                      </span>
                    </div>
                    <div
                      className={`text-[15.5px] leading-relaxed font-medium text-[#1F2421] transition-all duration-200 ${
                        hideTextForBlind ? 'blur-md select-none opacity-55' : ''
                      }`}
                    >
                      {parseDefinitionLines(currentItem.translation)
                        .slice(0, 3)
                        .map((line, i) => (
                          <p key={i}>
                            {line.pos && (
                              <span className="font-mono text-[12px] font-semibold text-[#1E4D3B] mr-1.5">
                                {line.pos}
                              </span>
                            )}
                            {line.text}
                          </p>
                        ))}
                    </div>
                  </div>
                  <Volume2 className="w-3.5 h-3.5 text-[#7B847E] mt-1 shrink-0" aria-hidden="true" />
                </button>

                {/* English & Chinese Example Rows */}
                {(config.exampleEnCount > 0 || config.exampleZhCount > 0 || currentExample.en) && (
                  <div className="divide-y divide-[#1E342A]/6">
                    {currentExample.en ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            handleAuditionStep(
                              currentExample.en,
                              config.wordAccent === 'en-GB' ? 'en-GB' : 'en-US',
                            )
                          }
                          className={`w-full text-left px-3.5 py-3 flex items-start justify-between gap-3 transition-colors cursor-pointer ${
                            activeStep?.kind === 'exampleEn' ? 'bg-[#EAF3EE]' : 'hover:bg-[#FAF8F3]'
                          }`}
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 text-[11.5px] text-[#7B847E]">
                              <span className="font-medium">英文例句</span>
                              <span className="font-mono tabular-nums">
                                {config.exampleEnCount === 0 ? '已跳过' : `复读 ${config.exampleEnCount} 次`}
                              </span>
                            </div>
                            <p
                              className={`text-[14.5px] leading-relaxed text-[#1F2421] transition-all duration-200 ${
                                hideTextForBlind ? 'blur-sm select-none opacity-55' : ''
                              }`}
                            >
                              {currentExample.en}
                            </p>
                          </div>
                          <Volume2 className="w-3.5 h-3.5 text-[#7B847E] mt-1 shrink-0" aria-hidden="true" />
                        </button>

                        {currentExample.zh && (
                          <button
                            type="button"
                            onClick={() => handleAuditionStep(currentExample.zh, 'zh-CN')}
                            className={`w-full text-left px-3.5 py-2.5 flex items-start justify-between gap-3 transition-colors cursor-pointer ${
                              activeStep?.kind === 'exampleZh' ? 'bg-[#EAF3EE]' : 'hover:bg-[#FAF8F3]'
                            }`}
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2 text-[11.5px] text-[#7B847E]">
                                <span className="font-medium">中文例句</span>
                                <span className="font-mono tabular-nums">
                                  {config.exampleZhCount === 0 ? '已跳过' : `复读 ${config.exampleZhCount} 次`}
                                </span>
                              </div>
                              <p
                                className={`text-[13.5px] leading-relaxed text-[#535C56] transition-all duration-200 ${
                                  hideTextForBlind ? 'blur-sm select-none opacity-55' : ''
                                }`}
                              >
                                {currentExample.zh}
                              </p>
                            </div>
                            <Volume2 className="w-3.5 h-3.5 text-[#7B847E] mt-1 shrink-0" aria-hidden="true" />
                          </button>
                        )}
                      </>
                    ) : (
                      <div className="px-3.5 py-2.5 text-[12.5px] text-[#7B847E]">
                        该词条暂未收录例句，播放时已自动跳过例句步骤。
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Tactile Transport Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePrev}
                    className="w-10 h-10 rounded-xl border border-[#1E342A]/14 bg-[#FAF8F3] hover:bg-[#EFE9DC] text-[#1F2421] flex items-center justify-center transition-colors cursor-pointer"
                    title="上一词 (←)"
                    aria-label="上一词"
                  >
                    <SkipBack className="w-4 h-4" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    className="h-11 px-6 rounded-xl bg-[#1E4D3B] hover:bg-[#163B2D] text-white font-semibold text-[14px] inline-flex items-center gap-2 shadow-sm transition-colors cursor-pointer whitespace-nowrap"
                    title="播放 / 暂停 (Space)"
                  >
                    {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                    <span>{isPlaying ? '暂停播放' : '继续播放'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleNext}
                    className="w-10 h-10 rounded-xl border border-[#1E342A]/14 bg-[#FAF8F3] hover:bg-[#EFE9DC] text-[#1F2421] flex items-center justify-center transition-colors cursor-pointer"
                    title="下一词 (→)"
                    aria-label="下一词"
                  >
                    <SkipForward className="w-4 h-4" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={handleReplay}
                    className="w-10 h-10 rounded-xl border border-[#1E342A]/14 bg-[#FAF8F3] hover:bg-[#EFE9DC] text-[#1F2421] flex items-center justify-center transition-colors cursor-pointer"
                    title="重听本词 (R)"
                    aria-label="重听本词"
                  >
                    <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                {/* Active Recall: Mark Mastered -> Drop from loop & sync FSRS */}
                <button
                  type="button"
                  onClick={() => void handleMarkMastered()}
                  className="h-10 px-4 rounded-xl border border-[#1E4D3B]/30 bg-[#EAF3EE] hover:bg-[#DCECE4] text-[#1E4D3B] text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  title="标记为已掌握并移出后续循环，同时同步 FSRS 复习计划 (快捷键 M)"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>已掌握 · 移出循环 (M)</span>
                </button>
              </div>

              {/* Phase 2 Offline WAV Export & Quick Inline Controls */}
              <div className="pt-3 border-t border-[#1E342A]/8 flex flex-wrap items-center justify-between gap-2.5 text-[12px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#EFE9DC]">
                    {SPEED_OPTIONS.map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => updateLiveConfig({ speakingRate: rate }, false)}
                        className={`px-2 py-0.5 rounded-md font-mono tabular-nums cursor-pointer transition-colors ${
                          Math.abs(config.speakingRate - rate) < 0.02
                            ? 'bg-white text-[#1E4D3B] font-semibold shadow-xs'
                            : 'text-[#535C56] hover:text-[#1F2421]'
                        }`}
                      >
                        {rate}×
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      updateLiveConfig({ loopMode: config.loopMode === 'loop' ? 'once' : 'loop' }, false)
                    }
                    className={`h-7 px-2.5 rounded-lg border inline-flex items-center gap-1 cursor-pointer transition-colors ${
                      config.loopMode === 'loop'
                        ? 'border-[#1E4D3B]/30 bg-[#EAF3EE] text-[#1E4D3B] font-medium'
                        : 'border-[#1E342A]/12 bg-[#FAF8F3] text-[#535C56]'
                    }`}
                  >
                    <Repeat className="w-3 h-3" aria-hidden="true" />
                    <span>{config.loopMode === 'loop' ? '循环' : '单轮'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const shuffled = orderEarTrainingQueue(playlist, 'shuffle');
                      setPlaylist(shuffled);
                      setCurrentIdx(0);
                      setReplayNonce((n) => n + 1);
                      showToast('已打乱当前播放队列');
                    }}
                    className="h-7 px-2.5 rounded-lg border border-[#1E342A]/12 bg-[#FAF8F3] hover:bg-[#EFE9DC] text-[#535C56] inline-flex items-center gap-1 cursor-pointer transition-colors"
                    title="立即重新随机打乱当前队列"
                  >
                    <Shuffle className="w-3 h-3" aria-hidden="true" />
                    <span>打乱</span>
                  </button>

                  <select
                    value={config.sleepMinutes}
                    onChange={(e) => updateLiveConfig({ sleepMinutes: Number(e.target.value) || 0 }, false)}
                    aria-label="睡眠定时"
                    className="h-7 px-2 rounded-lg border border-[#1E342A]/12 bg-[#FAF8F3] text-[#535C56] cursor-pointer focus:outline-none focus:border-[#1E4D3B]"
                  >
                    {SLEEP_OPTIONS.map((opt) => (
                      <option key={opt.min} value={opt.min}>
                        定时：{opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Phase 2: One-Click Local Offline WAV Export */}
                <div className="flex items-center gap-2">
                  {exportingWav ? (
                    <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-[#EAF3EE] text-[#1E4D3B] text-[12px] font-medium tabular-nums">
                      <span>
                        本地合成 {exportProgress?.done ?? 0}/{exportProgress?.total ?? playlist.length} ·{' '}
                        {exportProgress?.label || ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => exportAbortRef.current?.abort()}
                        className="text-[#B83A32] hover:underline cursor-pointer"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleExportWav()}
                      className="h-8 px-3 rounded-lg border border-[#1E4D3B]/30 bg-white hover:bg-[#EAF3EE] text-[#1E4D3B] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                      title="在浏览器本地直接拼接完整磨耳朵音频为 .wav 文件，适合导出到手机/车载离线收听"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>导出离线音频 .wav</span>
                    </button>
                  )}
                </div>
              </div>

              {playerNotice && (
                <div className="text-[12.5px] text-[#1E4D3B] font-medium bg-[#EAF3EE]/70 rounded-lg px-3.5 py-2">
                  {playerNotice}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ==================== RIGHT ZONE: PLAYLIST QUEUE & LIVE TUNER ==================== */}
        <aside className="rounded-2xl bg-white border border-[#1E342A]/10 shadow-[0_12px_32px_-18px_rgba(24,38,30,0.12)] overflow-hidden">
          <div className="px-4 py-3 bg-[#FAF8F3] border-b border-[#1E342A]/8 flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#EFE9DC] text-[12px] font-medium">
              <button
                type="button"
                onClick={() => setRightTab('queue')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                  rightTab === 'queue'
                    ? 'bg-white text-[#1E4D3B] font-semibold shadow-xs'
                    : 'text-[#535C56]'
                }`}
              >
                <ListMusic className="w-3.5 h-3.5" aria-hidden="true" />
                <span>词单 ({playlist.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setRightTab('tune')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                  rightTab === 'tune'
                    ? 'bg-white text-[#1E4D3B] font-semibold shadow-xs'
                    : 'text-[#535C56]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                <span>实时调参</span>
              </button>
            </div>

            {prefetchedCount > 0 && (
              <span className="text-[11px] text-[#7B847E] tabular-nums whitespace-nowrap">
                已预热 {prefetchedCount} 词
              </span>
            )}
          </div>

          {rightTab === 'queue' ? (
            <div className="max-h-[470px] overflow-y-auto divide-y divide-[#1E342A]/6">
              {playlist.map((item, idx) => {
                const isCurrent = idx === currentIdx;
                return (
                  <div
                    key={`${item.word}-${idx}`}
                    className={`flex items-center justify-between gap-2 px-3.5 py-2.5 transition-colors ${
                      isCurrent ? 'bg-[#EAF3EE]' : 'hover:bg-[#FAF8F3]'
                    }`}
                  >
                    <button
                      ref={isCurrent ? activeQueueItemRef : null}
                      type="button"
                      onClick={() => {
                        stopActivePlayback();
                        setCurrentIdx(idx);
                        setIsPlaying(true);
                        setReplayNonce((n) => n + 1);
                      }}
                      className="flex-1 min-w-0 text-left flex items-start gap-2.5 cursor-pointer"
                    >
                      <span
                        className={`font-mono text-[11.5px] tabular-nums mt-0.5 w-5 shrink-0 ${
                          isCurrent ? 'text-[#1E4D3B] font-bold' : 'text-[#9AA39D]'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div
                          className={`text-[13.5px] truncate ${
                            isCurrent ? 'font-semibold text-[#1E4D3B]' : 'font-medium text-[#1F2421]'
                          }`}
                        >
                          {item.word}
                        </div>
                        <div className="text-[11.5px] text-[#7B847E] truncate">
                          {compactGlossText(item.translation)}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveFromQueue(item.word, idx)}
                      aria-label={`从队列移除 ${item.word}`}
                      title="移出本次播放列表"
                      className="p-1 rounded text-[#9AA39D] hover:text-[#B83A32] hover:bg-white/80 cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="p-4 space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {(['commute', 'deep', 'blind'] as Array<Exclude<EarTrainingPresetId, 'custom'>>).map((pid) => (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => onChangeConfig(applyEarPreset(config, pid))}
                    className={`px-2.5 py-1 rounded-lg text-[12px] border cursor-pointer transition-colors ${
                      config.preset === pid
                        ? 'border-[#1E4D3B] bg-[#EAF3EE] text-[#1E4D3B] font-semibold'
                        : 'border-[#1E342A]/12 bg-[#FAF8F3] text-[#535C56]'
                    }`}
                  >
                    {EAR_TRAINING_PRESETS[pid].label}
                  </button>
                ))}
              </div>
              <div className="divide-y divide-[#1E342A]/8">
                <RepeatStepper
                  label="单词朗读"
                  value={config.wordCount}
                  max={5}
                  onChange={(wordCount) => updateLiveConfig({ wordCount })}
                />
                <RepeatStepper
                  label="中文释义"
                  value={config.glossCount}
                  max={3}
                  onChange={(glossCount) => updateLiveConfig({ glossCount })}
                />
                <RepeatStepper
                  label="英文例句"
                  value={config.exampleEnCount}
                  max={3}
                  onChange={(exampleEnCount) => updateLiveConfig({ exampleEnCount })}
                />
                <RepeatStepper
                  label="中文例句"
                  value={config.exampleZhCount}
                  max={2}
                  onChange={(exampleZhCount) => updateLiveConfig({ exampleZhCount })}
                />
              </div>
              <div className="space-y-1.5 pt-1">
                <span className="text-[12px] font-medium text-[#535C56] block">思考留白</span>
                <div className="flex flex-wrap gap-1">
                  {THINK_OPTIONS.map((opt) => (
                    <button
                      key={opt.ms}
                      type="button"
                      onClick={() => updateLiveConfig({ thinkGapMs: opt.ms })}
                      className={`px-2 py-0.5 rounded-md border text-[11.5px] font-mono tabular-nums cursor-pointer ${
                        config.thinkGapMs === opt.ms
                          ? 'border-[#C2781E] bg-[#FBF2E2] text-[#995B10] font-semibold'
                          : 'border-[#1E342A]/12 bg-[#FAF8F3] text-[#535C56]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5 pt-1">
                <span className="text-[12px] font-medium text-[#535C56] block">单词口音与拼读</span>
                <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                  {(['en-US', 'en-GB', 'alternate'] as EarAccentMode[]).map((acc) => (
                    <button
                      key={acc}
                      type="button"
                      onClick={() => updateLiveConfig({ wordAccent: acc })}
                      className={`px-2 py-0.5 rounded-md border cursor-pointer ${
                        config.wordAccent === acc
                          ? 'border-[#1E4D3B] bg-[#EAF3EE] text-[#1E4D3B] font-semibold'
                          : 'border-[#1E342A]/12 bg-[#FAF8F3] text-[#535C56]'
                      }`}
                    >
                      {acc === 'en-US' ? '美音' : acc === 'en-GB' ? '英音' : '美英交替'}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => updateLiveConfig({ spellCount: config.spellCount > 0 ? 0 : 1 })}
                    className={`px-2 py-0.5 rounded-md border cursor-pointer ${
                      config.spellCount > 0
                        ? 'border-[#1E4D3B] bg-[#EAF3EE] text-[#1E4D3B] font-semibold'
                        : 'border-[#1E342A]/12 bg-[#FAF8F3] text-[#535C56]'
                    }`}
                  >
                    {config.spellCount > 0 ? '拼读：开' : '拼读：关'}
                  </button>
                </div>
              </div>
              <p className="text-[11.5px] text-[#7B847E] pt-1">
                调整立即生效，按 <span className="font-mono">R</span> 可用新节奏重听当前词。
              </p>
            </div>
          )}
        </aside>
      </div>

      {/* Quiet Footer Shortcut Guide */}
      <div className="text-center text-[12px] text-[#7B847E] tabular-nums">
        快捷键：Space 播放/暂停 · ← / → 切词 · R 重听本词 · M 标记已掌握移出循环 · B 切换盲听遮罩 · 支持蓝牙耳机线控切歌
      </div>
    </div>
  );
};
