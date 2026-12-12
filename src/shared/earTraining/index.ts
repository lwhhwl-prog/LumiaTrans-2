/**
 * Lumina Translate — Shared Ear-Training (磨耳朵) Engine & Offline WAV Exporter
 * Works identically in Web Studio (React/Vite) and Chrome Extension (lumina-core.js).
 *
 * Features:
 * - 3 one-click rhythm presets (通勤速刷 / 深度精听 / 盲听自测) + full per-item custom counts
 * - US / UK / US-UK alternating accent playback
 * - Letter-by-letter spelling step
 * - Configurable active-recall thinking pause ("思考留白") before Chinese gloss
 * - Smart forgetting-risk ordering (FSRS stability / due / mastery / lookup frequency)
 * - Phase 2: 100% local offline WAV audio compilation (PCM16 24kHz mono) via Web Audio API
 */

export type EarTrainingPresetId = 'commute' | 'deep' | 'blind' | 'custom';
export type EarAccentMode = 'en-US' | 'en-GB' | 'alternate';
export type EarOrderMode = 'sequential' | 'shuffle' | 'risk';
export type EarLoopMode = 'once' | 'loop';
export type EarStepKind = 'word' | 'spell' | 'think' | 'gloss' | 'exampleEn' | 'exampleZh';

export interface EarTrainingConfig {
  preset: EarTrainingPresetId;
  wordCount: number;        // 0..5
  wordAccent: EarAccentMode;
  spellCount: number;       // 0..1
  thinkGapMs: number;       // 0 | 1000 | 1500 | 2000 | 3000
  glossCount: number;       // 0..3
  exampleEnCount: number;   // 0..3
  exampleZhCount: number;   // 0..2
  stepGapMs: number;        // 200..1500
  wordGapMs: number;        // 400..2500
  speakingRate: number;     // 0.75..1.35
  order: EarOrderMode;
  loopMode: EarLoopMode;
  sleepMinutes: number;     // 0 | 15 | 30 | 45 | 60
  blindMask: boolean;
}

export interface EarWordItem {
  word: string;
  phoneticUs?: string;
  phoneticUk?: string;
  phonetic?: string;
  translation?: string;
  pos?: string;
  chapter?: string;
  examples?: Array<{ en?: string; zh?: string }>;
  contextSentence?: string;
  contextSentenceZh?: string;
  // Optional FSRS / mastery metadata for risk ordering
  status?: string;
  nextReviewAt?: number;
  stability?: number;
  lapses?: number;
  lookupCount?: number;
}

export interface EarPlaybackStep {
  kind: EarStepKind;
  label: string;
  text: string;
  lang: 'en-US' | 'en-GB' | 'zh-CN' | '';
  repeatIndex: number;   // 1-based
  repeatTotal: number;
  accentTag?: '美音' | '英音';
  durationMs?: number;   // used for 'think' pause steps
}

export const EAR_TRAINING_PRESETS: Record<
  Exclude<EarTrainingPresetId, 'custom'>,
  {
    id: Exclude<EarTrainingPresetId, 'custom'>;
    label: string;
    desc: string;
    patch: Omit<EarTrainingConfig, 'order' | 'loopMode' | 'sleepMinutes' | 'speakingRate'>;
  }
> = {
  commute: {
    id: 'commute',
    label: '通勤速刷',
    desc: '词×2 → 释义×1 · 紧凑高效',
    patch: {
      preset: 'commute',
      wordCount: 2,
      wordAccent: 'en-US',
      spellCount: 0,
      thinkGapMs: 0,
      glossCount: 1,
      exampleEnCount: 0,
      exampleZhCount: 0,
      stepGapMs: 320,
      wordGapMs: 700,
      blindMask: false,
    },
  },
  deep: {
    id: 'deep',
    label: '深度精听',
    desc: '词×2(美英交替) → 释义×1 → 英例×2 → 中例×1',
    patch: {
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
      blindMask: false,
    },
  },
  blind: {
    id: 'blind',
    label: '盲听自测',
    desc: '词×2 → 留白 2s 回忆 → 释义×1 → 英例×1',
    patch: {
      preset: 'blind',
      wordCount: 2,
      wordAccent: 'en-US',
      spellCount: 0,
      thinkGapMs: 2000,
      glossCount: 1,
      exampleEnCount: 1,
      exampleZhCount: 0,
      stepGapMs: 400,
      wordGapMs: 900,
      blindMask: true,
    },
  },
};

export const DEFAULT_EAR_TRAINING_CONFIG: EarTrainingConfig = {
  ...EAR_TRAINING_PRESETS.deep.patch,
  speakingRate: 1.0,
  order: 'sequential',
  loopMode: 'loop',
  sleepMinutes: 0,
};

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function normalizeEarTrainingConfig(raw?: Partial<EarTrainingConfig> | null): EarTrainingConfig {
  const src = raw && typeof raw === 'object' ? raw : {};
  const preset: EarTrainingPresetId =
    src.preset === 'commute' || src.preset === 'deep' || src.preset === 'blind' || src.preset === 'custom'
      ? src.preset
      : DEFAULT_EAR_TRAINING_CONFIG.preset;
  const wordAccent: EarAccentMode =
    src.wordAccent === 'en-US' || src.wordAccent === 'en-GB' || src.wordAccent === 'alternate'
      ? src.wordAccent
      : DEFAULT_EAR_TRAINING_CONFIG.wordAccent;
  const order: EarOrderMode =
    src.order === 'sequential' || src.order === 'shuffle' || src.order === 'risk'
      ? src.order
      : DEFAULT_EAR_TRAINING_CONFIG.order;
  const loopMode: EarLoopMode = src.loopMode === 'once' || src.loopMode === 'loop' ? src.loopMode : 'loop';
  const rawRate = Number(src.speakingRate);
  const speakingRate = Number.isFinite(rawRate)
    ? Math.round(Math.min(1.35, Math.max(0.75, rawRate)) * 20) / 20
    : 1.0;

  return {
    preset,
    wordCount: clampInt(src.wordCount, 0, 5, DEFAULT_EAR_TRAINING_CONFIG.wordCount),
    wordAccent,
    spellCount: clampInt(src.spellCount, 0, 1, DEFAULT_EAR_TRAINING_CONFIG.spellCount),
    thinkGapMs: clampInt(src.thinkGapMs, 0, 4000, DEFAULT_EAR_TRAINING_CONFIG.thinkGapMs),
    glossCount: clampInt(src.glossCount, 0, 3, DEFAULT_EAR_TRAINING_CONFIG.glossCount),
    exampleEnCount: clampInt(src.exampleEnCount, 0, 3, DEFAULT_EAR_TRAINING_CONFIG.exampleEnCount),
    exampleZhCount: clampInt(src.exampleZhCount, 0, 2, DEFAULT_EAR_TRAINING_CONFIG.exampleZhCount),
    stepGapMs: clampInt(src.stepGapMs, 150, 1500, DEFAULT_EAR_TRAINING_CONFIG.stepGapMs),
    wordGapMs: clampInt(src.wordGapMs, 300, 3000, DEFAULT_EAR_TRAINING_CONFIG.wordGapMs),
    speakingRate,
    order,
    loopMode,
    sleepMinutes: clampInt(src.sleepMinutes, 0, 120, 0),
    blindMask: Boolean(src.blindMask),
  };
}

export function applyEarPreset(
  current: EarTrainingConfig,
  presetId: Exclude<EarTrainingPresetId, 'custom'>,
): EarTrainingConfig {
  const preset = EAR_TRAINING_PRESETS[presetId] || EAR_TRAINING_PRESETS.deep;
  return {
    ...current,
    ...preset.patch,
  };
}

/**
 * Condense multi-line dictionary Chinese glosses into clean, concise spoken Chinese
 * so TTS doesn't read raw POS codes or endless redundant synonyms.
 */
export function formatSpokenGloss(rawTranslation: string | undefined, word = ''): string {
  const raw = String(rawTranslation || '').trim();
  if (!raw) return '';
  if (word && raw.toLowerCase() === word.trim().toLowerCase()) return '';

  const lines = raw
    .split(/\r?\n+/)
    .map((line) =>
      line
        .replace(/^\s*(?:n|v|vt|vi|adj|adv|prep|conj|pron|art|int|num|a|aux|pl)\.\s*/i, '')
        .replace(/\[[^\]]*\]/g, '')
        .replace(/\([^)]*\)/g, '')
        .replace(/（[^）]*）/g, '')
        .trim(),
    )
    .filter(Boolean);

  if (lines.length === 0) return raw.slice(0, 42);
  const picked = lines.slice(0, 2).join('，');
  const trimmed = picked.replace(/[;；]+/g, '，').replace(/，{2,}/g, '，').trim();
  return trimmed.length > 52 ? trimmed.slice(0, 50) : trimmed;
}

/**
 * Convert an English word into clear spoken letter spelling (e.g. "resilient" -> "r, e, s, i, l, i, e, n, t").
 */
export function buildSpokenSpelling(word: string): string {
  const letters = String(word || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  if (!letters || letters.length > 26) return '';
  return letters.split('').join(', ');
}

export function resolveWordExample(item: EarWordItem): { en: string; zh: string } {
  const firstEx = Array.isArray(item.examples) ? item.examples.find((e) => e?.en && e.en.trim()) : null;
  const en = String(firstEx?.en || item.contextSentence || '').trim();
  const zh = String(firstEx?.zh || item.contextSentenceZh || '').trim();
  return { en, zh };
}

/**
 * Build the ordered playback step script for a single word according to user's EarTrainingConfig.
 */
export function buildWordPlaybackSteps(item: EarWordItem, cfg: EarTrainingConfig): EarPlaybackStep[] {
  const config = normalizeEarTrainingConfig(cfg);
  const steps: EarPlaybackStep[] = [];
  const word = String(item?.word || '').trim();
  if (!word) return steps;

  // 1. Word English pronunciation (0..5 times, supporting US / UK / US-UK alternating)
  for (let i = 1; i <= config.wordCount; i++) {
    const lang: 'en-US' | 'en-GB' =
      config.wordAccent === 'alternate'
        ? i % 2 === 1
          ? 'en-US'
          : 'en-GB'
        : config.wordAccent;
    steps.push({
      kind: 'word',
      label: '单词朗读',
      text: word,
      lang,
      repeatIndex: i,
      repeatTotal: config.wordCount,
      accentTag: lang === 'en-GB' ? '英音' : '美音',
    });
  }

  // 2. Optional letter-by-letter spelling
  if (config.spellCount > 0) {
    const spelled = buildSpokenSpelling(word);
    if (spelled) {
      for (let i = 1; i <= config.spellCount; i++) {
        steps.push({
          kind: 'spell',
          label: '字母拼读',
          text: spelled,
          lang: config.wordAccent === 'en-GB' ? 'en-GB' : 'en-US',
          repeatIndex: i,
          repeatTotal: config.spellCount,
        });
      }
    }
  }

  const spokenGloss = formatSpokenGloss(item.translation, word);
  const { en: exampleEn, zh: exampleZh } = resolveWordExample(item);

  // 3. Active-recall thinking pause before revealing Chinese meaning (only if something follows or word was spoken)
  if (config.thinkGapMs > 0 && (config.wordCount > 0 || config.spellCount > 0) && (config.glossCount > 0 && spokenGloss)) {
    steps.push({
      kind: 'think',
      label: '盲听思考留白',
      text: '',
      lang: '',
      repeatIndex: 1,
      repeatTotal: 1,
      durationMs: config.thinkGapMs,
    });
  }

  // 4. Chinese gloss (0..3 times)
  if (config.glossCount > 0 && spokenGloss) {
    for (let i = 1; i <= config.glossCount; i++) {
      steps.push({
        kind: 'gloss',
        label: '中文释义',
        text: spokenGloss,
        lang: 'zh-CN',
        repeatIndex: i,
        repeatTotal: config.glossCount,
      });
    }
  }

  // 5. English example sentence (0..3 times)
  if (config.exampleEnCount > 0 && exampleEn) {
    const exLang: 'en-US' | 'en-GB' = config.wordAccent === 'en-GB' ? 'en-GB' : 'en-US';
    for (let i = 1; i <= config.exampleEnCount; i++) {
      steps.push({
        kind: 'exampleEn',
        label: '英文例句',
        text: exampleEn,
        lang: exLang,
        repeatIndex: i,
        repeatTotal: config.exampleEnCount,
        accentTag: exLang === 'en-GB' ? '英音' : '美音',
      });
    }
  }

  // 6. Chinese example translation (0..2 times)
  if (config.exampleZhCount > 0 && exampleZh) {
    for (let i = 1; i <= config.exampleZhCount; i++) {
      steps.push({
        kind: 'exampleZh',
        label: '中文例句',
        text: exampleZh,
        lang: 'zh-CN',
        repeatIndex: i,
        repeatTotal: config.exampleZhCount,
      });
    }
  }

  // Safety fallback: if user set every count to 0 or word lacked fields, speak the English word once
  if (steps.length === 0) {
    steps.push({
      kind: 'word',
      label: '单词朗读',
      text: word,
      lang: 'en-US',
      repeatIndex: 1,
      repeatTotal: 1,
      accentTag: '美音',
    });
  }

  return steps;
}

/**
 * Compute forgetting risk score (higher = more urgent to listen first).
 */
export function computeForgettingRiskScore(item: EarWordItem, now = Date.now()): number {
  let score = 0;
  const status = item.status || 'new';
  if (status === 'learning') score += 45;
  else if (status === 'new') score += 30;
  else if (status === 'mastered') score -= 40;

  if (typeof item.nextReviewAt === 'number' && item.nextReviewAt > 0 && item.nextReviewAt <= now) {
    const overdueDays = Math.min(30, (now - item.nextReviewAt) / 86400000);
    score += 35 + overdueDays * 1.2;
  }
  if (typeof item.lapses === 'number' && item.lapses > 0) {
    score += Math.min(30, item.lapses * 8);
  }
  if (typeof item.stability === 'number' && item.stability > 0) {
    score += Math.max(0, 20 - Math.min(20, item.stability));
  }
  if (typeof item.lookupCount === 'number' && item.lookupCount > 0) {
    score += Math.min(24, item.lookupCount * 4);
  }
  return score;
}

export function orderEarTrainingQueue<T extends EarWordItem>(
  items: T[],
  order: EarOrderMode,
  now = Date.now(),
): T[] {
  const copy = [...items];
  if (order === 'shuffle') {
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }
  if (order === 'risk') {
    return copy.sort((a, b) => computeForgettingRiskScore(b, now) - computeForgettingRiskScore(a, now));
  }
  return copy;
}

export function estimateEarSessionSeconds(items: EarWordItem[], cfg: EarTrainingConfig): number {
  const config = normalizeEarTrainingConfig(cfg);
  const rate = config.speakingRate || 1.0;
  let totalSec = 0;
  for (const item of items) {
    const steps = buildWordPlaybackSteps(item, config);
    for (const s of steps) {
      if (s.kind === 'think') {
        totalSec += (s.durationMs || 0) / 1000;
      } else if (s.kind === 'word') {
        totalSec += 0.85 / rate;
      } else if (s.kind === 'spell') {
        totalSec += Math.max(1.2, s.text.length * 0.14) / rate;
      } else if (s.kind === 'gloss') {
        totalSec += Math.max(1.1, s.text.length * 0.16) / rate;
      } else {
        totalSec += Math.max(2.0, s.text.length * 0.075) / rate;
      }
      totalSec += config.stepGapMs / 1000;
    }
    totalSec += config.wordGapMs / 1000;
  }
  return Math.round(totalSec);
}

// ===========================================================================
// Phase 2: 100% Offline Local WAV Audio Compiler (24kHz Mono PCM16)
// ===========================================================================

/**
 * Pure PCM16 mono RIFF/WAVE encoder (zero external dependencies, universal playback).
 */
export function encodePcm16Wav(samples: Float32Array, sampleRate = 24000): Uint8Array {
  const numChannels = 1;
  const bitsPerSample = 16;
  const blockAlign = numChannels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true);  // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

function resampleMonoLinear(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = input[idx] ?? 0;
    const b = input[Math.min(idx + 1, input.length - 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

function mixAudioBufferToMono(buf: AudioBuffer, targetRate: number): Float32Array {
  const len = buf.length;
  const chCount = buf.numberOfChannels;
  const mono = new Float32Array(len);
  for (let ch = 0; ch < chCount; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      mono[i] += data[i] / chCount;
    }
  }
  return resampleMonoLinear(mono, buf.sampleRate, targetRate);
}

export interface ExportEarWavOptions {
  items: EarWordItem[];
  config: EarTrainingConfig;
  /** Caller supplies TTS binary fetch (already hitting local tts_audio_cache when warm) */
  fetchTtsBytes: (text: string, lang: 'en-US' | 'en-GB' | 'zh-CN', speakingRate: number) => Promise<Uint8Array | null>;
  sampleRate?: number;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number, currentWord: string) => void;
}

/**
 * Compile an entire Ear-Training queue (all selected words, repeat counts, thinking pauses,
 * and inter-step/inter-word gaps) into a single portable 24kHz mono WAV Blob completely locally.
 */
export async function exportEarTrainingWav(options: ExportEarWavOptions): Promise<{
  blob: Blob;
  durationSec: number;
  wordCount: number;
  clipCount: number;
}> {
  const sampleRate = options.sampleRate || 24000;
  const cfg = normalizeEarTrainingConfig(options.config);
  const items = options.items || [];
  if (items.length === 0) {
    throw new Error('没有可导出的磨耳朵词条');
  }

  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;
  if (!AudioCtx) {
    throw new Error('当前浏览器不支持 Web Audio 本地音频拼接');
  }

  const ctx = new AudioCtx();
  const decodedCache = new Map<string, Float32Array>();
  const chunks: Float32Array[] = [];
  let totalSamples = 0;
  let clipCount = 0;

  const pushSilence = (ms: number) => {
    const count = Math.max(0, Math.round((ms / 1000) * sampleRate));
    if (count > 0) {
      chunks.push(new Float32Array(count));
      totalSamples += count;
    }
  };

  try {
    for (let wi = 0; wi < items.length; wi++) {
      if (options.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const item = items[wi];
      options.onProgress?.(wi, items.length, item.word);
      const steps = buildWordPlaybackSteps(item, cfg);

      for (let si = 0; si < steps.length; si++) {
        if (options.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const step = steps[si];
        if (step.kind === 'think') {
          pushSilence(step.durationMs || cfg.thinkGapMs);
          continue;
        }
        if (!step.text || !step.lang) continue;

        const cacheKey = `${step.lang}|${cfg.speakingRate}|${step.text}`;
        let pcm = decodedCache.get(cacheKey) || null;
        if (!pcm) {
          const bytes = await options.fetchTtsBytes(step.text, step.lang, cfg.speakingRate);
          if (bytes && bytes.byteLength > 0) {
            const copyBuf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
            try {
              const audioBuf = await ctx.decodeAudioData(copyBuf);
              pcm = mixAudioBufferToMono(audioBuf, sampleRate);
              decodedCache.set(cacheKey, pcm);
            } catch {
              pcm = null;
            }
          }
        }

        if (pcm && pcm.length > 0) {
          chunks.push(pcm);
          totalSamples += pcm.length;
          clipCount += 1;
        }
        if (si < steps.length - 1 && steps[si + 1]?.kind !== 'think') {
          pushSilence(cfg.stepGapMs);
        }
      }

      if (wi < items.length - 1) {
        pushSilence(cfg.wordGapMs);
      }
    }
    options.onProgress?.(items.length, items.length, '正在封装本地 WAV 音频…');
  } finally {
    try {
      await ctx.close();
    } catch {
      // ignore
    }
  }

  if (totalSamples === 0) {
    throw new Error('未能合成任何有效语音片段，请检查网络或切换语音引擎后重试');
  }

  const merged = new Float32Array(totalSamples);
  let cursor = 0;
  for (const c of chunks) {
    merged.set(c, cursor);
    cursor += c.length;
  }

  const wavBytes = encodePcm16Wav(merged, sampleRate);
  const blob = new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' });
  return {
    blob,
    durationSec: Math.round((totalSamples / sampleRate) * 10) / 10,
    wordCount: items.length,
    clipCount,
  };
}
