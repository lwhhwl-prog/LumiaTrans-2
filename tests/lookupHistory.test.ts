import { describe, expect, it } from 'vitest';
import {
  createLookupHistory,
  enterFreshLookupSlot,
  formatHistoryPreview,
  getLookupHistoryMeta,
  pushLookupHistory,
  restoreLookupHistory,
  stepLookupHistory,
  updateLookupHistorySnapshot,
} from '../src/shared/lookupHistory';

interface MockSnap {
  translatedText: string;
  provider: string;
  phonetic?: string;
}

describe('lookupHistory (browser-style back/forward stack)', () => {
  it('supports push, back, forward, and accurate metadata previews', () => {
    let state = createLookupHistory<MockSnap>(25);
    expect(getLookupHistoryMeta(state).canBack).toBe(false);
    expect(getLookupHistoryMeta(state).canForward).toBe(false);

    state = pushLookupHistory(state, 'resilient', { translatedText: '有韧性的', provider: 'deepseek' });
    state = pushLookupHistory(state, 'ephemeral', { translatedText: '短暂的', provider: 'deepseek' });
    state = pushLookupHistory(state, 'ubiquitous', { translatedText: '无处不在的', provider: 'bing' });

    let meta = getLookupHistoryMeta(state);
    expect(meta.size).toBe(3);
    expect(meta.index).toBe(2);
    expect(meta.canBack).toBe(true);
    expect(meta.canForward).toBe(false);
    expect(meta.backPreview).toBe('ephemeral');
    expect(meta.forwardPreview).toBe('');

    const back1 = stepLookupHistory(state, -1);
    expect(back1.entry?.sourceText).toBe('ephemeral');
    expect(back1.entry?.snapshot.translatedText).toBe('短暂的');
    state = back1.state;

    meta = getLookupHistoryMeta(state);
    expect(meta.canBack).toBe(true);
    expect(meta.canForward).toBe(true);
    expect(meta.backPreview).toBe('resilient');
    expect(meta.forwardPreview).toBe('ubiquitous');

    const back2 = stepLookupHistory(state, -1);
    expect(back2.entry?.sourceText).toBe('resilient');
    state = back2.state;
    expect(getLookupHistoryMeta(state).canBack).toBe(false);
    expect(getLookupHistoryMeta(state).canForward).toBe(true);

    const outOfBounds = stepLookupHistory(state, -1);
    expect(outOfBounds.entry).toBeNull();
    expect(outOfBounds.state.index).toBe(0);

    const fwd1 = stepLookupHistory(state, 1);
    expect(fwd1.entry?.sourceText).toBe('ephemeral');
    state = fwd1.state;
    expect(state.index).toBe(1);
  });

  it('deduplicates consecutive identical queries (case & whitespace insensitive) without losing forward branch', () => {
    let state = createLookupHistory<MockSnap>(25);
    state = pushLookupHistory(state, 'Resilient', { translatedText: '初版', provider: 'bing' });
    state = pushLookupHistory(state, 'ephemeral', { translatedText: '短暂的', provider: 'bing' });

    // Go back to Resilient and re-query with different provider/casing
    state = stepLookupHistory(state, -1).state;
    state = pushLookupHistory(state, '  resilient  ', { translatedText: '精译：有韧性的', provider: 'deepseek' });

    const meta = getLookupHistoryMeta(state);
    expect(meta.size).toBe(2);
    expect(meta.index).toBe(0);
    expect(meta.currentEntry?.snapshot.translatedText).toBe('精译：有韧性的');
    expect(meta.canForward).toBe(true);
    expect(meta.forwardPreview).toBe('ephemeral');
  });

  it('truncates forward branch when a new query is pushed from mid-history', () => {
    let state = createLookupHistory<MockSnap>(25);
    state = pushLookupHistory(state, 'alpha', { translatedText: '阿尔法', provider: 'bing' });
    state = pushLookupHistory(state, 'beta', { translatedText: '贝塔', provider: 'bing' });
    state = pushLookupHistory(state, 'gamma', { translatedText: '伽马', provider: 'bing' });

    // Back twice -> alpha
    state = stepLookupHistory(state, -1).state;
    state = stepLookupHistory(state, -1).state;
    expect(getLookupHistoryMeta(state).currentEntry?.sourceText).toBe('alpha');

    // Push delta -> beta & gamma are truncated
    state = pushLookupHistory(state, 'delta', { translatedText: '德尔塔', provider: 'deepseek' });
    const meta = getLookupHistoryMeta(state);
    expect(meta.size).toBe(2);
    expect(meta.index).toBe(1);
    expect(meta.canBack).toBe(true);
    expect(meta.canForward).toBe(false);
    expect(meta.backPreview).toBe('alpha');
    expect(meta.currentEntry?.sourceText).toBe('delta');
  });

  it('patches active entry snapshot asynchronously only when key matches', () => {
    let state = createLookupHistory<MockSnap>(25);
    state = pushLookupHistory(state, 'serendipity', { translatedText: '', provider: 'deepseek' });

    // Non-matching async completion is ignored
    state = updateLookupHistorySnapshot(state, 'other', (prev) => ({ ...prev, translatedText: 'wrong' }));
    expect(getLookupHistoryMeta(state).currentEntry?.snapshot.translatedText).toBe('');

    // Matching async completion updates snapshot
    state = updateLookupHistorySnapshot(state, 'Serendipity', (prev) => ({
      ...prev,
      translatedText: '意外发现珍奇事物的运气',
      phonetic: '/ˌserənˈdɪpəti/',
    }));
    expect(getLookupHistoryMeta(state).currentEntry?.snapshot.translatedText).toBe('意外发现珍奇事物的运气');
    expect(getLookupHistoryMeta(state).currentEntry?.snapshot.phonetic).toBe('/ˌserənˈdɪpəti/');
  });

  it('enforces max capacity and formats long sentence previews cleanly', () => {
    let state = createLookupHistory<MockSnap>(3);
    state = pushLookupHistory(state, 'w1', { translatedText: '1', provider: 'bing' });
    state = pushLookupHistory(state, 'w2', { translatedText: '2', provider: 'bing' });
    state = pushLookupHistory(state, 'w3', { translatedText: '3', provider: 'bing' });
    state = pushLookupHistory(state, 'w4', { translatedText: '4', provider: 'bing' });

    expect(state.entries.map((e) => e.sourceText)).toEqual(['w2', 'w3', 'w4']);
    expect(state.index).toBe(2);

    expect(formatHistoryPreview('  hello   world  ', 16)).toBe('hello world');
    expect(formatHistoryPreview('The rapid progress of artificial intelligence', 16)).toBe('The rapid progre…');
  });

  it('restores persisted history state safely and clamps invalid indices', () => {
    const restored = restoreLookupHistory<MockSnap>(
      {
        entries: [
          { key: 'a', sourceText: 'alpha', snapshot: { translatedText: 'A', provider: 'bing' }, updatedAt: 1 },
          { key: '', sourceText: '   ', snapshot: { translatedText: 'bad', provider: 'bing' }, updatedAt: 2 },
          { key: 'b', sourceText: 'beta', snapshot: { translatedText: 'B', provider: 'deepseek' }, updatedAt: 3 },
        ],
        index: 99,
      },
      25,
    );
    expect(restored.entries.map((e) => e.sourceText)).toEqual(['alpha', 'beta']);
    expect(restored.index).toBe(1);
  });

  it('supports fresh-slot recall on popup reopen without duplicating repeated query', () => {
    let state = createLookupHistory<MockSnap>(25);
    state = pushLookupHistory(state, 'alpha', { translatedText: 'A', provider: 'bing' });
    state = enterFreshLookupSlot(state);

    let meta = getLookupHistoryMeta(state);
    expect(meta.canBack).toBe(true);
    expect(meta.canForward).toBe(false);
    expect(meta.backPreview).toBe('alpha');

    // Back recalls the latest item immediately
    const recalled = stepLookupHistory(state, -1);
    expect(recalled.entry?.sourceText).toBe('alpha');
    expect(getLookupHistoryMeta(recalled.state).canBack).toBe(false);

    // Pushing same word from fresh slot deduplicates in place
    const pushedSame = pushLookupHistory(state, 'ALPHA', { translatedText: 'A2', provider: 'deepseek' });
    expect(pushedSame.entries.length).toBe(1);
    expect(pushedSame.entries[0].snapshot.translatedText).toBe('A2');
  });
});
