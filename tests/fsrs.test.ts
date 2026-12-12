import { describe, it, expect } from 'vitest';
import {
  DAY_MS,
  createInitialFsrsCard,
  previewFsrsSchedule,
  scheduleFsrsGrade,
  mergeMemorySnapshots,
  computeRetrievability,
} from '../src/shared/fsrs/index';

describe('FSRS v4.5/v5 Dynamic Spaced Repetition Engine', () => {
  it('guarantees strict monotonic intervals: Again < Hard < Good < Easy on new cards', () => {
    const now = Date.UTC(2026, 5, 1, 12, 0, 0);
    const card = createInitialFsrsCard(now);
    const preview = previewFsrsSchedule(card, now);

    expect(preview.again.intervalMs).toBeLessThan(preview.hard.intervalMs);
    expect(preview.hard.intervalMs).toBeLessThan(preview.good.intervalMs);
    expect(preview.good.intervalMs).toBeLessThan(preview.easy.intervalMs);
    expect(preview.again.status).toBe('learning');
    expect(preview.easy.status).toBe('mastered');
  });

  it('never regresses a mature 30-day card to 15 days when rated Easy', () => {
    const t0 = Date.UTC(2026, 4, 1, 12, 0, 0);
    const now = t0 + 30 * DAY_MS;
    const matureCard = {
      stability: 30,
      difficulty: 4.1,
      reps: 5,
      lapses: 0,
      state: 'review' as const,
      lastReviewAt: t0,
      nextReviewAt: now,
    };

    const preview = previewFsrsSchedule(matureCard, now);
    expect(preview.easy.intervalDays).toBeGreaterThan(30);
    expect(preview.good.intervalDays).toBeGreaterThan(30);
    expect(preview.easy.intervalDays).toBeGreaterThan(preview.good.intervalDays);
    expect(preview.hard.intervalMs).toBeLessThan(preview.good.intervalMs);
    expect(preview.again.intervalMs).toBeLessThan(preview.hard.intervalMs);
  });

  it('increases stability across consecutive Good reviews and tracks lapses on Again', () => {
    let now = Date.UTC(2026, 5, 1, 8, 0, 0);
    let card = createInitialFsrsCard(now);

    const r1 = scheduleFsrsGrade(card, 'good', now);
    card = r1.card;
    now = card.nextReviewAt;
    const r2 = scheduleFsrsGrade(card, 'good', now);
    card = r2.card;
    now = card.nextReviewAt;
    const r3 = scheduleFsrsGrade(card, 'good', now);

    expect(r2.intervalDays).toBeGreaterThan(r1.intervalDays);
    expect(r3.intervalDays).toBeGreaterThan(r2.intervalDays);
    expect(r3.card.reps).toBe(3);

    const lapsed = scheduleFsrsGrade(r3.card, 'again', r3.card.nextReviewAt);
    expect(lapsed.card.lapses).toBe(1);
    expect(lapsed.status).toBe('learning');
    expect(lapsed.intervalMs).toBeLessThan(DAY_MS);
  });

  it('computes monotonically decreasing retrievability over elapsed time', () => {
    const r0 = computeRetrievability(0, 10);
    const r5 = computeRetrievability(5, 10);
    const r10 = computeRetrievability(10, 10);
    expect(r0).toBe(1);
    expect(r5).toBeLessThan(r0);
    expect(r10).toBeCloseTo(0.9, 2);
  });

  it('unifies cross-wordbook snapshots by keeping highest mastery, strongest stability, and favorited status', () => {
    const now = Date.now();
    const merged = mergeMemorySnapshots(
      {
        status: 'learning' as const,
        stability: 4,
        difficulty: 5.5,
        reps: 2,
        lapses: 1,
        nextReviewAt: now + 2 * DAY_MS,
        lookupCount: 3,
        isFavorited: 1 as const,
        updatedAt: now - 1000,
      },
      {
        status: 'mastered' as const,
        stability: 28,
        difficulty: 3.8,
        reps: 6,
        lapses: 0,
        nextReviewAt: now + 28 * DAY_MS,
        lookupCount: 1,
        isFavorited: 0 as const,
        updatedAt: now,
      },
    );

    expect(merged.status).toBe('mastered');
    expect(merged.stability).toBe(28);
    expect(merged.reps).toBe(6);
    expect(merged.lookupCount).toBe(3);
    expect(merged.isFavorited).toBe(1);
  });
});
