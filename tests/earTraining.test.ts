import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EAR_TRAINING_CONFIG,
  EAR_TRAINING_PRESETS,
  applyEarPreset,
  buildSpokenSpelling,
  buildWordPlaybackSteps,
  computeForgettingRiskScore,
  encodePcm16Wav,
  estimateEarSessionSeconds,
  formatSpokenGloss,
  normalizeEarTrainingConfig,
  orderEarTrainingQueue,
  type EarWordItem,
} from '../src/shared/earTraining/index';

describe('Ear-Training Engine & Offline WAV Encoder', () => {
  const sampleWord: EarWordItem = {
    word: 'resilient',
    phoneticUs: '/rɪˈzɪljənt/',
    phoneticUk: '/rɪˈzɪliənt/',
    translation: 'adj. 有弹性的；能迅速恢复的\n[医] 复原力强的（常用）',
    examples: [
      {
        en: 'A resilient architecture recovers quickly from faults.',
        zh: '有韧性的架构能从故障中迅速恢复。',
      },
    ],
  };

  it('normalizes and clamps EarTrainingConfig values safely', () => {
    const cfg = normalizeEarTrainingConfig({
      wordCount: 99,
      glossCount: -4,
      exampleEnCount: 7,
      exampleZhCount: 5,
      spellCount: 3,
      thinkGapMs: 9999,
      speakingRate: 3.5,
      sleepMinutes: 999,
      blindMask: true,
    });
    expect(cfg.wordCount).toBe(5);
    expect(cfg.glossCount).toBe(0);
    expect(cfg.exampleEnCount).toBe(3);
    expect(cfg.exampleZhCount).toBe(2);
    expect(cfg.spellCount).toBe(1);
    expect(cfg.thinkGapMs).toBe(4000);
    expect(cfg.speakingRate).toBe(1.35);
    expect(cfg.sleepMinutes).toBe(120);
    expect(cfg.blindMask).toBe(true);
  });

  it('applies commute / deep / blind presets while preserving user playback prefs', () => {
    const base = normalizeEarTrainingConfig({
      ...DEFAULT_EAR_TRAINING_CONFIG,
      speakingRate: 1.15,
      order: 'risk',
      sleepMinutes: 30,
    });

    const commute = applyEarPreset(base, 'commute');
    expect(commute.preset).toBe('commute');
    expect(commute.wordCount).toBe(2);
    expect(commute.glossCount).toBe(1);
    expect(commute.exampleEnCount).toBe(0);
    expect(commute.speakingRate).toBe(1.15);
    expect(commute.order).toBe('risk');
    expect(commute.sleepMinutes).toBe(30);

    const blind = applyEarPreset(base, 'blind');
    expect(blind.preset).toBe('blind');
    expect(blind.thinkGapMs).toBe(2000);
    expect(blind.blindMask).toBe(true);
    expect(EAR_TRAINING_PRESETS.deep.patch.wordAccent).toBe('alternate');
  });

  it('builds exact playback steps with custom repeat counts, alternating accents, spelling, and think pause', () => {
    const cfg = normalizeEarTrainingConfig({
      wordCount: 3,
      wordAccent: 'alternate',
      spellCount: 1,
      thinkGapMs: 2000,
      glossCount: 2,
      exampleEnCount: 2,
      exampleZhCount: 1,
    });
    const steps = buildWordPlaybackSteps(sampleWord, cfg);

    expect(steps.map((s) => s.kind)).toEqual([
      'word',
      'word',
      'word',
      'spell',
      'think',
      'gloss',
      'gloss',
      'exampleEn',
      'exampleEn',
      'exampleZh',
    ]);
    expect(steps[0].lang).toBe('en-US');
    expect(steps[1].lang).toBe('en-GB');
    expect(steps[2].lang).toBe('en-US');
    expect(steps[3].text).toBe('r, e, s, i, l, i, e, n, t');
    expect(steps[4].durationMs).toBe(2000);
    expect(steps[5].lang).toBe('zh-CN');
    expect(steps[9].lang).toBe('zh-CN');
  });

  it('gracefully skips missing examples and falls back to 1 word step when all counts are 0', () => {
    const noExample: EarWordItem = { word: 'ephemeral', translation: 'adj. 短暂的' };
    const cfgNoEx = normalizeEarTrainingConfig({
      wordCount: 2,
      glossCount: 1,
      exampleEnCount: 2,
      exampleZhCount: 1,
      thinkGapMs: 0,
    });
    const steps = buildWordPlaybackSteps(noExample, cfgNoEx);
    expect(steps.map((s) => s.kind)).toEqual(['word', 'word', 'gloss']);

    const allZero = normalizeEarTrainingConfig({
      wordCount: 0,
      spellCount: 0,
      glossCount: 0,
      exampleEnCount: 0,
      exampleZhCount: 0,
      thinkGapMs: 2000,
    });
    const fallbackSteps = buildWordPlaybackSteps(noExample, allZero);
    expect(fallbackSteps).toHaveLength(1);
    expect(fallbackSteps[0].kind).toBe('word');
    expect(fallbackSteps[0].text).toBe('ephemeral');
  });

  it('formats spoken Chinese gloss cleanly without POS prefixes or bracketed notes', () => {
    const gloss = formatSpokenGloss('adj. 有弹性的；能迅速恢复的\n[医] 复原力强的（常用）', 'resilient');
    expect(gloss).not.toContain('adj.');
    expect(gloss).not.toContain('[医]');
    expect(gloss).not.toContain('（常用）');
    expect(gloss).toContain('有弹性的');
    expect(buildSpokenSpelling('hello-world')).toBe('h, e, l, l, o, w, o, r, l, d');
  });

  it('orders queue by forgetting risk prioritizing overdue learning & high-lapse words over mastered ones', () => {
    const now = Date.now();
    const items: EarWordItem[] = [
      { word: 'mastered-word', status: 'mastered', stability: 30, lapses: 0 },
      { word: 'overdue-hard', status: 'learning', nextReviewAt: now - 86400000 * 5, lapses: 3, stability: 2 },
      { word: 'fresh-new', status: 'new', lookupCount: 2 },
    ];
    const riskOrdered = orderEarTrainingQueue(items, 'risk', now);
    expect(riskOrdered[0].word).toBe('overdue-hard');
    expect(riskOrdered[2].word).toBe('mastered-word');
    expect(computeForgettingRiskScore(items[1], now)).toBeGreaterThan(
      computeForgettingRiskScore(items[0], now),
    );

    const shuffled = orderEarTrainingQueue(items, 'shuffle', now);
    expect(shuffled.map((x) => x.word).sort()).toEqual(['fresh-new', 'mastered-word', 'overdue-hard']);
  });

  it('estimates realistic session duration and encodes valid 24kHz mono PCM16 RIFF/WAVE bytes', () => {
    const sec = estimateEarSessionSeconds([sampleWord], DEFAULT_EAR_TRAINING_CONFIG);
    expect(sec).toBeGreaterThan(5);

    const samples = new Float32Array([0, 0.5, -0.5, 1.5, -1.5]);
    const wav = encodePcm16Wav(samples, 24000);
    expect(wav.byteLength).toBe(44 + samples.length * 2);

    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    const ascii = (offset: number, len: number) =>
      String.fromCharCode(...wav.slice(offset, offset + len));

    expect(ascii(0, 4)).toBe('RIFF');
    expect(ascii(8, 4)).toBe('WAVE');
    expect(ascii(12, 4)).toBe('fmt ');
    expect(ascii(36, 4)).toBe('data');
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // Mono
    expect(view.getUint32(24, true)).toBe(24000); // Sample rate
    expect(view.getUint16(34, true)).toBe(16); // Bits per sample
    expect(view.getUint32(40, true)).toBe(samples.length * 2);
    // Clamping check (+1.5 -> 32767, -1.5 -> -32768)
    expect(view.getInt16(44 + 3 * 2, true)).toBe(32767);
    expect(view.getInt16(44 + 4 * 2, true)).toBe(-32768);
  });
});
