/**
 * Lumina Translate v2.1 — Standard FSRS (v4.5 / v5) Dynamic Spaced Repetition Engine
 * Zero DOM dependencies; shared across Web Studio, Background SW, and Extension Vocab Workbench.
 */

export type FsrsGrade = 'again' | 'hard' | 'good' | 'easy';
export type FsrsState = 'new' | 'learning' | 'review' | 'relearning';
export type MemoryStatus = 'new' | 'learning' | 'mastered';

export interface FsrsCard {
  stability: number;      // S: memory stability in days (time for R to drop from 100% to 90%)
  difficulty: number;     // D: item difficulty in [1, 10]
  reps: number;           // total review repetitions
  lapses: number;         // number of times rated "again" after being learned
  state: FsrsState;
  lastReviewAt: number;   // epoch ms
  nextReviewAt: number;   // epoch ms
}

export interface FsrsScheduleOption {
  grade: FsrsGrade;
  intervalMs: number;
  intervalDays: number;
  label: string;
  status: MemoryStatus;
  card: FsrsCard;
}

export interface FsrsSchedulePreview {
  again: FsrsScheduleOption;
  hard: FsrsScheduleOption;
  good: FsrsScheduleOption;
  easy: FsrsScheduleOption;
}

export const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

// FSRS-4.5 / v5 default pretrained weights (w0..w18)
const W = [
  0.40255, 1.18385, 3.173, 15.69105, // w0..w3: initial stability for Again, Hard, Good, Easy
  7.1949, 0.5345, 1.4604, 0.0046,    // w4..w7: difficulty params
  1.54575, 0.1192, 1.01925,          // w8..w10: stability recall growth
  1.9395, 0.11, 0.29605, 2.2698,     // w11..w14: post-lapse stability
  0.2315, 2.9898,                    // w15 (hard penalty), w16 (easy bonus)
  0.51655, 0.6621,                   // w17..w18: same-day review stability
] as const;

const REQUEST_RETENTION = 0.9;
const FACTOR = 19 / 81; // FSRS-4.5 power-law forgetting curve factor
const DECAY = -0.5;
const MAX_INTERVAL_DAYS = 3650; // 10 years cap

const GRADE_NUM: Record<FsrsGrade, 1 | 2 | 3 | 4> = {
  again: 1,
  hard: 2,
  good: 3,
  easy: 4,
};

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function createInitialFsrsCard(now = Date.now()): FsrsCard {
  return {
    stability: 0,
    difficulty: 5,
    reps: 0,
    lapses: 0,
    state: 'new',
    lastReviewAt: 0,
    nextReviewAt: now,
  };
}

export type FsrsCardInput = Partial<FsrsCard> & {
  status?: MemoryStatus;
  reviewCount?: number;
  nextReviewAt?: number;
  updatedAt?: number;
};

/**
 * Hydrate an FSRS card from legacy v1.7.x vocab/book progress records that lack FSRS fields.
 */
export function normalizeFsrsCard(
  raw?: FsrsCardInput,
  now = Date.now(),
): FsrsCard {
  if (
    raw &&
    typeof raw.stability === 'number' &&
    raw.stability > 0 &&
    typeof raw.difficulty === 'number' &&
    raw.difficulty >= 1
  ) {
    return {
      stability: clamp(raw.stability, 0.1, MAX_INTERVAL_DAYS),
      difficulty: clamp(raw.difficulty, 1, 10),
      reps: Math.max(0, Math.floor(Number(raw.reps ?? raw.reviewCount ?? 0))),
      lapses: Math.max(0, Math.floor(Number(raw.lapses ?? 0))),
      state:
        raw.state === 'new' || raw.state === 'learning' || raw.state === 'review' || raw.state === 'relearning'
          ? raw.state
          : raw.status === 'mastered'
            ? 'review'
            : raw.status === 'learning'
              ? 'learning'
              : 'new',
      lastReviewAt: Number(raw.lastReviewAt || raw.updatedAt || 0),
      nextReviewAt: Number(raw.nextReviewAt || now),
    };
  }

  const reps = Math.max(0, Math.floor(Number(raw?.reps ?? raw?.reviewCount ?? 0)));
  const status = raw?.status || 'new';
  const lastReviewAt = Number(raw?.lastReviewAt || raw?.updatedAt || 0);
  const nextReviewAt = Number(raw?.nextReviewAt || now);

  if (status === 'new' && reps === 0) {
    return createInitialFsrsCard(now);
  }

  // Infer realistic stability from existing interval when migrating legacy records
  const inferredDays =
    lastReviewAt > 0 && nextReviewAt > lastReviewAt
      ? clamp((nextReviewAt - lastReviewAt) / DAY_MS, 0.5, MAX_INTERVAL_DAYS)
      : status === 'mastered'
        ? Math.max(15, reps * 7)
        : Math.max(1, reps * 2);

  return {
    stability: round2(inferredDays),
    difficulty: status === 'mastered' ? 4.2 : 5.4,
    reps: Math.max(1, reps),
    lapses: Math.max(0, Math.floor(Number(raw?.lapses ?? 0))),
    state: status === 'mastered' ? 'review' : 'learning',
    lastReviewAt: lastReviewAt || Math.max(0, now - DAY_MS),
    nextReviewAt,
  };
}

/**
 * Power-law forgetting curve: Retrievability R(t, S) in [0, 1].
 */
export function computeRetrievability(elapsedDays: number, stability: number): number {
  if (stability <= 0) return 0;
  if (elapsedDays <= 0) return 1;
  return Math.pow(1 + (FACTOR * elapsedDays) / stability, DECAY);
}

/**
 * Next review interval in days for target retention (0.9 => I == S).
 */
export function stabilityToIntervalDays(stability: number, targetRetention = REQUEST_RETENTION): number {
  const raw = (stability / FACTOR) * (Math.pow(targetRetention, 1 / DECAY) - 1);
  return clamp(Math.round(raw), 1, MAX_INTERVAL_DAYS);
}

function initDifficulty(g: 1 | 2 | 3 | 4): number {
  return clamp(W[4] - Math.exp(W[5] * (g - 1)) + 1, 1, 10);
}

function nextDifficulty(d: number, g: 1 | 2 | 3 | 4): number {
  const d0Easy = initDifficulty(4);
  const delta = -W[6] * (g - 3);
  const linear = d + (delta * (10 - d)) / 9;
  // Mean reversion toward D0(4)
  return clamp(W[7] * d0Easy + (1 - W[7]) * linear, 1, 10);
}

function nextRecallStability(d: number, s: number, r: number, g: 2 | 3 | 4): number {
  const hardPenalty = g === 2 ? W[15] : 1;
  const easyBonus = g === 4 ? W[16] : 1;
  const growth =
    Math.exp(W[8]) *
    (11 - d) *
    Math.pow(s, -W[9]) *
    (Math.exp((1 - r) * W[10]) - 1) *
    hardPenalty *
    easyBonus;
  return clamp(s * (1 + growth), 0.1, MAX_INTERVAL_DAYS);
}

function nextForgetStability(d: number, s: number, r: number): number {
  const sNew =
    W[11] *
    Math.pow(d, -W[12]) *
    (Math.pow(s + 1, W[13]) - 1) *
    Math.exp((1 - r) * W[14]);
  return clamp(Math.min(sNew, s), 0.1, MAX_INTERVAL_DAYS);
}

function sameDayStability(s: number, g: 1 | 2 | 3 | 4): number {
  return clamp(s * Math.exp(W[17] * (g - 3 + W[18])), 0.1, MAX_INTERVAL_DAYS);
}

export function formatFsrsInterval(intervalMs: number): string {
  const mins = Math.max(1, Math.round(intervalMs / MINUTE_MS));
  if (mins < 60) return `${mins}分钟`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}小时`;
  const days = Math.round(intervalMs / DAY_MS);
  if (days < 30) return `${days}天`;
  if (days < 365) {
    const months = Math.round((days / 30) * 10) / 10;
    return `${months % 1 === 0 ? months.toFixed(0) : months.toFixed(1)}个月`;
  }
  const years = Math.round((days / 365) * 10) / 10;
  return `${years % 1 === 0 ? years.toFixed(0) : years.toFixed(1)}年`;
}

function deriveStatus(grade: FsrsGrade, nextStabilityDays: number, nextIntervalDays: number, reps: number): MemoryStatus {
  if (grade === 'again') return 'learning';
  if (grade === 'easy' && (nextIntervalDays >= 14 || reps >= 2)) return 'mastered';
  if (nextStabilityDays >= 21 || nextIntervalDays >= 21) return 'mastered';
  return 'learning';
}

/**
 * Preview all 4 FSRS scheduling outcomes for the given card at timestamp `now`.
 * Strictly enforces monotonic intervals: Again < Hard < Good < Easy, and prevents
 * long-maturity cards from ever regressing when rated Good or Easy.
 */
export function previewFsrsSchedule(
  inputCard: FsrsCardInput,
  now = Date.now(),
): FsrsSchedulePreview {
  const card = normalizeFsrsCard(inputCard, now);
  const isFirstReview = card.state === 'new' || card.stability <= 0 || card.reps === 0;
  const elapsedDays =
    card.lastReviewAt > 0 ? Math.max(0, (now - card.lastReviewAt) / DAY_MS) : 0;
  const prevIntervalDays =
    card.lastReviewAt > 0 && card.nextReviewAt > card.lastReviewAt
      ? (card.nextReviewAt - card.lastReviewAt) / DAY_MS
      : card.stability;

  const computeRaw = (grade: FsrsGrade): { s: number; d: number; intervalMs: number; state: FsrsState; lapses: number } => {
    const g = GRADE_NUM[grade];
    if (isFirstReview) {
      const s = W[g - 1];
      const d = initDifficulty(g);
      if (grade === 'again') {
        return { s, d, intervalMs: 10 * MINUTE_MS, state: 'learning', lapses: card.lapses };
      }
      if (grade === 'hard') {
        return { s, d, intervalMs: Math.max(12 * 60 * MINUTE_MS, Math.round(s * DAY_MS)), state: 'learning', lapses: card.lapses };
      }
      if (grade === 'good') {
        const days = Math.max(1, stabilityToIntervalDays(s));
        return { s, d, intervalMs: days * DAY_MS, state: 'review', lapses: card.lapses };
      }
      const days = Math.max(4, stabilityToIntervalDays(s));
      return { s, d, intervalMs: days * DAY_MS, state: 'review', lapses: card.lapses };
    }

    const r = computeRetrievability(elapsedDays, card.stability);
    const d = nextDifficulty(card.difficulty, g);

    if (grade === 'again') {
      const s = elapsedDays < 1 ? sameDayStability(card.stability, 1) : nextForgetStability(card.difficulty, card.stability, r);
      return {
        s: Math.min(s, Math.max(0.4, card.stability * 0.5)),
        d,
        intervalMs: 10 * MINUTE_MS,
        state: 'relearning',
        lapses: card.lapses + 1,
      };
    }

    let s: number;
    if (elapsedDays < 1) {
      // Same-day review: smooth FSRS short-term update, never collapsing established stability
      const shortS = sameDayStability(card.stability, g);
      const recallFloor =
        grade === 'hard'
          ? Math.max(1, card.stability * 1.05)
          : grade === 'good'
            ? Math.max(card.stability * 1.25, card.stability + 1)
            : Math.max(card.stability * 1.6, card.stability + 3);
      s = clamp(Math.max(shortS, recallFloor), 0.2, MAX_INTERVAL_DAYS);
    } else {
      s = nextRecallStability(card.difficulty, card.stability, r, g as 2 | 3 | 4);
    }

    // Never allow Good/Easy to regress below current maturity!
    if (grade === 'good') {
      s = Math.max(s, prevIntervalDays * 1.15, card.stability * 1.15);
    } else if (grade === 'easy') {
      s = Math.max(s, prevIntervalDays * 1.5, card.stability * 1.5, 4);
    }

    const days = stabilityToIntervalDays(s);
    return {
      s: clamp(s, 0.1, MAX_INTERVAL_DAYS),
      d,
      intervalMs: days * DAY_MS,
      state: 'review',
      lapses: card.lapses,
    };
  };

  const rAgain = computeRaw('again');
  const rHard = computeRaw('hard');
  const rGood = computeRaw('good');
  const rEasy = computeRaw('easy');

  // Guarantee strict monotonic ordering: Again < Hard < Good < Easy
  let hardMs = Math.max(rHard.intervalMs, rAgain.intervalMs + 5 * MINUTE_MS);
  let goodMs = Math.max(rGood.intervalMs, Math.max(DAY_MS, Math.ceil(hardMs / DAY_MS) * DAY_MS + DAY_MS));
  if (hardMs >= goodMs) {
    goodMs = Math.ceil(hardMs / DAY_MS + 1) * DAY_MS;
  }
  let easyMs = Math.max(rEasy.intervalMs, Math.ceil(goodMs / DAY_MS + 1) * DAY_MS);

  // Also ensure Easy on mature cards (>15 days) strictly increases interval beyond current stability
  if (!isFirstReview && prevIntervalDays >= 15) {
    const minMatureEasyMs = Math.ceil(Math.max(prevIntervalDays * 1.35, prevIntervalDays + 5)) * DAY_MS;
    if (easyMs < minMatureEasyMs) {
      easyMs = minMatureEasyMs;
    }
  }

  const buildOption = (
    grade: FsrsGrade,
    raw: { s: number; d: number; state: FsrsState; lapses: number },
    intervalMs: number,
  ): FsrsScheduleOption => {
    const clampedMs = Math.min(intervalMs, MAX_INTERVAL_DAYS * DAY_MS);
    const intervalDays = round2(clampedMs / DAY_MS);
    const effectiveStability = grade === 'again' ? round2(raw.s) : round2(Math.max(raw.s, intervalDays));
    const nextReps = card.reps + 1;
    const status = deriveStatus(grade, effectiveStability, intervalDays, nextReps);
    return {
      grade,
      intervalMs: clampedMs,
      intervalDays,
      label: formatFsrsInterval(clampedMs),
      status,
      card: {
        stability: effectiveStability,
        difficulty: round2(raw.d),
        reps: nextReps,
        lapses: raw.lapses,
        state: raw.state,
        lastReviewAt: now,
        nextReviewAt: now + clampedMs,
      },
    };
  };

  return {
    again: buildOption('again', rAgain, rAgain.intervalMs),
    hard: buildOption('hard', rHard, hardMs),
    good: buildOption('good', rGood, goodMs),
    easy: buildOption('easy', rEasy, easyMs),
  };
}

export function scheduleFsrsGrade(
  inputCard: FsrsCardInput,
  grade: FsrsGrade,
  now = Date.now(),
): FsrsScheduleOption {
  const preview = previewFsrsSchedule(inputCard, now);
  return preview[grade] || preview.good;
}

const STATUS_RANK: Record<MemoryStatus, number> = {
  new: 0,
  learning: 1,
  mastered: 2,
};

/**
 * Merge two memory records for the same canonical English word (used for cross-wordbook
 * unification and v1.7.x migration: highest mastery & strongest stability win).
 */
export function mergeMemorySnapshots<
  T extends {
    status: MemoryStatus;
    stability?: number;
    difficulty?: number;
    reps?: number;
    lapses?: number;
    state?: FsrsState;
    lastReviewAt?: number;
    nextReviewAt?: number;
    lookupCount?: number;
    reviewCount?: number;
    isFavorited?: boolean | 0 | 1;
    updatedAt?: number;
  },
>(a: T, b: T): T {
  const rankA = STATUS_RANK[a.status || 'new'] ?? 0;
  const rankB = STATUS_RANK[b.status || 'new'] ?? 0;
  const primary =
    rankB > rankA || (rankB === rankA && Number(b.stability || 0) > Number(a.stability || 0))
      ? b
      : a;
  const secondary = primary === a ? b : a;

  const validNextA = Number(a.nextReviewAt || 0);
  const validNextB = Number(b.nextReviewAt || 0);
  let mergedNextReviewAt = Number(primary.nextReviewAt || 0);
  if (primary.status === 'learning' && validNextA > 0 && validNextB > 0) {
    // Keep earliest valid due review so active reviews are not accidentally skipped
    mergedNextReviewAt = Math.min(validNextA, validNextB);
  } else if (!mergedNextReviewAt) {
    mergedNextReviewAt = Math.max(validNextA, validNextB);
  }

  const favBool = Boolean(a.isFavorited || b.isFavorited);
  const usesNumericFav = typeof a.isFavorited === 'number' || typeof b.isFavorited === 'number';

  return {
    ...secondary,
    ...primary,
    status: primary.status,
    stability: Math.max(Number(a.stability || 0), Number(b.stability || 0)),
    difficulty: primary.difficulty ?? secondary.difficulty ?? 5,
    reps: Math.max(Number(a.reps ?? a.reviewCount ?? 0), Number(b.reps ?? b.reviewCount ?? 0)),
    reviewCount: Math.max(Number(a.reviewCount ?? a.reps ?? 0), Number(b.reviewCount ?? b.reps ?? 0)),
    lapses: Math.max(Number(a.lapses || 0), Number(b.lapses || 0)),
    lookupCount: Math.max(Number(a.lookupCount || 0), Number(b.lookupCount || 0)),
    isFavorited: usesNumericFav ? (favBool ? 1 : 0) : favBool,
    lastReviewAt: Math.max(Number(a.lastReviewAt || 0), Number(b.lastReviewAt || 0)),
    nextReviewAt: mergedNextReviewAt,
    updatedAt: Math.max(Number(a.updatedAt || 0), Number(b.updatedAt || 0)),
  };
}
