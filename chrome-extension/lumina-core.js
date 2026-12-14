// Lumina Translate v2.1.19 — Compiled Shared Core (FSRS, Lemma, 2-Column PDF, SSE, IndexedDB v2, Markdown/LaTeX, Offline Export, Ear-Training)
// Auto-generated from src/shared/* via `npm run build:core`
(() => {
  var __defProp = Object.defineProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };

  // src/shared/fsrs/index.ts
  var fsrs_exports = {};
  __export(fsrs_exports, {
    DAY_MS: () => DAY_MS,
    computeRetrievability: () => computeRetrievability,
    createInitialFsrsCard: () => createInitialFsrsCard,
    formatFsrsInterval: () => formatFsrsInterval,
    mergeMemorySnapshots: () => mergeMemorySnapshots,
    normalizeFsrsCard: () => normalizeFsrsCard,
    previewFsrsSchedule: () => previewFsrsSchedule,
    scheduleFsrsGrade: () => scheduleFsrsGrade,
    stabilityToIntervalDays: () => stabilityToIntervalDays
  });
  var DAY_MS = 24 * 60 * 60 * 1e3;
  var MINUTE_MS = 60 * 1e3;
  var W = [
    0.40255,
    1.18385,
    3.173,
    15.69105,
    // w0..w3: initial stability for Again, Hard, Good, Easy
    7.1949,
    0.5345,
    1.4604,
    46e-4,
    // w4..w7: difficulty params
    1.54575,
    0.1192,
    1.01925,
    // w8..w10: stability recall growth
    1.9395,
    0.11,
    0.29605,
    2.2698,
    // w11..w14: post-lapse stability
    0.2315,
    2.9898,
    // w15 (hard penalty), w16 (easy bonus)
    0.51655,
    0.6621
    // w17..w18: same-day review stability
  ];
  var REQUEST_RETENTION = 0.9;
  var FACTOR = 19 / 81;
  var DECAY = -0.5;
  var MAX_INTERVAL_DAYS = 3650;
  var GRADE_NUM = {
    again: 1,
    hard: 2,
    good: 3,
    easy: 4
  };
  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }
  function round2(v) {
    return Math.round(v * 100) / 100;
  }
  function createInitialFsrsCard(now = Date.now()) {
    return {
      stability: 0,
      difficulty: 5,
      reps: 0,
      lapses: 0,
      state: "new",
      lastReviewAt: 0,
      nextReviewAt: now
    };
  }
  function normalizeFsrsCard(raw, now = Date.now()) {
    if (raw && typeof raw.stability === "number" && raw.stability > 0 && typeof raw.difficulty === "number" && raw.difficulty >= 1) {
      return {
        stability: clamp(raw.stability, 0.1, MAX_INTERVAL_DAYS),
        difficulty: clamp(raw.difficulty, 1, 10),
        reps: Math.max(0, Math.floor(Number(raw.reps ?? raw.reviewCount ?? 0))),
        lapses: Math.max(0, Math.floor(Number(raw.lapses ?? 0))),
        state: raw.state === "new" || raw.state === "learning" || raw.state === "review" || raw.state === "relearning" ? raw.state : raw.status === "mastered" ? "review" : raw.status === "learning" ? "learning" : "new",
        lastReviewAt: Number(raw.lastReviewAt || raw.updatedAt || 0),
        nextReviewAt: Number(raw.nextReviewAt || now)
      };
    }
    const reps = Math.max(0, Math.floor(Number(raw?.reps ?? raw?.reviewCount ?? 0)));
    const status = raw?.status || "new";
    const lastReviewAt = Number(raw?.lastReviewAt || raw?.updatedAt || 0);
    const nextReviewAt = Number(raw?.nextReviewAt || now);
    if (status === "new" && reps === 0) {
      return createInitialFsrsCard(now);
    }
    const inferredDays = lastReviewAt > 0 && nextReviewAt > lastReviewAt ? clamp((nextReviewAt - lastReviewAt) / DAY_MS, 0.5, MAX_INTERVAL_DAYS) : status === "mastered" ? Math.max(15, reps * 7) : Math.max(1, reps * 2);
    return {
      stability: round2(inferredDays),
      difficulty: status === "mastered" ? 4.2 : 5.4,
      reps: Math.max(1, reps),
      lapses: Math.max(0, Math.floor(Number(raw?.lapses ?? 0))),
      state: status === "mastered" ? "review" : "learning",
      lastReviewAt: lastReviewAt || Math.max(0, now - DAY_MS),
      nextReviewAt
    };
  }
  function computeRetrievability(elapsedDays, stability) {
    if (stability <= 0) return 0;
    if (elapsedDays <= 0) return 1;
    return Math.pow(1 + FACTOR * elapsedDays / stability, DECAY);
  }
  function stabilityToIntervalDays(stability, targetRetention = REQUEST_RETENTION) {
    const raw = stability / FACTOR * (Math.pow(targetRetention, 1 / DECAY) - 1);
    return clamp(Math.round(raw), 1, MAX_INTERVAL_DAYS);
  }
  function initDifficulty(g) {
    return clamp(W[4] - Math.exp(W[5] * (g - 1)) + 1, 1, 10);
  }
  function nextDifficulty(d, g) {
    const d0Easy = initDifficulty(4);
    const delta = -W[6] * (g - 3);
    const linear = d + delta * (10 - d) / 9;
    return clamp(W[7] * d0Easy + (1 - W[7]) * linear, 1, 10);
  }
  function nextRecallStability(d, s, r, g) {
    const hardPenalty = g === 2 ? W[15] : 1;
    const easyBonus = g === 4 ? W[16] : 1;
    const growth = Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp((1 - r) * W[10]) - 1) * hardPenalty * easyBonus;
    return clamp(s * (1 + growth), 0.1, MAX_INTERVAL_DAYS);
  }
  function nextForgetStability(d, s, r) {
    const sNew = W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp((1 - r) * W[14]);
    return clamp(Math.min(sNew, s), 0.1, MAX_INTERVAL_DAYS);
  }
  function sameDayStability(s, g) {
    return clamp(s * Math.exp(W[17] * (g - 3 + W[18])), 0.1, MAX_INTERVAL_DAYS);
  }
  function formatFsrsInterval(intervalMs) {
    const mins = Math.max(1, Math.round(intervalMs / MINUTE_MS));
    if (mins < 60) return `${mins}分钟`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return `${hours}小时`;
    const days = Math.round(intervalMs / DAY_MS);
    if (days < 30) return `${days}天`;
    if (days < 365) {
      const months = Math.round(days / 30 * 10) / 10;
      return `${months % 1 === 0 ? months.toFixed(0) : months.toFixed(1)}个月`;
    }
    const years = Math.round(days / 365 * 10) / 10;
    return `${years % 1 === 0 ? years.toFixed(0) : years.toFixed(1)}年`;
  }
  function deriveStatus(grade, nextStabilityDays, nextIntervalDays, reps) {
    if (grade === "again") return "learning";
    if (grade === "easy" && (nextIntervalDays >= 14 || reps >= 2)) return "mastered";
    if (nextStabilityDays >= 21 || nextIntervalDays >= 21) return "mastered";
    return "learning";
  }
  function previewFsrsSchedule(inputCard, now = Date.now()) {
    const card = normalizeFsrsCard(inputCard, now);
    const isFirstReview = card.state === "new" || card.stability <= 0 || card.reps === 0;
    const elapsedDays = card.lastReviewAt > 0 ? Math.max(0, (now - card.lastReviewAt) / DAY_MS) : 0;
    const prevIntervalDays = card.lastReviewAt > 0 && card.nextReviewAt > card.lastReviewAt ? (card.nextReviewAt - card.lastReviewAt) / DAY_MS : card.stability;
    const computeRaw = (grade) => {
      const g = GRADE_NUM[grade];
      if (isFirstReview) {
        const s2 = W[g - 1];
        const d2 = initDifficulty(g);
        if (grade === "again") {
          return { s: s2, d: d2, intervalMs: 10 * MINUTE_MS, state: "learning", lapses: card.lapses };
        }
        if (grade === "hard") {
          return { s: s2, d: d2, intervalMs: Math.max(12 * 60 * MINUTE_MS, Math.round(s2 * DAY_MS)), state: "learning", lapses: card.lapses };
        }
        if (grade === "good") {
          const days3 = Math.max(1, stabilityToIntervalDays(s2));
          return { s: s2, d: d2, intervalMs: days3 * DAY_MS, state: "review", lapses: card.lapses };
        }
        const days2 = Math.max(4, stabilityToIntervalDays(s2));
        return { s: s2, d: d2, intervalMs: days2 * DAY_MS, state: "review", lapses: card.lapses };
      }
      const r = computeRetrievability(elapsedDays, card.stability);
      const d = nextDifficulty(card.difficulty, g);
      if (grade === "again") {
        const s2 = elapsedDays < 1 ? sameDayStability(card.stability, 1) : nextForgetStability(card.difficulty, card.stability, r);
        return {
          s: Math.min(s2, Math.max(0.4, card.stability * 0.5)),
          d,
          intervalMs: 10 * MINUTE_MS,
          state: "relearning",
          lapses: card.lapses + 1
        };
      }
      let s;
      if (elapsedDays < 1) {
        const shortS = sameDayStability(card.stability, g);
        const recallFloor = grade === "hard" ? Math.max(1, card.stability * 1.05) : grade === "good" ? Math.max(card.stability * 1.25, card.stability + 1) : Math.max(card.stability * 1.6, card.stability + 3);
        s = clamp(Math.max(shortS, recallFloor), 0.2, MAX_INTERVAL_DAYS);
      } else {
        s = nextRecallStability(card.difficulty, card.stability, r, g);
      }
      if (grade === "good") {
        s = Math.max(s, prevIntervalDays * 1.15, card.stability * 1.15);
      } else if (grade === "easy") {
        s = Math.max(s, prevIntervalDays * 1.5, card.stability * 1.5, 4);
      }
      const days = stabilityToIntervalDays(s);
      return {
        s: clamp(s, 0.1, MAX_INTERVAL_DAYS),
        d,
        intervalMs: days * DAY_MS,
        state: "review",
        lapses: card.lapses
      };
    };
    const rAgain = computeRaw("again");
    const rHard = computeRaw("hard");
    const rGood = computeRaw("good");
    const rEasy = computeRaw("easy");
    let hardMs = Math.max(rHard.intervalMs, rAgain.intervalMs + 5 * MINUTE_MS);
    let goodMs = Math.max(rGood.intervalMs, Math.max(DAY_MS, Math.ceil(hardMs / DAY_MS) * DAY_MS + DAY_MS));
    if (hardMs >= goodMs) {
      goodMs = Math.ceil(hardMs / DAY_MS + 1) * DAY_MS;
    }
    let easyMs = Math.max(rEasy.intervalMs, Math.ceil(goodMs / DAY_MS + 1) * DAY_MS);
    if (!isFirstReview && prevIntervalDays >= 15) {
      const minMatureEasyMs = Math.ceil(Math.max(prevIntervalDays * 1.35, prevIntervalDays + 5)) * DAY_MS;
      if (easyMs < minMatureEasyMs) {
        easyMs = minMatureEasyMs;
      }
    }
    const buildOption = (grade, raw, intervalMs) => {
      const clampedMs = Math.min(intervalMs, MAX_INTERVAL_DAYS * DAY_MS);
      const intervalDays = round2(clampedMs / DAY_MS);
      const effectiveStability = grade === "again" ? round2(raw.s) : round2(Math.max(raw.s, intervalDays));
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
          nextReviewAt: now + clampedMs
        }
      };
    };
    return {
      again: buildOption("again", rAgain, rAgain.intervalMs),
      hard: buildOption("hard", rHard, hardMs),
      good: buildOption("good", rGood, goodMs),
      easy: buildOption("easy", rEasy, easyMs)
    };
  }
  function scheduleFsrsGrade(inputCard, grade, now = Date.now()) {
    const preview = previewFsrsSchedule(inputCard, now);
    return preview[grade] || preview.good;
  }
  var STATUS_RANK = {
    new: 0,
    learning: 1,
    mastered: 2
  };
  function mergeMemorySnapshots(a, b) {
    const rankA = STATUS_RANK[a.status || "new"] ?? 0;
    const rankB = STATUS_RANK[b.status || "new"] ?? 0;
    const primary = rankB > rankA || rankB === rankA && Number(b.stability || 0) > Number(a.stability || 0) ? b : a;
    const secondary = primary === a ? b : a;
    const validNextA = Number(a.nextReviewAt || 0);
    const validNextB = Number(b.nextReviewAt || 0);
    let mergedNextReviewAt = Number(primary.nextReviewAt || 0);
    if (primary.status === "learning" && validNextA > 0 && validNextB > 0) {
      mergedNextReviewAt = Math.min(validNextA, validNextB);
    } else if (!mergedNextReviewAt) {
      mergedNextReviewAt = Math.max(validNextA, validNextB);
    }
    const favBool = Boolean(a.isFavorited || b.isFavorited);
    const usesNumericFav = typeof a.isFavorited === "number" || typeof b.isFavorited === "number";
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
      isFavorited: usesNumericFav ? favBool ? 1 : 0 : favBool,
      lastReviewAt: Math.max(Number(a.lastReviewAt || 0), Number(b.lastReviewAt || 0)),
      nextReviewAt: mergedNextReviewAt,
      updatedAt: Math.max(Number(a.updatedAt || 0), Number(b.updatedAt || 0))
    };
  }

  // src/shared/lemma/index.ts
  var lemma_exports = {};
  __export(lemma_exports, {
    IRREGULAR_LEMMAS: () => IRREGULAR_LEMMAS,
    generateLemmaCandidates: () => generateLemmaCandidates,
    resolveCanonicalMatch: () => resolveCanonicalMatch,
    scanTextForVocabMatches: () => scanTextForVocabMatches
  });
  var IRREGULAR_LEMMAS = {
    // Common irregular verbs
    am: "be",
    is: "be",
    are: "be",
    was: "be",
    were: "be",
    been: "be",
    being: "be",
    arose: "arise",
    arisen: "arise",
    awoke: "awake",
    awoken: "awake",
    bore: "bear",
    borne: "bear",
    born: "bear",
    beat: "beat",
    beaten: "beat",
    became: "become",
    began: "begin",
    begun: "begin",
    bent: "bend",
    bet: "bet",
    bound: "bind",
    bit: "bite",
    bitten: "bite",
    bled: "bleed",
    blew: "blow",
    blown: "blow",
    broke: "break",
    broken: "break",
    bred: "breed",
    brought: "bring",
    built: "build",
    burnt: "burn",
    bought: "buy",
    caught: "catch",
    chose: "choose",
    chosen: "choose",
    clung: "cling",
    came: "come",
    crept: "creep",
    dealt: "deal",
    dug: "dig",
    did: "do",
    done: "do",
    does: "do",
    drew: "draw",
    drawn: "draw",
    dreamt: "dream",
    drank: "drink",
    drunk: "drink",
    drove: "drive",
    driven: "drive",
    ate: "eat",
    eaten: "eat",
    fell: "fall",
    fallen: "fall",
    fed: "feed",
    felt: "feel",
    fought: "fight",
    found: "find",
    fled: "flee",
    flung: "fling",
    flew: "fly",
    flown: "fly",
    forbade: "forbid",
    forbidden: "forbid",
    forgot: "forget",
    forgotten: "forget",
    forgave: "forgive",
    forgiven: "forgive",
    froze: "freeze",
    frozen: "freeze",
    got: "get",
    gotten: "get",
    gave: "give",
    given: "give",
    went: "go",
    gone: "go",
    goes: "go",
    ground: "grind",
    grew: "grow",
    grown: "grow",
    hung: "hang",
    had: "have",
    has: "have",
    heard: "hear",
    hid: "hide",
    hidden: "hide",
    held: "hold",
    kept: "keep",
    knelt: "kneel",
    knew: "know",
    known: "know",
    laid: "lay",
    led: "lead",
    leant: "lean",
    leapt: "leap",
    learnt: "learn",
    left: "leave",
    lent: "lend",
    lay: "lie",
    lain: "lie",
    lit: "light",
    lost: "lose",
    made: "make",
    meant: "mean",
    met: "meet",
    overcame: "overcome",
    oversaw: "oversee",
    overseen: "oversee",
    overtook: "overtake",
    overtaken: "overtake",
    paid: "pay",
    proven: "prove",
    ran: "run",
    said: "say",
    saw: "see",
    seen: "see",
    sought: "seek",
    sold: "sell",
    sent: "send",
    shook: "shake",
    shaken: "shake",
    shone: "shine",
    shot: "shoot",
    shown: "show",
    shrank: "shrink",
    shrunk: "shrink",
    sang: "sing",
    sung: "sing",
    sank: "sink",
    sunk: "sink",
    sat: "sit",
    slept: "sleep",
    slid: "slide",
    slung: "sling",
    spoke: "speak",
    spoken: "speak",
    sped: "speed",
    spent: "spend",
    spun: "spin",
    spat: "spit",
    spoilt: "spoil",
    sprang: "spring",
    sprung: "spring",
    stood: "stand",
    stole: "steal",
    stolen: "steal",
    stuck: "stick",
    stung: "sting",
    stank: "stink",
    stunk: "stink",
    strode: "stride",
    struck: "strike",
    strung: "string",
    strove: "strive",
    striven: "strive",
    swore: "swear",
    sworn: "swear",
    swept: "sweep",
    swollen: "swell",
    swam: "swim",
    swum: "swim",
    swung: "swing",
    took: "take",
    taken: "take",
    taught: "teach",
    tore: "tear",
    torn: "tear",
    told: "tell",
    thought: "think",
    threw: "throw",
    thrown: "throw",
    trod: "tread",
    trodden: "tread",
    underwent: "undergo",
    undergone: "undergo",
    understood: "understand",
    undertook: "undertake",
    undertaken: "undertake",
    undid: "undo",
    undone: "undo",
    upheld: "uphold",
    woke: "wake",
    woken: "wake",
    wore: "wear",
    worn: "wear",
    wove: "weave",
    woven: "weave",
    wept: "weep",
    won: "win",
    wound: "wind",
    withdrew: "withdraw",
    withdrawn: "withdraw",
    withheld: "withhold",
    withstood: "withstand",
    wrung: "wring",
    wrote: "write",
    written: "write",
    // Common irregular plurals & adjectives
    men: "man",
    women: "woman",
    children: "child",
    feet: "foot",
    teeth: "tooth",
    geese: "goose",
    mice: "mouse",
    people: "person",
    oxen: "ox",
    analyses: "analysis",
    axes: "axis",
    bases: "basis",
    crises: "crisis",
    criteria: "criterion",
    curricula: "curriculum",
    data: "datum",
    diagnoses: "diagnosis",
    ellipses: "ellipsis",
    formulae: "formula",
    fungi: "fungus",
    hypotheses: "hypothesis",
    indices: "index",
    matrices: "matrix",
    media: "medium",
    memoranda: "memorandum",
    nuclei: "nucleus",
    oases: "oasis",
    phenomena: "phenomenon",
    radii: "radius",
    stimuli: "stimulus",
    strata: "stratum",
    syllabi: "syllabus",
    symposia: "symposium",
    synopses: "synopsis",
    theses: "thesis",
    vertices: "vertex",
    better: "good",
    best: "good",
    worse: "bad",
    worst: "bad",
    farther: "far",
    farthest: "far",
    further: "far",
    furthest: "far",
    elder: "old",
    eldest: "old",
    less: "little",
    least: "little"
  };
  function generateLemmaCandidates(rawWord) {
    const lower = String(rawWord || "").trim().toLowerCase().replace(/^['’]+|['’]+$/g, "");
    if (!lower || !/^[a-z][a-z'-]*$/.test(lower)) return [];
    const out = [lower];
    const add = (candidate) => {
      if (candidate && candidate.length >= 2 && !out.includes(candidate)) {
        out.push(candidate);
      }
    };
    if (lower.endsWith("'s") || lower.endsWith("’s")) {
      add(lower.slice(0, -2));
    }
    if (IRREGULAR_LEMMAS[lower]) {
      add(IRREGULAR_LEMMAS[lower]);
    }
    const len = lower.length;
    if (len > 4 && lower.endsWith("ies")) {
      add(lower.slice(0, -3) + "y");
    }
    if (len > 4 && lower.endsWith("ves")) {
      add(lower.slice(0, -3) + "f");
      add(lower.slice(0, -3) + "fe");
    }
    if (len > 3 && lower.endsWith("es")) {
      add(lower.slice(0, -2));
      add(lower.slice(0, -1));
    } else if (len > 2 && lower.endsWith("s") && !lower.endsWith("ss") && !lower.endsWith("us") && !lower.endsWith("is")) {
      add(lower.slice(0, -1));
    }
    if (len > 4 && lower.endsWith("ied")) {
      add(lower.slice(0, -3) + "y");
      add(lower.slice(0, -1));
    } else if (len > 3 && lower.endsWith("ed")) {
      const stem = lower.slice(0, -2);
      add(stem);
      add(stem + "e");
      if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
        add(stem.slice(0, -1));
      }
      if (stem.endsWith("ck")) {
        add(stem.slice(0, -1));
      }
    }
    if (len > 4 && lower.endsWith("ying")) {
      add(lower.slice(0, -4) + "ie");
      add(lower.slice(0, -3));
    } else if (len > 4 && lower.endsWith("ing")) {
      const stem = lower.slice(0, -3);
      add(stem);
      add(stem + "e");
      if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
        add(stem.slice(0, -1));
      }
      if (stem.endsWith("ck")) {
        add(stem.slice(0, -1));
      }
    }
    if (len > 4 && lower.endsWith("ier")) {
      add(lower.slice(0, -3) + "y");
    } else if (len > 4 && lower.endsWith("er")) {
      const stem = lower.slice(0, -2);
      add(stem);
      add(stem + "e");
      if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
        add(stem.slice(0, -1));
      }
    }
    if (len > 5 && lower.endsWith("iest")) {
      add(lower.slice(0, -4) + "y");
    } else if (len > 5 && lower.endsWith("est")) {
      const stem = lower.slice(0, -3);
      add(stem);
      add(stem + "e");
      if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
        add(stem.slice(0, -1));
      }
    }
    if (len > 5 && lower.endsWith("ily")) {
      add(lower.slice(0, -3) + "y");
    } else if (len > 4 && lower.endsWith("ly")) {
      add(lower.slice(0, -2));
      add(lower.slice(0, -2) + "e");
    }
    return out;
  }
  function resolveCanonicalMatch(surfaceWord, vocabSet, externalLemmaMap) {
    if (!surfaceWord || vocabSet.size === 0) return null;
    const lower = surfaceWord.toLowerCase();
    if (vocabSet.has(lower)) return lower;
    if (externalLemmaMap) {
      const ext = externalLemmaMap instanceof Map ? externalLemmaMap.get(lower) : externalLemmaMap[lower];
      if (ext && vocabSet.has(ext)) return ext;
    }
    const candidates = generateLemmaCandidates(lower);
    for (let i = 1; i < candidates.length; i++) {
      const cand = candidates[i];
      if (vocabSet.has(cand)) return cand;
      if (externalLemmaMap) {
        const ext = externalLemmaMap instanceof Map ? externalLemmaMap.get(cand) : externalLemmaMap[cand];
        if (ext && vocabSet.has(ext)) return ext;
      }
    }
    return null;
  }
  var ASCII_WORD_RE = /[A-Za-z][A-Za-z'-]*[A-Za-z]|[A-Za-z]{2,}/g;
  function scanTextForVocabMatches(text, vocabSet, options) {
    if (!text || vocabSet.size === 0) return [];
    const maxMatches = options?.maxMatches ?? 500;
    const phraseSet = options?.phraseSet;
    const externalLemmaMap = options?.externalLemmaMap;
    const tokens = [];
    ASCII_WORD_RE.lastIndex = 0;
    let m;
    while ((m = ASCII_WORD_RE.exec(text)) !== null) {
      const surface = m[0];
      if (surface.length < 2) continue;
      tokens.push({
        start: m.index,
        end: m.index + surface.length,
        surface,
        lower: surface.toLowerCase()
      });
    }
    const matches = [];
    for (let i = 0; i < tokens.length && matches.length < maxMatches; i++) {
      const tok = tokens[i];
      if (phraseSet && phraseSet.size > 0) {
        if (i + 2 < tokens.length) {
          const gap1 = text.slice(tok.end, tokens[i + 1].start);
          const gap2 = text.slice(tokens[i + 1].end, tokens[i + 2].start);
          if (/^\s+$/.test(gap1) && /^\s+$/.test(gap2)) {
            const phrase3 = `${tok.lower} ${tokens[i + 1].lower} ${tokens[i + 2].lower}`;
            if (phraseSet.has(phrase3)) {
              matches.push({
                start: tok.start,
                end: tokens[i + 2].end,
                surface: text.slice(tok.start, tokens[i + 2].end),
                canonical: phrase3
              });
              i += 2;
              continue;
            }
          }
        }
        if (i + 1 < tokens.length) {
          const gap1 = text.slice(tok.end, tokens[i + 1].start);
          if (/^\s+$/.test(gap1)) {
            const phrase2 = `${tok.lower} ${tokens[i + 1].lower}`;
            if (phraseSet.has(phrase2)) {
              matches.push({
                start: tok.start,
                end: tokens[i + 1].end,
                surface: text.slice(tok.start, tokens[i + 1].end),
                canonical: phrase2
              });
              i += 1;
              continue;
            }
          }
        }
      }
      const canonical = resolveCanonicalMatch(tok.lower, vocabSet, externalLemmaMap);
      if (canonical) {
        matches.push({
          start: tok.start,
          end: tok.end,
          surface: tok.surface,
          canonical
        });
      }
    }
    return matches;
  }

  // src/shared/pdf/columnLayout.ts
  var columnLayout_exports = {};
  __export(columnLayout_exports, {
    detectTwoColumnGutter: () => detectTwoColumnGutter,
    layoutPdfPagesToBlocks: () => layoutPdfPagesToBlocks
  });
  function normalizeHeaderFooterKey(text) {
    return text.replace(/\d+/g, "#").replace(/\s+/g, " ").trim().toLowerCase();
  }
  function isStandalonePageNumber(text) {
    const clean = text.trim();
    return /^\d{1,4}$/.test(clean) || /^[-–—]\s*\d{1,4}\s*[-–—]$/.test(clean) || /^(page|p\.?)\s*\d{1,4}(\s*(of|\/)\s*\d{1,4})?$/i.test(clean) || /^第\s*\d{1,4}\s*页$/.test(clean);
  }
  function groupItemsIntoLines(items, column) {
    if (items.length === 0) return [];
    const sorted = [...items].sort((a, b) => {
      if (Math.abs(b.y - a.y) > Math.min(a.h, b.h) * 0.45) {
        return b.y - a.y;
      }
      return a.x - b.x;
    });
    const lines = [];
    for (const item of sorted) {
      const last = lines[lines.length - 1];
      const itemWidth = item.w > 0 ? item.w : item.str.length * item.h * 0.52;
      const itemEnd = item.x + itemWidth;
      if (last && Math.abs(last.y - item.y) <= Math.max(last.height, item.h) * 0.48) {
        const gap = item.x - last.xEnd;
        const needsSpace = !/[\u4e00-\u9fff]$/.test(last.text) && !/^[\u4e00-\u9fff.,;:!?)\]]/.test(item.str) && !last.text.endsWith(" ") && !item.str.startsWith(" ") && gap > -item.h * 0.1;
        last.text += (needsSpace ? " " : "") + item.str;
        last.height = Math.max(last.height, item.h);
        last.x = Math.min(last.x, item.x);
        last.xEnd = Math.max(last.xEnd, itemEnd);
      } else {
        lines.push({
          y: item.y,
          x: item.x,
          xEnd: itemEnd,
          height: item.h,
          text: item.str.trim(),
          column
        });
      }
    }
    return lines;
  }
  function buildColumnBoxesFromLines(lines, pageWidth, pageHeight) {
    if (lines.length === 0) return [];
    const groups = [];
    for (const line of lines) {
      const lastGroup = groups[groups.length - 1];
      if (lastGroup && lastGroup[0].column === line.column) {
        lastGroup.push(line);
      } else {
        groups.push([line]);
      }
    }
    return groups.map((group) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let heightSum = 0;
      let charWeight = 0;
      const lineRects = [];
      for (const ln of group) {
        const h = Math.max(6, ln.height || 11);
        const descender = h * 0.24;
        const ascender = h * 1.02;
        const lx = Math.max(0, ln.x);
        const lxEnd = Math.min(pageWidth, Math.max(ln.xEnd, lx + h * 0.6));
        const ly = Math.max(0, ln.y - descender);
        const lyTop = Math.min(pageHeight, ln.y + ascender);
        const lh = Math.max(h * 1.15, lyTop - ly);
        const lw = Math.max(4, lxEnd - lx);
        if (lx < minX) minX = lx;
        if (lx + lw > maxX) maxX = lx + lw;
        if (ly < minY) minY = ly;
        if (ly + lh > maxY) maxY = ly + lh;
        heightSum += h;
        charWeight += Math.max(1, ln.text.trim().length);
        lineRects.push({
          x: Math.round(lx * 100) / 100,
          y: Math.round(ly * 100) / 100,
          w: Math.round(lw * 100) / 100,
          h: Math.round(lh * 100) / 100
        });
      }
      return {
        x: Math.round(minX * 100) / 100,
        y: Math.round(minY * 100) / 100,
        w: Math.round(Math.max(8, maxX - minX) * 100) / 100,
        h: Math.round(Math.max(8, maxY - minY) * 100) / 100,
        pageWidth: Math.round(pageWidth * 100) / 100,
        pageHeight: Math.round(pageHeight * 100) / 100,
        fontSize: Math.round(heightSum / Math.max(1, group.length) * 100) / 100,
        column: group[0].column,
        charWeight,
        lineRects
      };
    });
  }
  function detectTwoColumnGutter(items, pageWidth, pageHeight) {
    if (items.length < 12 || pageWidth <= 0 || pageHeight <= 0) return null;
    const marginY = pageHeight * 0.06;
    const bodyItems = items.filter((it) => it.y > marginY && it.y < pageHeight - marginY);
    if (bodyItems.length < 10) return null;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const it of bodyItems) {
      const w = it.w > 0 ? it.w : it.str.length * it.h * 0.52;
      if (it.x < minX) minX = it.x;
      if (it.x + w > maxX) maxX = it.x + w;
      if (it.y < minY) minY = it.y;
      if (it.y > maxY) maxY = it.y;
    }
    const contentW = maxX - minX;
    const contentH = maxY - minY;
    if (contentW < pageWidth * 0.45 || contentH < pageHeight * 0.2) return null;
    const narrowItems = bodyItems.filter((it) => {
      const w = it.w > 0 ? it.w : it.str.length * it.h * 0.52;
      return w <= contentW * 0.54;
    });
    if (narrowItems.length < 10) return null;
    const NUM_BINS = 100;
    const NUM_BANDS = 20;
    const binBandMask = new Array(NUM_BINS).fill(0);
    for (const it of narrowItems) {
      const w = it.w > 0 ? it.w : it.str.length * it.h * 0.52;
      const x0 = Math.max(0, Math.floor((it.x - minX) / contentW * NUM_BINS));
      const x1 = Math.min(NUM_BINS - 1, Math.floor((it.x + w - minX) / contentW * NUM_BINS));
      const band = Math.min(NUM_BANDS - 1, Math.max(0, Math.floor((it.y - minY) / contentH * NUM_BANDS)));
      const bit = 1 << band;
      for (let b = x0; b <= x1; b++) {
        binBandMask[b] |= bit;
      }
    }
    let activeBandsMask = 0;
    for (const it of narrowItems) {
      const band = Math.min(NUM_BANDS - 1, Math.max(0, Math.floor((it.y - minY) / contentH * NUM_BANDS)));
      activeBandsMask |= 1 << band;
    }
    const popcount = (n) => {
      let c = 0;
      let v = n;
      while (v) {
        c += v & 1;
        v >>>= 1;
      }
      return c;
    };
    const totalActiveBands = Math.max(1, popcount(activeBandsMask));
    const searchStart = 38;
    const searchEnd = 62;
    let bestScore = -1;
    let bestGutterBin = -1;
    for (let b = searchStart; b <= searchEnd; b++) {
      const occupiedBands = popcount(binBandMask[b]);
      const clearRatio = 1 - occupiedBands / totalActiveBands;
      if (clearRatio < 0.72) continue;
      let leftBands = 0;
      let rightBands = 0;
      for (let lb = 8; lb < b - 2; lb++) leftBands |= binBandMask[lb];
      for (let rb = b + 3; rb < 92; rb++) rightBands |= binBandMask[rb];
      const leftCoverage = popcount(leftBands) / NUM_BANDS;
      const rightCoverage = popcount(rightBands) / NUM_BANDS;
      const bothCoverage = popcount(leftBands & rightBands) / NUM_BANDS;
      if (bothCoverage >= 0.35 || leftCoverage >= 0.45 && rightCoverage >= 0.45) {
        const centerBonus = 1 - Math.abs(b - 50) / 25;
        const score = clearRatio * 2 + bothCoverage + centerBonus * 0.4;
        if (score > bestScore) {
          bestScore = score;
          bestGutterBin = b;
        }
      }
    }
    if (bestGutterBin === -1) return null;
    let gLeft = bestGutterBin;
    let gRight = bestGutterBin;
    while (gLeft > 30 && 1 - popcount(binBandMask[gLeft - 1]) / totalActiveBands >= 0.72) gLeft--;
    while (gRight < 70 && 1 - popcount(binBandMask[gRight + 1]) / totalActiveBands >= 0.72) gRight++;
    const gutterCenterBin = (gLeft + gRight + 1) / 2;
    const gutterX = minX + gutterCenterBin / NUM_BINS * contentW;
    let leftCount = 0;
    let rightCount = 0;
    for (const it of narrowItems) {
      const w = it.w > 0 ? it.w : it.str.length * it.h * 0.52;
      const mid = it.x + w / 2;
      if (it.x + w <= gutterX + 12) leftCount++;
      else if (it.x >= gutterX - 12) rightCount++;
      else if (mid < gutterX) leftCount++;
      else rightCount++;
    }
    if (leftCount < 4 || rightCount < 4) return null;
    return gutterX;
  }
  function layoutPdfPagesToBlocks(pages) {
    if (pages.length === 0) return [];
    const edgeFreq = /* @__PURE__ */ new Map();
    const pageEdgeKeys = [];
    for (const page of pages) {
      const pageH = page.height || Math.max(792, ...page.items.map((i) => i.y + i.h));
      const topCutoff = pageH * 0.94;
      const bottomCutoff = pageH * 0.06;
      const edgeItems = page.items.filter((it) => it.y >= topCutoff || it.y <= bottomCutoff);
      const edgeLines = groupItemsIntoLines(edgeItems, "span");
      const seenOnPage = /* @__PURE__ */ new Set();
      for (const line of edgeLines) {
        const key = normalizeHeaderFooterKey(line.text);
        if (!key) continue;
        seenOnPage.add(key);
      }
      pageEdgeKeys.push(seenOnPage);
      for (const key of seenOnPage) {
        edgeFreq.set(key, (edgeFreq.get(key) || 0) + 1);
      }
    }
    const repeatThreshold = pages.length >= 3 ? Math.max(2, Math.floor(pages.length * 0.4)) : 2;
    const repeatedEdgeKeys = /* @__PURE__ */ new Set();
    for (const [key, count] of edgeFreq.entries()) {
      if (count >= repeatThreshold) {
        repeatedEdgeKeys.add(key);
      }
    }
    const allHeights = [];
    for (const page of pages) {
      for (const it of page.items) {
        allHeights.push(it.h);
      }
    }
    allHeights.sort((a, b) => a - b);
    const medianH = allHeights.length > 0 ? allHeights[Math.floor(allHeights.length * 0.5)] : 11;
    const blocks = [];
    for (const page of pages) {
      if (page.items.length === 0) continue;
      const pageW = page.width || Math.max(612, ...page.items.map((i) => i.x + (i.w || 40)));
      const pageH = page.height || Math.max(792, ...page.items.map((i) => i.y + i.h));
      const topCutoff = pageH * 0.94;
      const bottomCutoff = pageH * 0.06;
      const edgeItems = page.items.filter((it) => it.y >= topCutoff || it.y <= bottomCutoff);
      const bodyOnlyItems = page.items.filter((it) => it.y < topCutoff && it.y > bottomCutoff);
      const keptEdgeItems = [];
      if (edgeItems.length > 0) {
        const edgeLines = groupItemsIntoLines(edgeItems, "span");
        const blockedLineYs = [];
        for (const line of edgeLines) {
          const key = normalizeHeaderFooterKey(line.text);
          if (isStandalonePageNumber(line.text) || repeatedEdgeKeys.has(key)) {
            blockedLineYs.push(line.y);
          }
        }
        for (const it of edgeItems) {
          const isBlocked = blockedLineYs.some((by) => Math.abs(by - it.y) <= Math.max(it.h, medianH) * 0.6);
          if (!isBlocked) keptEdgeItems.push(it);
        }
      }
      const filteredItems = [...bodyOnlyItems, ...keptEdgeItems];
      if (filteredItems.length === 0) continue;
      const gutterX = detectTwoColumnGutter(filteredItems, pageW, pageH);
      let orderedLines;
      if (gutterX === null) {
        orderedLines = groupItemsIntoLines(filteredItems, "span");
      } else {
        const roughLines = groupItemsIntoLines(filteredItems, "span");
        const spanningLineYs = [];
        for (const rl of roughLines) {
          const spansLeft = rl.x < gutterX - 24;
          const spansRight = rl.xEnd > gutterX + 24;
          if (!spansLeft || !spansRight) continue;
          const rowItems = filteredItems.filter((it) => Math.abs(it.y - rl.y) <= Math.max(rl.height, it.h) * 0.48).sort((a, b) => a.x - b.x);
          let crossesGutter = false;
          let maxGapNearGutter = 0;
          for (let i = 0; i < rowItems.length; i++) {
            const it = rowItems[i];
            const w = it.w > 0 ? it.w : it.str.length * it.h * 0.52;
            if (it.x < gutterX - 4 && it.x + w > gutterX + 4) {
              crossesGutter = true;
              break;
            }
            if (i + 1 < rowItems.length) {
              const next = rowItems[i + 1];
              const gap = next.x - (it.x + w);
              if (it.x + w <= gutterX + 18 && next.x >= gutterX - 18) {
                maxGapNearGutter = Math.max(maxGapNearGutter, gap);
              }
            }
          }
          const isLargeHeading = rl.height >= medianH * 1.2;
          if (crossesGutter || isLargeHeading && maxGapNearGutter < medianH * 2.5) {
            spanningLineYs.push(rl.y);
          }
        }
        const spanItems = [];
        const colItems = [];
        for (const it of filteredItems) {
          const onSpan = spanningLineYs.some((sy) => Math.abs(sy - it.y) <= Math.max(it.h, medianH) * 0.5);
          if (onSpan) spanItems.push(it);
          else colItems.push(it);
        }
        const spanLines = groupItemsIntoLines(spanItems, "span").sort((a, b) => b.y - a.y);
        const splitBand = (bandItems) => {
          const left = [];
          const right = [];
          for (const it of bandItems) {
            const w = it.w > 0 ? it.w : it.str.length * it.h * 0.52;
            const center = it.x + w / 2;
            if (center < gutterX) left.push(it);
            else right.push(it);
          }
          return [
            ...groupItemsIntoLines(left, "left"),
            ...groupItemsIntoLines(right, "right")
          ];
        };
        orderedLines = [];
        let upperBound = Infinity;
        for (const sp of spanLines) {
          const bandAbove = colItems.filter((it) => it.y < upperBound && it.y > sp.y);
          if (bandAbove.length > 0) {
            orderedLines.push(...splitBand(bandAbove));
          }
          orderedLines.push(sp);
          upperBound = sp.y;
        }
        const bandBelow = colItems.filter((it) => it.y < upperBound);
        if (bandBelow.length > 0) {
          orderedLines.push(...splitBand(bandBelow));
        }
      }
      let curText = "";
      let curIsHeading = false;
      let curLines = [];
      let prevLine = null;
      const flush = () => {
        const cleaned = curText.replace(/\s+/g, " ").trim();
        if (cleaned && !isStandalonePageNumber(cleaned)) {
          blocks.push({
            text: cleaned,
            kind: curIsHeading && cleaned.length <= 140 ? "heading" : "paragraph",
            pageNumber: page.pageNumber,
            pdfBoxes: buildColumnBoxesFromLines(curLines, pageW, pageH)
          });
        }
        curText = "";
        curIsHeading = false;
        curLines = [];
      };
      for (const line of orderedLines) {
        const text = line.text.trim();
        if (!text) continue;
        const lineIsHeading = line.height >= medianH * 1.24 && text.length <= 120;
        if (!prevLine) {
          curText = text;
          curIsHeading = lineIsHeading;
          curLines = [line];
          prevLine = line;
          continue;
        }
        const columnSwitched = line.column !== prevLine.column;
        const verticalGap = Math.abs(prevLine.y - line.y);
        const lineStep = Math.max(prevLine.height, line.height, medianH);
        const largeGap = !columnSwitched && verticalGap > lineStep * 1.55;
        const styleChanged = lineIsHeading !== curIsHeading;
        const startsList = /^([-*•▪◦]|\d+[.)、])\s+/.test(text);
        const prevEndedCleanly = /[.!?。！？:：]$/.test(prevLine.text.trim());
        const indentShift = !columnSwitched && line.x - prevLine.x > medianH * 1.6 && prevEndedCleanly;
        const breakOnColumnSwitch = columnSwitched && (line.column === "span" || prevLine.column === "span" || prevEndedCleanly || styleChanged);
        if (breakOnColumnSwitch || largeGap || styleChanged || startsList || indentShift) {
          flush();
          curText = text;
          curIsHeading = lineIsHeading;
          curLines = [line];
        } else {
          if (curText.endsWith("-") && /^[a-z]/.test(text)) {
            curText = curText.slice(0, -1) + text;
          } else if (/[\u4e00-\u9fff]$/.test(curText) && /^[\u4e00-\u9fff]/.test(text)) {
            curText += text;
          } else {
            curText += ` ${text}`;
          }
          curLines.push(line);
        }
        prevLine = line;
      }
      flush();
    }
    return blocks;
  }

  // src/shared/streaming/sseParser.ts
  var sseParser_exports = {};
  __export(sseParser_exports, {
    ThinkBlockStripper: () => ThinkBlockStripper,
    consumeSseResponseStream: () => consumeSseResponseStream,
    extractSsePayloadDelta: () => extractSsePayloadDelta
  });
  var ThinkBlockStripper = class {
    constructor() {
      this.inThink = false;
      this.carry = "";
    }
    push(chunk) {
      if (!chunk) return "";
      let input = this.carry + chunk;
      this.carry = "";
      let output = "";
      while (input.length > 0) {
        if (this.inThink) {
          const closeIdx = input.indexOf("</think>");
          if (closeIdx !== -1) {
            this.inThink = false;
            input = input.slice(closeIdx + 8);
            continue;
          }
          if (input.length > 7) {
            this.carry = input.slice(-7);
          } else {
            this.carry = input;
          }
          break;
        } else {
          const openIdx = input.indexOf("<think>");
          if (openIdx !== -1) {
            output += input.slice(0, openIdx);
            this.inThink = true;
            input = input.slice(openIdx + 7);
            continue;
          }
          let holdLen = 0;
          const openTag = "<think>";
          const maxCheck = Math.min(openTag.length - 1, input.length);
          for (let k = maxCheck; k >= 1; k--) {
            if (input.endsWith(openTag.slice(0, k))) {
              holdLen = k;
              break;
            }
          }
          if (holdLen > 0) {
            output += input.slice(0, input.length - holdLen);
            this.carry = input.slice(input.length - holdLen);
          } else {
            output += input;
          }
          break;
        }
      }
      return output;
    }
    flush() {
      if (this.inThink) {
        this.carry = "";
        return "";
      }
      const rem = this.carry;
      this.carry = "";
      return rem;
    }
  };
  function extractSsePayloadDelta(rawJson, dialect) {
    const trimmed = rawJson.trim();
    if (!trimmed || trimmed === "[DONE]") return "";
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return "";
    }
    if (dialect === "gemini") {
      const candidates = parsed.candidates;
      const parts = candidates?.[0]?.content?.parts;
      if (!Array.isArray(parts)) return "";
      return parts.filter((p) => p && typeof p.text === "string" && !p.thought).map((p) => p.text).join("");
    }
    const choices = parsed.choices;
    const first = choices?.[0];
    if (!first) return "";
    const content = first.delta?.content ?? first.message?.content ?? first.text;
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
      return content.map((part) => typeof part === "string" ? part : typeof part?.text === "string" ? part.text : "").join("");
    }
    return "";
  }
  async function consumeSseResponseStream(bodyOrResponse, dialect, onDelta, signal) {
    const body = bodyOrResponse && typeof bodyOrResponse.body !== "undefined" && typeof bodyOrResponse.getReader !== "function" ? bodyOrResponse.body : bodyOrResponse;
    if (!body) {
      return { fullText: "", chunkCount: 0 };
    }
    const reader = body.getReader();
    const decoder = new TextDecoder("utf-8");
    const thinkStripper = new ThinkBlockStripper();
    let buffer = "";
    let accumulated = "";
    let chunkCount = 0;
    let leadingTrimmed = false;
    const emitClean = (rawDelta) => {
      if (!rawDelta) return;
      let clean = thinkStripper.push(rawDelta);
      if (!leadingTrimmed && clean) {
        clean = clean.replace(/^\s+/, "");
        if (clean) leadingTrimmed = true;
      }
      if (!clean) return;
      accumulated += clean;
      chunkCount += 1;
      onDelta(clean, accumulated);
    };
    const processLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(":")) return;
      if (trimmed.startsWith("data:")) {
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") return;
        const delta = extractSsePayloadDelta(payload, dialect);
        emitClean(delta);
      }
    };
    try {
      while (true) {
        if (signal?.aborted) {
          throw new DOMException("Stream aborted", "AbortError");
        }
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          processLine(line);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        for (const line of buffer.split(/\r?\n/)) {
          processLine(line);
        }
      }
      const tail = thinkStripper.flush();
      if (tail) {
        const cleanTail = leadingTrimmed ? tail : tail.replace(/^\s+/, "");
        if (cleanTail) {
          accumulated += cleanTail;
          chunkCount += 1;
          onDelta(cleanTail, accumulated);
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
      }
    }
    return {
      fullText: accumulated.trim(),
      chunkCount
    };
  }

  // src/shared/db/luminaDb.ts
  var luminaDb_exports = {};
  __export(luminaDb_exports, {
    LUMINA_DB_NAME: () => LUMINA_DB_NAME,
    LUMINA_DB_VERSION: () => LUMINA_DB_VERSION,
    MAX_TTS_CACHE_BYTES: () => MAX_TTS_CACHE_BYTES,
    MAX_TTS_CACHE_ENTRIES: () => MAX_TTS_CACHE_ENTRIES,
    STORE_DICT_LEMMAS: () => STORE_DICT_LEMMAS,
    STORE_DICT_USER_OVERLAY: () => STORE_DICT_USER_OVERLAY,
    STORE_DICT_WORDS: () => STORE_DICT_WORDS,
    STORE_DOCUMENTS: () => STORE_DOCUMENTS,
    STORE_META: () => STORE_META,
    STORE_STUDY_LOGS: () => STORE_STUDY_LOGS,
    STORE_TTS_AUDIO_CACHE: () => STORE_TTS_AUDIO_CACHE,
    STORE_WORDBOOKS_META: () => STORE_WORDBOOKS_META,
    STORE_WORDBOOK_ITEMS: () => STORE_WORDBOOK_ITEMS,
    STORE_WORD_MEMORY: () => STORE_WORD_MEMORY,
    TRUSTED_OVERLAY_SOURCES: () => TRUSTED_OVERLAY_SOURCES,
    appendStudyLog: () => appendStudyLog,
    clearDictUserOverlay: () => clearDictUserOverlay,
    clearShardMemoryCache: () => clearShardMemoryCache,
    countDictUserOverlays: () => countDictUserOverlays,
    decompressGzipJson: () => decompressGzipJson,
    deleteDictUserOverlay: () => deleteDictUserOverlay,
    deleteReaderDocument: () => deleteReaderDocument,
    expandExchangeLemmas: () => expandExchangeLemmas,
    expandWordbookWords: () => expandWordbookWords,
    getAllWordMemory: () => getAllWordMemory,
    getCachedTtsAudio: () => getCachedTtsAudio,
    getDictUserOverlay: () => getDictUserOverlay,
    getMeta: () => getMeta,
    getReaderDocument: () => getReaderDocument,
    getShardKeyForWord: () => getShardKeyForWord,
    getStorageOverview: () => getStorageOverview,
    getUnmasteredHighlightWords: () => getUnmasteredHighlightWords,
    getWordMemory: () => getWordMemory,
    hydrateDictionaryAndWordbooks: () => hydrateDictionaryAndWordbooks,
    hydrateDictionaryFromShards: () => hydrateDictionaryFromShards,
    listDictUserOverlays: () => listDictUserOverlays,
    listReaderDocuments: () => listReaderDocuments,
    loadAllDictFromIdb: () => loadAllDictFromIdb,
    lookupDictWord: () => lookupDictWord,
    migrateV1StorageToIdb: () => migrateV1StorageToIdb,
    normalizeCompactCognates: () => normalizeCompactCognates,
    normalizeCompactExamples: () => normalizeCompactExamples,
    normalizeDictTupleOrObject: () => normalizeDictTupleOrObject,
    openLuminaDb: () => openLuminaDb,
    putCachedTtsAudio: () => putCachedTtsAudio,
    resetLuminaDbConnection: () => resetLuminaDbConnection,
    saveReaderDocument: () => saveReaderDocument,
    setMeta: () => setMeta,
    stripWordKey: () => stripWordKey,
    upsertDictUserOverlay: () => upsertDictUserOverlay,
    upsertWordMemory: () => upsertWordMemory,
    validateOverlayCandidate: () => validateOverlayCandidate
  });
  var LUMINA_DB_NAME = "lumina_db_v2";
  var LUMINA_DB_VERSION = 2;
  var STORE_META = "meta";
  var STORE_DICT_WORDS = "dict_words";
  var STORE_DICT_LEMMAS = "dict_lemmas";
  var STORE_DICT_USER_OVERLAY = "dict_user_overlay";
  var STORE_WORDBOOK_ITEMS = "wordbook_items";
  var STORE_WORDBOOKS_META = "wordbooks_meta";
  var STORE_WORD_MEMORY = "word_memory";
  var STORE_STUDY_LOGS = "study_logs";
  var STORE_DOCUMENTS = "documents";
  var STORE_TTS_AUDIO_CACHE = "tts_audio_cache";
  var MAX_TTS_CACHE_ENTRIES = 400;
  var MAX_TTS_CACHE_BYTES = 35 * 1024 * 1024;
  var TRUSTED_OVERLAY_SOURCES = /* @__PURE__ */ new Set([
    "youdao",
    "deepseek",
    "gemini",
    "qwen",
    "custom-openai"
  ]);
  var sharedDbPromise = null;
  var openedDbName = LUMINA_DB_NAME;
  function resetLuminaDbConnection() {
    if (sharedDbPromise) {
      sharedDbPromise.then((db) => {
        try {
          db.close();
        } catch {
        }
      }).catch(() => {
      });
    }
    sharedDbPromise = null;
  }
  function openLuminaDb(dbName = LUMINA_DB_NAME) {
    if (sharedDbPromise && openedDbName === dbName) {
      return sharedDbPromise;
    }
    openedDbName = dbName;
    sharedDbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB is unavailable in this environment"));
        return;
      }
      const req = indexedDB.open(dbName, LUMINA_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(STORE_DICT_WORDS)) {
          const s = db.createObjectStore(STORE_DICT_WORDS, { keyPath: "word" });
          s.createIndex("sw", "sw", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_DICT_LEMMAS)) {
          const s = db.createObjectStore(STORE_DICT_LEMMAS, { keyPath: "inflected" });
          s.createIndex("canonical", "canonical", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_DICT_USER_OVERLAY)) {
          const s = db.createObjectStore(STORE_DICT_USER_OVERLAY, { keyPath: "word" });
          s.createIndex("updatedAt", "updatedAt", { unique: false });
          s.createIndex("kind", "kind", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_WORDBOOK_ITEMS)) {
          const s = db.createObjectStore(STORE_WORDBOOK_ITEMS, { keyPath: ["bookId", "seq"] });
          s.createIndex("by_book", "bookId", { unique: false });
          s.createIndex("by_word", "word", { unique: false });
          s.createIndex("by_book_chapter", ["bookId", "chapter"], { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_WORDBOOKS_META)) {
          const s = db.createObjectStore(STORE_WORDBOOKS_META, { keyPath: "id" });
          s.createIndex("category", "category", { unique: false });
          s.createIndex("sortOrder", "sortOrder", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_WORD_MEMORY)) {
          const s = db.createObjectStore(STORE_WORD_MEMORY, { keyPath: "word" });
          s.createIndex("by_status", "status", { unique: false });
          s.createIndex("by_due", ["status", "nextReviewAt"], { unique: false });
          s.createIndex("by_Saved", ["isFavorited", "updatedAt"], { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_STUDY_LOGS)) {
          const s = db.createObjectStore(STORE_STUDY_LOGS, { keyPath: "id", autoIncrement: true });
          s.createIndex("by_date", "dateKey", { unique: false });
          s.createIndex("by_word", "word", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_DOCUMENTS)) {
          const s = db.createObjectStore(STORE_DOCUMENTS, { keyPath: "docId" });
          s.createIndex("updatedAt", "updatedAt", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_TTS_AUDIO_CACHE)) {
          const s = db.createObjectStore(STORE_TTS_AUDIO_CACHE, { keyPath: "cacheKey" });
          s.createIndex("lastAccessedAt", "lastAccessedAt", { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          sharedDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        sharedDbPromise = null;
        reject(req.error || new Error("Failed to open lumina_db_v2"));
      };
    });
    return sharedDbPromise;
  }
  function idbReq(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  function waitTx(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("Transaction aborted"));
    });
  }
  function stripWordKey(w) {
    return String(w || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }
  async function getMeta(key, dbName = LUMINA_DB_NAME) {
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_META, "readonly");
    const rec = await idbReq(tx.objectStore(STORE_META).get(key));
    return rec ? rec.value : null;
  }
  async function setMeta(key, value, dbName = LUMINA_DB_NAME) {
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_META, "readwrite");
    tx.objectStore(STORE_META).put({ key, value, updatedAt: Date.now() });
    await waitTx(tx);
  }
  var HYDRATE_BATCH_SIZE = 3e3;
  async function putRecordsInBatches(db, storeName, records, batchSize = HYDRATE_BATCH_SIZE, onBatch) {
    const total = records.length;
    for (let i = 0; i < total; i += batchSize) {
      const slice = records.slice(i, i + batchSize);
      const tx = db.transaction(storeName, "readwrite");
      const store = tx.objectStore(storeName);
      for (const rec of slice) {
        store.put(rec);
      }
      await waitTx(tx);
      onBatch?.(Math.min(total, i + slice.length), total);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  var EXCHANGE_INFLECT_CODES = /* @__PURE__ */ new Set(["p", "d", "i", "3", "r", "t", "s"]);
  function expandWordbookWords(book) {
    const out = [];
    if (!book) return out;
    if (Array.isArray(book.units) && Array.isArray(book.unitIdx) && Array.isArray(book.words)) {
      const units = book.units;
      const unitIdx = book.unitIdx;
      const words = book.words;
      for (let i = 0; i < words.length; i++) {
        const raw = words[i];
        const word = (typeof raw === "string" ? raw : Array.isArray(raw) ? String(raw[0] || "") : String(raw?.word || raw?.w || "")).toLowerCase().trim();
        if (!word) continue;
        const uIdx = unitIdx[i];
        const chapter = typeof uIdx === "number" && uIdx >= 0 && uIdx < units.length ? String(units[uIdx] || "").trim() : "";
        out.push({ word, chapter });
      }
      return out;
    }
    if (Array.isArray(book.units) && Array.isArray(book.groups)) {
      for (let gi = 0; gi < book.groups.length; gi++) {
        const chapter = String(book.units[gi] || "").trim();
        const group = Array.isArray(book.groups[gi]) ? book.groups[gi] : [];
        for (const raw of group) {
          const word = String(raw || "").toLowerCase().trim();
          if (!word) continue;
          out.push({ word, chapter });
        }
      }
      return out;
    }
    const rawWords = Array.isArray(book.words) ? book.words : [];
    for (const rawItem of rawWords) {
      let word = "";
      let chapter = "";
      let tag;
      let note;
      if (typeof rawItem === "string") {
        word = rawItem.toLowerCase().trim();
      } else if (Array.isArray(rawItem)) {
        word = String(rawItem[0] || "").toLowerCase().trim();
        chapter = String(rawItem[1] || "").trim();
      } else if (rawItem && typeof rawItem === "object") {
        word = String(rawItem.word || rawItem.w || "").toLowerCase().trim();
        chapter = String(rawItem.chapter || rawItem.c || "").trim();
        tag = rawItem.tag;
        note = rawItem.note;
      }
      if (!word) continue;
      out.push({ word, chapter, tag, note });
    }
    return out;
  }
  function normalizeCompactCognates(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
      if (Array.isArray(item)) {
        const word = String(item[0] || "").trim();
        const gloss = String(item[1] || "").trim();
        if (word) out.push({ word, gloss });
      } else if (item && typeof item === "object") {
        const obj = item;
        const word = String(obj.word || "").trim();
        const gloss = String(obj.gloss || "").trim();
        if (word) out.push({ word, gloss });
      }
    }
    return out;
  }
  function normalizeCompactExamples(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
      if (Array.isArray(item)) {
        const en = String(item[0] || "").trim();
        const zh = String(item[1] || "").trim();
        if (en || zh) out.push({ en, zh });
      } else if (item && typeof item === "object") {
        const obj = item;
        const en = String(obj.en || "").trim();
        const zh = String(obj.zh || "").trim();
        if (en || zh) out.push({ en, zh });
      }
    }
    return out;
  }
  function expandExchangeLemmas(wordsMap, residualLemmas) {
    const out = {};
    if (wordsMap && typeof wordsMap === "object") {
      for (const [rawKey, rawVal] of Object.entries(wordsMap)) {
        const word = rawKey.trim().toLowerCase();
        if (!word) continue;
        let ex = "";
        if (Array.isArray(rawVal)) {
          ex = typeof rawVal[9] === "string" ? rawVal[9] : "";
        } else if (rawVal && typeof rawVal === "object") {
          const obj = rawVal;
          ex = typeof obj.ex === "string" ? obj.ex : typeof obj.exchange === "string" ? obj.exchange : "";
        }
        if (!ex) continue;
        const wordShard = getShardKeyForWord(word);
        const parts = ex.split("/");
        for (let i = 0; i < parts.length; i++) {
          const part = parts[i];
          const colon = part.indexOf(":");
          if (colon <= 0) continue;
          const code = part.slice(0, colon);
          const val = part.slice(colon + 1);
          if (code === "0") {
            const can = val.trim().toLowerCase();
            if (can && can !== word && !out[word]) {
              out[word] = can;
            }
          } else if (EXCHANGE_INFLECT_CODES.has(code)) {
            const forms = val.split(",");
            for (let j = 0; j < forms.length; j++) {
              const f = forms[j].trim().toLowerCase();
              if (f && f !== word && getShardKeyForWord(f) === wordShard && !out[f]) {
                out[f] = word;
              }
            }
          }
        }
      }
    }
    if (residualLemmas && typeof residualLemmas === "object") {
      for (const [rawInf, rawCan] of Object.entries(residualLemmas)) {
        const inf = rawInf.trim().toLowerCase();
        const can = String(rawCan || "").trim().toLowerCase();
        if (inf && can) {
          out[inf] = can;
        }
      }
    }
    return out;
  }
  async function decompressGzipJson(response) {
    const buf = await response.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.length >= 2 && bytes[0] === 31 && bytes[1] === 139) {
      if (typeof DecompressionStream === "undefined") {
        throw new Error("DecompressionStream is unavailable for gzip shard decoding");
      }
      const ds = new DecompressionStream("gzip");
      const stream = new Blob([bytes]).stream().pipeThrough(ds);
      const text2 = await new Response(stream).text();
      return JSON.parse(text2);
    }
    const text = new TextDecoder("utf-8").decode(bytes);
    return JSON.parse(text);
  }
  function normalizeDictTupleOrObject(word, rawVal) {
    const sw = stripWordKey(word);
    if (Array.isArray(rawVal)) {
      return {
        word,
        sw,
        tuple: rawVal,
        p_us: typeof rawVal[0] === "string" ? rawVal[0] : "",
        t: typeof rawVal[1] === "string" ? rawVal[1] : "",
        d: typeof rawVal[2] === "string" ? rawVal[2] : "",
        pos: typeof rawVal[3] === "string" ? rawVal[3] : "",
        tag: typeof rawVal[4] === "string" ? rawVal[4] : "",
        collins: typeof rawVal[5] === "number" ? rawVal[5] : 0,
        oxford: typeof rawVal[6] === "number" ? rawVal[6] : 0,
        bnc: typeof rawVal[7] === "number" ? rawVal[7] : 0,
        frq: typeof rawVal[8] === "number" ? rawVal[8] : 0,
        ex: typeof rawVal[9] === "string" ? rawVal[9] : ""
      };
    }
    if (rawVal && typeof rawVal === "object") {
      return {
        ...rawVal,
        word,
        sw
      };
    }
    return { word, sw };
  }
  async function clearDictStoresOnly(db) {
    const tx = db.transaction([STORE_DICT_WORDS, STORE_DICT_LEMMAS], "readwrite");
    tx.objectStore(STORE_DICT_WORDS).clear();
    tx.objectStore(STORE_DICT_LEMMAS).clear();
    await waitTx(tx);
  }
  async function clearPresetWordbookItems(db, presetBookIds) {
    if (presetBookIds.length === 0) return;
    const tx = db.transaction(STORE_WORDBOOK_ITEMS, "readwrite");
    const store = tx.objectStore(STORE_WORDBOOK_ITEMS);
    for (const bookId of presetBookIds) {
      const range = IDBKeyRange.bound([bookId, 0], [bookId, Number.MAX_SAFE_INTEGER]);
      store.delete(range);
    }
    await waitTx(tx);
  }
  async function hydrateWordbooksToIdb(db, wordbooks, batchSize, onProgress) {
    if (!wordbooks || !Array.isArray(wordbooks.books)) return 0;
    await clearPresetWordbookItems(
      db,
      wordbooks.books.map((b) => b.id).filter(Boolean)
    );
    const now = Date.now();
    const metaRecords = [];
    const itemRecords = [];
    for (let idx = 0; idx < wordbooks.books.length; idx++) {
      const book = wordbooks.books[idx];
      const expanded = expandWordbookWords(book);
      const chapterSet = new Set(Array.isArray(book.chapters) ? book.chapters : []);
      const bookItemsStart = itemRecords.length;
      for (let seq = 0; seq < expanded.length; seq++) {
        const entry = expanded[seq];
        if (!entry.word) continue;
        if (entry.chapter) chapterSet.add(entry.chapter);
        itemRecords.push({
          bookId: book.id,
          seq,
          word: entry.word,
          chapter: entry.chapter,
          tag: entry.tag,
          note: entry.note
        });
      }
      metaRecords.push({
        id: book.id,
        name: book.name,
        category: book.category || "exam",
        sortOrder: book.sortOrder ?? idx,
        wordCount: itemRecords.length - bookItemsStart,
        description: book.description || "",
        isCustom: false,
        chapters: Array.from(chapterSet),
        createdAt: now,
        updatedAt: now
      });
    }
    await putRecordsInBatches(db, STORE_WORDBOOKS_META, metaRecords, 500);
    await putRecordsInBatches(db, STORE_WORDBOOK_ITEMS, itemRecords, batchSize, (done, total) => {
      onProgress?.("wordbook_items", done, total);
    });
    return itemRecords.length;
  }
  async function hydrateDictionaryAndWordbooks(coreDict, wordbooks, dictHash, options) {
    const dbName = options?.dbName || LUMINA_DB_NAME;
    const batchSize = options?.batchSize || HYDRATE_BATCH_SIZE;
    const db = await openLuminaDb(dbName);
    const currentHash = await getMeta("dict_version_hash", dbName);
    const currentStatus = await getMeta("dict_hydration_status", dbName);
    if (currentHash === dictHash && currentStatus === "ready") {
      const wordCount = await idbReq(db.transaction(STORE_DICT_WORDS, "readonly").objectStore(STORE_DICT_WORDS).count());
      const lemmaCount = await idbReq(db.transaction(STORE_DICT_LEMMAS, "readonly").objectStore(STORE_DICT_LEMMAS).count());
      const bookItemCount2 = await idbReq(db.transaction(STORE_WORDBOOK_ITEMS, "readonly").objectStore(STORE_WORDBOOK_ITEMS).count());
      if (wordCount > 0) {
        return { wordCount, lemmaCount, bookItemCount: bookItemCount2 };
      }
    }
    await setMeta("dict_hydration_status", "hydrating", dbName);
    await clearDictStoresOnly(db);
    const rawDictMap = coreDict.dict || coreDict.words || {};
    const wordRecords = [];
    for (const [rawKey, val] of Object.entries(rawDictMap)) {
      const word = rawKey.toLowerCase().trim();
      if (!word) continue;
      wordRecords.push(normalizeDictTupleOrObject(word, val));
    }
    await putRecordsInBatches(db, STORE_DICT_WORDS, wordRecords, batchSize, (done, total) => {
      options?.onProgress?.("dict_words", done, total);
    });
    const expandedLemmas = expandExchangeLemmas(rawDictMap, coreDict.lemmas);
    const lemmaRecords = [];
    for (const [inflected, canonical] of Object.entries(expandedLemmas)) {
      if (inflected && canonical) {
        lemmaRecords.push({ inflected, canonical });
      }
    }
    await putRecordsInBatches(db, STORE_DICT_LEMMAS, lemmaRecords, batchSize, (done, total) => {
      options?.onProgress?.("dict_lemmas", done, total);
    });
    const bookItemCount = await hydrateWordbooksToIdb(db, wordbooks, batchSize, options?.onProgress);
    await setMeta("dict_version_hash", dictHash, dbName);
    await setMeta("dict_hydration_status", "ready", dbName);
    return {
      wordCount: wordRecords.length,
      lemmaCount: lemmaRecords.length,
      bookItemCount
    };
  }
  async function hydrateDictionaryFromShards(shardKeys, loadShard, wordbooks, dictHash, options) {
    const dbName = options?.dbName || LUMINA_DB_NAME;
    const batchSize = options?.batchSize || HYDRATE_BATCH_SIZE;
    const db = await openLuminaDb(dbName);
    const currentHash = await getMeta("dict_version_hash", dbName);
    const currentStatus = await getMeta("dict_hydration_status", dbName);
    if (currentHash === dictHash && currentStatus === "ready") {
      const wordCount = await idbReq(db.transaction(STORE_DICT_WORDS, "readonly").objectStore(STORE_DICT_WORDS).count());
      const lemmaCount = await idbReq(db.transaction(STORE_DICT_LEMMAS, "readonly").objectStore(STORE_DICT_LEMMAS).count());
      const bookItemCount2 = await idbReq(db.transaction(STORE_WORDBOOK_ITEMS, "readonly").objectStore(STORE_WORDBOOK_ITEMS).count());
      if (wordCount > 0) {
        return { wordCount, lemmaCount, bookItemCount: bookItemCount2 };
      }
    }
    await setMeta("dict_hydration_status", "hydrating", dbName);
    await clearDictStoresOnly(db);
    let totalWords = 0;
    let totalLemmas = 0;
    for (let i = 0; i < shardKeys.length; i++) {
      const sk = shardKeys[i];
      const shard = await loadShard(sk);
      if (!shard || !shard.words) continue;
      const wordRecords = [];
      for (const [rawKey, val] of Object.entries(shard.words)) {
        const word = rawKey.toLowerCase().trim();
        if (!word) continue;
        wordRecords.push(normalizeDictTupleOrObject(word, val));
      }
      await putRecordsInBatches(db, STORE_DICT_WORDS, wordRecords, batchSize);
      totalWords += wordRecords.length;
      const expandedLemmas = expandExchangeLemmas(shard.words, shard.lemmas);
      const lemmaRecords = [];
      for (const [inflected, canonical] of Object.entries(expandedLemmas)) {
        if (inflected && canonical) {
          lemmaRecords.push({ inflected, canonical });
        }
      }
      await putRecordsInBatches(db, STORE_DICT_LEMMAS, lemmaRecords, batchSize);
      totalLemmas += lemmaRecords.length;
      options?.onProgress?.("shards", i + 1, shardKeys.length);
    }
    const bookItemCount = await hydrateWordbooksToIdb(db, wordbooks, batchSize, options?.onProgress);
    await setMeta("dict_version_hash", dictHash, dbName);
    await setMeta("dict_hydration_status", "ready", dbName);
    return {
      wordCount: totalWords,
      lemmaCount: totalLemmas,
      bookItemCount
    };
  }
  async function loadAllDictFromIdb(dbName = LUMINA_DB_NAME) {
    try {
      const status = await getMeta("dict_hydration_status", dbName);
      if (status !== "ready") return null;
      const db = await openLuminaDb(dbName);
      const tx = db.transaction([STORE_DICT_WORDS, STORE_DICT_LEMMAS], "readonly");
      const [wordRows, lemmaRows] = await Promise.all([
        idbReq(tx.objectStore(STORE_DICT_WORDS).getAll()),
        idbReq(tx.objectStore(STORE_DICT_LEMMAS).getAll())
      ]);
      if (!wordRows || wordRows.length < 1e3) return null;
      const dict = {};
      for (let i = 0; i < wordRows.length; i++) {
        const r = wordRows[i];
        if (!r?.word) continue;
        if (Array.isArray(r.tuple)) {
          dict[r.word] = r.tuple;
        } else {
          dict[r.word] = [
            r.p_us || "",
            r.t || "",
            r.d || "",
            r.pos || "",
            r.tag || "",
            r.collins || 0,
            r.oxford || 0,
            r.bnc || 0,
            r.frq || 0,
            r.ex || ""
          ];
        }
      }
      const lemmas = {};
      for (let i = 0; i < lemmaRows.length; i++) {
        const l = lemmaRows[i];
        if (l?.inflected && l?.canonical) {
          lemmas[l.inflected] = l.canonical;
        }
      }
      return { dict, lemmas };
    } catch {
      return null;
    }
  }
  var shardMemoryCache = /* @__PURE__ */ new Map();
  function clearShardMemoryCache() {
    shardMemoryCache.clear();
  }
  function getShardKeyForWord(word) {
    const clean = String(word || "").trim().toLowerCase();
    const first = clean.charAt(0);
    return first >= "a" && first <= "z" ? first : "other";
  }
  function getExpandedShardLemmas(shard) {
    if (!shard._expandedLemmas) {
      shard._expandedLemmas = expandExchangeLemmas(shard.words, shard.lemmas);
    }
    return shard._expandedLemmas;
  }
  var OVERLAY_WORD_RE = /^[a-zA-Z][a-zA-Z'-]{1,38}[a-zA-Z]$/;
  var OVERLAY_REFUSAL_RE = /(?:抱歉|无法翻译|不能翻译|无法提供|作为\s*AI|作为一个人工智能|请提供需要翻译|翻译失败|请求失败|密钥无效|配置大模型密钥|配置\s*DeepSeek|sorry,?\s+i\s+can(?:not|'t)|i\s+cannot\s+translate|as\s+an\s+ai|unable\s+to\s+translate|api\s*key\s*missing)/i;
  var OVERLAY_CJK_RE = /[\u4e00-\u9fff]/;
  function sanitizeOverlayString(raw, maxLen) {
    if (typeof raw !== "string") return "";
    return raw.replace(/<[^>]*>/g, " ").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, maxLen);
  }
  function sanitizeOverlayPhonetic(raw) {
    const s = sanitizeOverlayString(raw, 64).replace(/^\/+|\/+$/g, "").trim();
    if (!s) return "";
    if (/https?:\/\/|www\.|@/i.test(s) || OVERLAY_REFUSAL_RE.test(s)) return "";
    return s;
  }
  function sanitizeOverlayEtymology(raw) {
    if (!raw || typeof raw !== "object") return void 0;
    let summary = sanitizeOverlayString(raw.summary, 160);
    let mnemonic = sanitizeOverlayString(raw.mnemonic, 240);
    if (summary && OVERLAY_REFUSAL_RE.test(summary)) summary = "";
    if (mnemonic && OVERLAY_REFUSAL_RE.test(mnemonic)) mnemonic = "";
    const parts = [];
    if (Array.isArray(raw.parts)) {
      for (const p of raw.parts.slice(0, 6)) {
        const text = sanitizeOverlayString(p?.text ?? p?.part, 32);
        const gloss = sanitizeOverlayString(p?.gloss ?? p?.meaning, 40);
        const kind = p?.kind === "prefix" || p?.kind === "suffix" ? p.kind : "root";
        if (text && !OVERLAY_REFUSAL_RE.test(gloss)) {
          parts.push({ text, kind, gloss });
        }
      }
    }
    const cognates = [];
    if (Array.isArray(raw.cognates)) {
      const seen = /* @__PURE__ */ new Set();
      for (const c of raw.cognates.slice(0, 4)) {
        const w = sanitizeOverlayString(c?.word, 40).toLowerCase();
        if (!w || !OVERLAY_WORD_RE.test(w) || seen.has(w)) continue;
        seen.add(w);
        const gloss = sanitizeOverlayString(c?.gloss, 32);
        cognates.push({ word: w, gloss: OVERLAY_REFUSAL_RE.test(gloss) ? "" : gloss });
      }
    }
    if (!summary && !mnemonic && parts.length === 0) return void 0;
    return {
      ...summary ? { summary } : {},
      ...mnemonic ? { mnemonic } : {},
      ...parts.length > 0 ? { parts } : {},
      ...cognates.length > 0 ? { cognates } : {}
    };
  }
  function validateOverlayCandidate(input) {
    const rawWord = String(input?.word || "").trim();
    if (!rawWord || !OVERLAY_WORD_RE.test(rawWord)) {
      return { ok: false, reason: "invalid_word_morphology" };
    }
    if (/['-]{2,}/.test(rawWord)) {
      return { ok: false, reason: "invalid_word_morphology" };
    }
    if (/^[a-z].*[A-Z]/.test(rawWord)) {
      return { ok: false, reason: "camel_case_code_token" };
    }
    const normalizedWord = rawWord.toLowerCase();
    const src = String(input?.source || "").trim().toLowerCase();
    if (!TRUSTED_OVERLAY_SOURCES.has(src)) {
      return { ok: false, reason: "untrusted_source" };
    }
    const rawTrans = sanitizeOverlayString(input.translation, 240);
    let t;
    if (rawTrans) {
      const lowerTrans = rawTrans.toLowerCase();
      if (!OVERLAY_REFUSAL_RE.test(rawTrans) && lowerTrans !== normalizedWord && OVERLAY_CJK_RE.test(rawTrans) && !/^https?:\/\//i.test(rawTrans)) {
        t = rawTrans;
      }
    }
    const rawDef = sanitizeOverlayString(input.definition, 360);
    const d = rawDef && !OVERLAY_REFUSAL_RE.test(rawDef) && rawDef.toLowerCase() !== normalizedWord ? rawDef : void 0;
    const rawPos = sanitizeOverlayString(input.pos, 60);
    const pos = rawPos && !OVERLAY_REFUSAL_RE.test(rawPos) ? rawPos : void 0;
    const p_us = sanitizeOverlayPhonetic(input.phoneticUs) || void 0;
    const p_uk = sanitizeOverlayPhonetic(input.phoneticUk) || void 0;
    const etym = sanitizeOverlayEtymology(input.etymology);
    const rawEg = sanitizeOverlayString(input.exampleEn, 280);
    const eg = rawEg && !OVERLAY_REFUSAL_RE.test(rawEg) && /[a-zA-Z]{2,}/.test(rawEg) ? rawEg : void 0;
    const rawEgZh = sanitizeOverlayString(input.exampleZh, 280);
    const eg_zh = rawEgZh && !OVERLAY_REFUSAL_RE.test(rawEgZh) && OVERLAY_CJK_RE.test(rawEgZh) ? rawEgZh : void 0;
    if (!t && !d && !p_us && !p_uk && !etym && !eg && !eg_zh) {
      return { ok: false, reason: "no_valid_content" };
    }
    return {
      ok: true,
      normalizedWord,
      source: src,
      cleaned: { t, d, pos, p_us, p_uk, etym, eg, eg_zh }
    };
  }
  function hasBaseField(entry, field) {
    const tuple = Array.isArray(entry.tuple) ? entry.tuple : null;
    if (field === "p_us") {
      return Boolean(typeof entry.p_us === "string" && entry.p_us.trim() || tuple && typeof tuple[0] === "string" && tuple[0].trim());
    }
    if (field === "p_uk") {
      return Boolean(typeof entry.p_uk === "string" && entry.p_uk.trim());
    }
    if (field === "t") {
      return Boolean(typeof entry.t === "string" && entry.t.trim() || tuple && typeof tuple[1] === "string" && tuple[1].trim());
    }
    if (field === "d") {
      return Boolean(typeof entry.d === "string" && entry.d.trim() || tuple && typeof tuple[2] === "string" && tuple[2].trim());
    }
    if (field === "pos") {
      return Boolean(typeof entry.pos === "string" && entry.pos.trim() || tuple && typeof tuple[3] === "string" && tuple[3].trim());
    }
    if (field === "etym") {
      if (entry.etym && typeof entry.etym === "object") {
        const e = entry.etym;
        if (e.summary || e.mnemonic || Array.isArray(e.parts) && e.parts.length > 0) return true;
      }
      return Boolean(tuple && (typeof tuple[10] === "string" && tuple[10].trim() || typeof tuple[11] === "string" && tuple[11].trim()));
    }
    if (field === "eg") {
      if (typeof entry.eg === "string" && entry.eg.trim()) return true;
      if (tuple && Array.isArray(tuple[13]) && tuple[13].length > 0) {
        const first = tuple[13][0];
        if (Array.isArray(first) && typeof first[0] === "string" && first[0].trim()) return true;
        if (first && typeof first === "object" && typeof first.en === "string" && first.en.trim()) {
          return true;
        }
      }
      return false;
    }
    if (field === "eg_zh") {
      if (typeof entry.eg_zh === "string" && entry.eg_zh.trim()) return true;
      if (tuple && Array.isArray(tuple[13]) && tuple[13].length > 0) {
        const first = tuple[13][0];
        if (Array.isArray(first) && typeof first[1] === "string" && first[1].trim()) return true;
        if (first && typeof first === "object" && typeof first.zh === "string" && first.zh.trim()) {
          return true;
        }
      }
      return false;
    }
    return false;
  }
  function mergeBaseEntryWithOverlay(baseEntry, overlay) {
    let merged = false;
    const next = { ...baseEntry };
    const nextTuple = Array.isArray(baseEntry.tuple) ? [...baseEntry.tuple] : null;
    const ensureTupleLen = (len) => {
      if (!nextTuple) return;
      while (nextTuple.length < len) nextTuple.push("");
    };
    if (!hasBaseField(baseEntry, "p_us") && overlay.p_us) {
      next.p_us = overlay.p_us;
      if (nextTuple) {
        ensureTupleLen(1);
        if (!nextTuple[0]) nextTuple[0] = overlay.p_us;
      }
      merged = true;
    }
    if (!hasBaseField(baseEntry, "p_uk") && overlay.p_uk) {
      next.p_uk = overlay.p_uk;
      merged = true;
    }
    if (!hasBaseField(baseEntry, "t") && overlay.t) {
      next.t = overlay.t;
      if (nextTuple) {
        ensureTupleLen(2);
        if (!nextTuple[1]) nextTuple[1] = overlay.t;
      }
      merged = true;
    }
    if (!hasBaseField(baseEntry, "d") && overlay.d) {
      next.d = overlay.d;
      if (nextTuple) {
        ensureTupleLen(3);
        if (!nextTuple[2]) nextTuple[2] = overlay.d;
      }
      merged = true;
    }
    if (!hasBaseField(baseEntry, "pos") && overlay.pos) {
      next.pos = overlay.pos;
      if (nextTuple) {
        ensureTupleLen(4);
        if (!nextTuple[3]) nextTuple[3] = overlay.pos;
      }
      merged = true;
    }
    if (!hasBaseField(baseEntry, "etym") && overlay.etym) {
      next.etym = overlay.etym;
      if (nextTuple) {
        ensureTupleLen(13);
        const summary = overlay.etym.summary || (Array.isArray(overlay.etym.parts) ? overlay.etym.parts.map((p) => p.text).join(" + ") : "");
        if (summary && !nextTuple[10]) nextTuple[10] = summary;
        if (overlay.etym.mnemonic && !nextTuple[11]) nextTuple[11] = overlay.etym.mnemonic;
        if (Array.isArray(overlay.etym.cognates) && overlay.etym.cognates.length > 0 && (!Array.isArray(nextTuple[12]) || nextTuple[12].length === 0)) {
          nextTuple[12] = overlay.etym.cognates.map((c) => [c.word, c.gloss || ""]);
        }
      }
      merged = true;
    }
    if (!hasBaseField(baseEntry, "eg") && overlay.eg) {
      next.eg = overlay.eg;
      if (overlay.eg_zh) next.eg_zh = overlay.eg_zh;
      if (nextTuple) {
        ensureTupleLen(14);
        if (!Array.isArray(nextTuple[13]) || nextTuple[13].length === 0) {
          nextTuple[13] = [[overlay.eg, overlay.eg_zh || ""]];
        }
      }
      merged = true;
    } else if (!hasBaseField(baseEntry, "eg_zh") && overlay.eg_zh) {
      next.eg_zh = overlay.eg_zh;
      if (nextTuple && Array.isArray(nextTuple[13]) && nextTuple[13].length > 0) {
        const first = nextTuple[13][0];
        if (Array.isArray(first) && !first[1]) {
          nextTuple[13] = [[first[0], overlay.eg_zh], ...nextTuple[13].slice(1)];
        }
      }
      merged = true;
    }
    if (nextTuple && merged) {
      next.tuple = nextTuple;
    }
    return { entry: merged ? next : baseEntry, merged };
  }
  function overlayRecordToDictWordRecord(overlay) {
    const etymSummary = overlay.etym?.summary || (Array.isArray(overlay.etym?.parts) ? overlay.etym.parts.map((p) => p.text).join(" + ") : "");
    const etymMnemonic = overlay.etym?.mnemonic || "";
    const cognates = Array.isArray(overlay.etym?.cognates) ? overlay.etym.cognates.map((c) => [c.word, c.gloss || ""]) : [];
    const examples = overlay.eg ? [[overlay.eg, overlay.eg_zh || ""]] : [];
    return {
      word: overlay.word,
      sw: overlay.sw || stripWordKey(overlay.word),
      p_us: overlay.p_us || overlay.p_uk || "",
      p_uk: overlay.p_uk || overlay.p_us || "",
      t: overlay.t || "",
      d: overlay.d || "",
      pos: overlay.pos || "",
      collins: 0,
      oxford: 0,
      tag: "",
      bnc: 0,
      frq: 0,
      ex: "",
      ...overlay.etym ? { etym: overlay.etym } : {},
      ...overlay.eg ? { eg: overlay.eg } : {},
      ...overlay.eg_zh ? { eg_zh: overlay.eg_zh } : {},
      tuple: [
        overlay.p_us || overlay.p_uk || "",
        overlay.t || "",
        overlay.d || "",
        overlay.pos || "",
        "",
        0,
        0,
        0,
        0,
        "",
        etymSummary,
        etymMnemonic,
        cognates,
        examples
      ]
    };
  }
  async function getDictUserOverlay(word, dbName = LUMINA_DB_NAME) {
    const key = String(word || "").trim().toLowerCase();
    if (!key) return null;
    try {
      const db = await openLuminaDb(dbName);
      const tx = db.transaction(STORE_DICT_USER_OVERLAY, "readonly");
      const rec = await idbReq(tx.objectStore(STORE_DICT_USER_OVERLAY).get(key));
      return rec || null;
    } catch {
      return null;
    }
  }
  async function listDictUserOverlays(options) {
    const dbName = options?.dbName || LUMINA_DB_NAME;
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_DICT_USER_OVERLAY, "readonly");
    const rows = await idbReq(tx.objectStore(STORE_DICT_USER_OVERLAY).getAll());
    rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (options?.limit && options.limit > 0) {
      return rows.slice(0, options.limit);
    }
    return rows;
  }
  async function countDictUserOverlays(dbName = LUMINA_DB_NAME) {
    try {
      const db = await openLuminaDb(dbName);
      const tx = db.transaction(STORE_DICT_USER_OVERLAY, "readonly");
      return await idbReq(tx.objectStore(STORE_DICT_USER_OVERLAY).count());
    } catch {
      return 0;
    }
  }
  async function deleteDictUserOverlay(word, dbName = LUMINA_DB_NAME) {
    const key = String(word || "").trim().toLowerCase();
    if (!key) return;
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_DICT_USER_OVERLAY, "readwrite");
    tx.objectStore(STORE_DICT_USER_OVERLAY).delete(key);
    await waitTx(tx);
  }
  async function clearDictUserOverlay(dbName = LUMINA_DB_NAME) {
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_DICT_USER_OVERLAY, "readwrite");
    tx.objectStore(STORE_DICT_USER_OVERLAY).clear();
    await waitTx(tx);
  }
  async function upsertDictUserOverlay(candidate, options) {
    if (options?.enabled === false) {
      return { written: false, reason: "disabled" };
    }
    const validated = validateOverlayCandidate(candidate);
    if (!validated.ok || !validated.normalizedWord || !validated.source || !validated.cleaned) {
      return { written: false, reason: validated.reason || "invalid" };
    }
    const dbName = options?.dbName || LUMINA_DB_NAME;
    const { normalizedWord, source, cleaned } = validated;
    const baseHit = await lookupDictWord(normalizedWord, {
      dbName,
      loadShard: options?.loadShard,
      includeOverlay: false
    });
    const now = Date.now();
    const modelStr = sanitizeOverlayString(candidate.model, 64) || void 0;
    if (baseHit) {
      const canonicalWord = baseHit.canonicalWord;
      const existing2 = await getDictUserOverlay(canonicalWord, dbName);
      const base = baseHit.entry;
      const patch2 = {};
      if (!hasBaseField(base, "p_us") && !existing2?.p_us && cleaned.p_us) patch2.p_us = cleaned.p_us;
      if (!hasBaseField(base, "p_uk") && !existing2?.p_uk && cleaned.p_uk) patch2.p_uk = cleaned.p_uk;
      if (!hasBaseField(base, "etym") && !existing2?.etym && cleaned.etym) patch2.etym = cleaned.etym;
      if (!hasBaseField(base, "eg") && !existing2?.eg && cleaned.eg) patch2.eg = cleaned.eg;
      if (!hasBaseField(base, "eg_zh") && !existing2?.eg_zh && cleaned.eg_zh) patch2.eg_zh = cleaned.eg_zh;
      if (!hasBaseField(base, "t") && !existing2?.t && cleaned.t) patch2.t = cleaned.t;
      if (!hasBaseField(base, "d") && !existing2?.d && cleaned.d) patch2.d = cleaned.d;
      if (!hasBaseField(base, "pos") && !existing2?.pos && cleaned.pos) patch2.pos = cleaned.pos;
      if (Object.keys(patch2).length === 0) {
        return { written: false, reason: "already_complete", canonicalWord, kind: "enrich" };
      }
      const nextRecord = {
        ...existing2 || {
          word: canonicalWord,
          sw: stripWordKey(canonicalWord),
          kind: "enrich",
          source,
          createdAt: now
        },
        ...patch2,
        word: canonicalWord,
        sw: stripWordKey(canonicalWord),
        kind: "enrich",
        source: existing2?.source || source,
        model: existing2?.model || modelStr,
        updatedAt: now
      };
      const db2 = await openLuminaDb(dbName);
      const tx2 = db2.transaction(STORE_DICT_USER_OVERLAY, "readwrite");
      tx2.objectStore(STORE_DICT_USER_OVERLAY).put(nextRecord);
      await waitTx(tx2);
      return { written: true, canonicalWord, kind: "enrich", record: nextRecord };
    }
    let targetWord = normalizedWord;
    let existing = await getDictUserOverlay(normalizedWord, dbName);
    if (!existing) {
      const candidates = generateLemmaCandidates(normalizedWord);
      for (let i = 1; i < candidates.length; i++) {
        const candRec = await getDictUserOverlay(candidates[i], dbName);
        if (candRec) {
          targetWord = candRec.word;
          existing = candRec;
          break;
        }
      }
    }
    if (!existing) {
      if (!cleaned.t) {
        return { written: false, reason: "missing_translation_for_new_word", canonicalWord: targetWord };
      }
      const newRecord = {
        word: targetWord,
        sw: stripWordKey(targetWord),
        kind: "new",
        source,
        ...modelStr ? { model: modelStr } : {},
        t: cleaned.t,
        ...cleaned.d ? { d: cleaned.d } : {},
        ...cleaned.pos ? { pos: cleaned.pos } : {},
        ...cleaned.p_us ? { p_us: cleaned.p_us } : {},
        ...cleaned.p_uk ? { p_uk: cleaned.p_uk } : {},
        ...cleaned.etym ? { etym: cleaned.etym } : {},
        ...cleaned.eg ? { eg: cleaned.eg } : {},
        ...cleaned.eg_zh ? { eg_zh: cleaned.eg_zh } : {},
        createdAt: now,
        updatedAt: now
      };
      const db2 = await openLuminaDb(dbName);
      const tx2 = db2.transaction(STORE_DICT_USER_OVERLAY, "readwrite");
      tx2.objectStore(STORE_DICT_USER_OVERLAY).put(newRecord);
      await waitTx(tx2);
      return { written: true, canonicalWord: targetWord, kind: "new", record: newRecord };
    }
    const patch = {};
    if (!existing.t && cleaned.t) patch.t = cleaned.t;
    if (!existing.d && cleaned.d) patch.d = cleaned.d;
    if (!existing.pos && cleaned.pos) patch.pos = cleaned.pos;
    if (!existing.p_us && cleaned.p_us) patch.p_us = cleaned.p_us;
    if (!existing.p_uk && cleaned.p_uk) patch.p_uk = cleaned.p_uk;
    if (!existing.etym && cleaned.etym) patch.etym = cleaned.etym;
    if (!existing.eg && cleaned.eg) patch.eg = cleaned.eg;
    if (!existing.eg_zh && cleaned.eg_zh) patch.eg_zh = cleaned.eg_zh;
    if (Object.keys(patch).length === 0) {
      return { written: false, reason: "already_complete", canonicalWord: targetWord, kind: existing.kind };
    }
    const updatedRecord = {
      ...existing,
      ...patch,
      updatedAt: now
    };
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_DICT_USER_OVERLAY, "readwrite");
    tx.objectStore(STORE_DICT_USER_OVERLAY).put(updatedRecord);
    await waitTx(tx);
    return { written: true, canonicalWord: targetWord, kind: existing.kind, record: updatedRecord };
  }
  async function applyOverlayToBaseHit(baseHit, dbName) {
    const overlay = await getDictUserOverlay(baseHit.canonicalWord, dbName);
    if (!overlay) return baseHit;
    const { entry, merged } = mergeBaseEntryWithOverlay(baseHit.entry, overlay);
    if (!merged) return baseHit;
    return {
      ...baseHit,
      entry,
      fromOverlay: true,
      overlayKind: overlay.kind,
      overlaySource: overlay.source
    };
  }
  async function lookupDictWord(rawWord, options) {
    const lower = String(rawWord || "").trim().toLowerCase();
    if (!lower) return null;
    const dbName = options?.dbName || LUMINA_DB_NAME;
    const includeOverlay = options?.includeOverlay === true;
    let baseHit = null;
    let idbCheckedReady = false;
    try {
      const db = await openLuminaDb(dbName);
      const hydrationStatus = await getMeta("dict_hydration_status", dbName);
      if (hydrationStatus === "ready") {
        idbCheckedReady = true;
        const directTx = db.transaction([STORE_DICT_WORDS, STORE_DICT_LEMMAS], "readonly");
        const wordStore = directTx.objectStore(STORE_DICT_WORDS);
        const lemmaStore = directTx.objectStore(STORE_DICT_LEMMAS);
        const exact = await idbReq(wordStore.get(lower));
        if (exact) {
          baseHit = { entry: exact, canonicalWord: exact.word, matchedViaLemma: false, source: "idb" };
        }
        if (!baseHit) {
          const lemmaRow = await idbReq(lemmaStore.get(lower));
          if (lemmaRow?.canonical) {
            const canonicalRec = await idbReq(wordStore.get(lemmaRow.canonical));
            if (canonicalRec) {
              baseHit = { entry: canonicalRec, canonicalWord: canonicalRec.word, matchedViaLemma: true, source: "idb" };
            }
          }
        }
        if (!baseHit) {
          const candidates = generateLemmaCandidates(lower);
          for (let i = 1; i < candidates.length; i++) {
            const cand = candidates[i];
            const rec = await idbReq(wordStore.get(cand));
            if (rec) {
              baseHit = { entry: rec, canonicalWord: rec.word, matchedViaLemma: true, source: "idb" };
              break;
            }
          }
        }
        if (!baseHit) {
          const sw = stripWordKey(lower);
          if (sw && sw !== lower) {
            const swRec = await idbReq(wordStore.index("sw").get(sw));
            if (swRec) {
              baseHit = { entry: swRec, canonicalWord: swRec.word, matchedViaLemma: swRec.word !== lower, source: "idb" };
            }
          }
        }
      }
    } catch {
    }
    if (!baseHit && !idbCheckedReady && options?.loadShard) {
      const shardKey = getShardKeyForWord(lower);
      let shard = shardMemoryCache.get(shardKey) || null;
      if (!shard) {
        shard = await options.loadShard(shardKey);
        if (shard) {
          shardMemoryCache.set(shardKey, shard);
        }
      }
      if (shard) {
        if (shard.words[lower]) {
          baseHit = {
            entry: normalizeDictTupleOrObject(lower, shard.words[lower]),
            canonicalWord: lower,
            matchedViaLemma: false,
            source: "shard"
          };
        }
        if (!baseHit) {
          const expandedLemmas = getExpandedShardLemmas(shard);
          const lemmaTarget = expandedLemmas[lower];
          if (lemmaTarget) {
            const targetShardKey = getShardKeyForWord(lemmaTarget);
            let targetShard = shard;
            if (targetShardKey !== shardKey) {
              targetShard = shardMemoryCache.get(targetShardKey) || await options.loadShard(targetShardKey) || shard;
              if (targetShard) shardMemoryCache.set(targetShardKey, targetShard);
            }
            if (targetShard?.words[lemmaTarget]) {
              baseHit = {
                entry: normalizeDictTupleOrObject(lemmaTarget, targetShard.words[lemmaTarget]),
                canonicalWord: lemmaTarget,
                matchedViaLemma: true,
                source: "shard"
              };
            }
          }
        }
        if (!baseHit) {
          const candidates = generateLemmaCandidates(lower);
          for (let i = 1; i < candidates.length; i++) {
            const cand = candidates[i];
            if (shard.words[cand]) {
              baseHit = {
                entry: normalizeDictTupleOrObject(cand, shard.words[cand]),
                canonicalWord: cand,
                matchedViaLemma: true,
                source: "shard"
              };
              break;
            }
          }
        }
      }
    }
    if (baseHit) {
      return includeOverlay ? applyOverlayToBaseHit(baseHit, dbName) : baseHit;
    }
    if (includeOverlay) {
      const directOverlay = await getDictUserOverlay(lower, dbName);
      if (directOverlay && directOverlay.kind === "new") {
        return {
          entry: overlayRecordToDictWordRecord(directOverlay),
          canonicalWord: directOverlay.word,
          matchedViaLemma: false,
          source: "overlay",
          fromOverlay: true,
          overlayKind: directOverlay.kind,
          overlaySource: directOverlay.source
        };
      }
      const candidates = generateLemmaCandidates(lower);
      for (let i = 1; i < candidates.length; i++) {
        const candOverlay = await getDictUserOverlay(candidates[i], dbName);
        if (candOverlay && candOverlay.kind === "new") {
          return {
            entry: overlayRecordToDictWordRecord(candOverlay),
            canonicalWord: candOverlay.word,
            matchedViaLemma: true,
            source: "overlay",
            fromOverlay: true,
            overlayKind: candOverlay.kind,
            overlaySource: candOverlay.source
          };
        }
      }
    }
    return null;
  }
  async function getWordMemory(word, dbName = LUMINA_DB_NAME) {
    const key = String(word || "").trim().toLowerCase();
    if (!key) return null;
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_WORD_MEMORY, "readonly");
    const rec = await idbReq(tx.objectStore(STORE_WORD_MEMORY).get(key));
    return rec || null;
  }
  async function upsertWordMemory(record, dbName = LUMINA_DB_NAME) {
    const key = String(record.word || "").trim().toLowerCase();
    const normalized = {
      ...record,
      word: key,
      isFavorited: record.isFavorited ? 1 : 0,
      updatedAt: record.updatedAt || Date.now()
    };
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_WORD_MEMORY, "readwrite");
    tx.objectStore(STORE_WORD_MEMORY).put(normalized);
    await waitTx(tx);
    return normalized;
  }
  async function getAllWordMemory(dbName = LUMINA_DB_NAME) {
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_WORD_MEMORY, "readonly");
    return await idbReq(tx.objectStore(STORE_WORD_MEMORY).getAll());
  }
  async function getUnmasteredHighlightWords(dbName = LUMINA_DB_NAME) {
    const all = await getAllWordMemory(dbName);
    const words = [];
    for (const item of all) {
      if (item.status !== "mastered" && (item.isFavorited === 1 || item.lookupCount > 0 || item.reps > 0)) {
        words.push(item.word);
      }
    }
    return words;
  }
  async function appendStudyLog(log, dbName = LUMINA_DB_NAME) {
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_STUDY_LOGS, "readwrite");
    tx.objectStore(STORE_STUDY_LOGS).add(log);
    await waitTx(tx);
  }
  async function migrateV1StorageToIdb(storage, dbName = LUMINA_DB_NAME) {
    const alreadyMigrated = await getMeta("v1_migrated", dbName);
    if (alreadyMigrated) {
      const words = await getUnmasteredHighlightWords(dbName);
      return {
        migrated: false,
        alreadyDone: true,
        mergedWordCount: 0,
        highlightCount: words.length,
        customBookCount: 0
      };
    }
    const raw = await storage.get([
      "luminaVocab",
      "luminaExtBookProgress",
      "luminaExtCustomBooks",
      "luminaExtVocabPrefs",
      "luminaExtStudyStats"
    ]);
    const now = Date.now();
    const mergedMap = /* @__PURE__ */ new Map();
    const existing = await getAllWordMemory(dbName);
    for (const rec of existing) {
      mergedMap.set(rec.word, rec);
    }
    const rawVocab = Array.isArray(raw.luminaVocab) ? raw.luminaVocab : [];
    for (const entry of rawVocab) {
      const word = String(entry?.word || "").trim().toLowerCase();
      if (!word) continue;
      const status = entry.status === "mastered" || entry.status === "learning" ? entry.status : "new";
      const card = normalizeFsrsCard(
        {
          status,
          reviewCount: Number(entry.reviewCount || 0),
          nextReviewAt: Number(entry.nextReviewAt || now),
          updatedAt: Number(entry.updatedAt || now)
        },
        now
      );
      const candidate = {
        word,
        displayWord: String(entry.word || word).trim(),
        translation: typeof entry.translation === "string" ? entry.translation : "",
        phoneticUs: typeof entry.phoneticUs === "string" ? entry.phoneticUs : "",
        phoneticUk: typeof entry.phoneticUk === "string" ? entry.phoneticUk : "",
        contextSentence: typeof entry.contextSentence === "string" ? entry.contextSentence : "",
        contextSentenceZh: typeof entry.contextSentenceZh === "string" ? entry.contextSentenceZh : "",
        sourceTitle: typeof entry.sourceTitle === "string" ? entry.sourceTitle : "",
        sourceUrl: typeof entry.sourceUrl === "string" ? entry.sourceUrl : "",
        sourceDomain: typeof entry.sourceDomain === "string" ? entry.sourceDomain : "",
        etymologySummary: typeof entry.etymologySummary === "string" ? entry.etymologySummary : "",
        etymologyMnemonic: typeof entry.etymologyMnemonic === "string" ? entry.etymologyMnemonic : "",
        tags: Array.isArray(entry.tags) ? entry.tags.map(String) : [],
        status,
        stability: card.stability,
        difficulty: card.difficulty,
        reps: card.reps,
        lapses: card.lapses,
        state: card.state,
        lastReviewAt: card.lastReviewAt,
        nextReviewAt: card.nextReviewAt,
        reviewCount: card.reps,
        lookupCount: Math.max(1, Number(entry.lookupCount || 1)),
        isFavorited: 1,
        createdAt: Number(entry.createdAt || now),
        updatedAt: Number(entry.updatedAt || now)
      };
      const prev = mergedMap.get(word);
      mergedMap.set(word, prev ? mergeMemorySnapshots(prev, candidate) : candidate);
    }
    const rawProgress = raw.luminaExtBookProgress && typeof raw.luminaExtBookProgress === "object" ? raw.luminaExtBookProgress : {};
    const ingestBookProgressRecord = (wordKey, prog) => {
      const word = String(wordKey || "").trim().toLowerCase();
      if (!word) return;
      const status = prog.status === "mastered" || prog.status === "learning" ? prog.status : "new";
      const card = normalizeFsrsCard(
        {
          status,
          stability: typeof prog.stability === "number" ? prog.stability : void 0,
          difficulty: typeof prog.difficulty === "number" ? prog.difficulty : void 0,
          reps: typeof prog.reps === "number" ? prog.reps : Number(prog.reviewCount || 0),
          lapses: typeof prog.lapses === "number" ? prog.lapses : 0,
          nextReviewAt: Number(prog.nextReviewAt || now),
          updatedAt: Number(prog.updatedAt || now)
        },
        now
      );
      const candidate = {
        word,
        status,
        stability: card.stability,
        difficulty: card.difficulty,
        reps: card.reps,
        lapses: card.lapses,
        state: card.state,
        lastReviewAt: card.lastReviewAt,
        nextReviewAt: card.nextReviewAt,
        reviewCount: card.reps,
        lookupCount: Number(prog.lookupCount || 0),
        isFavorited: 0,
        createdAt: Number(prog.createdAt || now),
        updatedAt: Number(prog.updatedAt || now)
      };
      const prev = mergedMap.get(word);
      if (prev) {
        const merged = mergeMemorySnapshots(prev, candidate);
        mergedMap.set(word, {
          ...candidate,
          ...prev,
          ...merged,
          isFavorited: prev.isFavorited || candidate.isFavorited ? 1 : 0
        });
      } else {
        mergedMap.set(word, candidate);
      }
    };
    for (const [k, val] of Object.entries(rawProgress)) {
      if (!val || typeof val !== "object") continue;
      if ("status" in val || "reviewCount" in val || "nextReviewAt" in val) {
        ingestBookProgressRecord(k, val);
      } else {
        for (const [wKey, wProg] of Object.entries(val)) {
          if (wProg && typeof wProg === "object") {
            ingestBookProgressRecord(wKey, wProg);
          }
        }
      }
    }
    const db = await openLuminaDb(dbName);
    const allMerged = Array.from(mergedMap.values());
    await putRecordsInBatches(db, STORE_WORD_MEMORY, allMerged, 2e3);
    let customBookCount = 0;
    const rawCustomBooks = Array.isArray(raw.luminaExtCustomBooks) ? raw.luminaExtCustomBooks : [];
    if (rawCustomBooks.length > 0) {
      const customMetas = [];
      const customItems = [];
      for (let i = 0; i < rawCustomBooks.length; i++) {
        const b = rawCustomBooks[i];
        const bookId = String(b.id || `custom_${i}`);
        const words = Array.isArray(b.words) ? b.words : [];
        customMetas.push({
          id: bookId,
          name: String(b.name || "自定义词书"),
          category: "custom",
          sortOrder: 100 + i,
          wordCount: words.length,
          description: String(b.description || ""),
          isCustom: true,
          createdAt: Number(b.createdAt || now),
          updatedAt: Number(b.updatedAt || now)
        });
        words.forEach((w, seq) => {
          const word = typeof w === "string" ? w.trim().toLowerCase() : String(w?.word || "").trim().toLowerCase();
          if (word) {
            customItems.push({
              bookId,
              seq,
              word,
              chapter: typeof w === "object" && w ? String(w.chapter || "") : ""
            });
          }
        });
        customBookCount++;
      }
      await putRecordsInBatches(db, STORE_WORDBOOKS_META, customMetas, 500);
      await putRecordsInBatches(db, STORE_WORDBOOK_ITEMS, customItems, 2e3);
    }
    if (raw.luminaExtVocabPrefs) {
      await setMeta("v1_vocab_prefs_backup", raw.luminaExtVocabPrefs, dbName);
    }
    if (raw.luminaExtStudyStats) {
      await setMeta("v1_study_stats_backup", raw.luminaExtStudyStats, dbName);
    }
    const highlightWords = allMerged.filter((m) => m.status !== "mastered" && (m.isFavorited === 1 || m.lookupCount > 0 || m.reps > 0)).map((m) => m.word);
    await storage.set({
      luminaHighlightSet: highlightWords,
      luminaV2MigrationBackupKept: true
    });
    await setMeta("v1_migrated", true, dbName);
    await setMeta("v1_migrated_at", now, dbName);
    return {
      migrated: true,
      alreadyDone: false,
      mergedWordCount: allMerged.length,
      highlightCount: highlightWords.length,
      customBookCount
    };
  }
  async function saveReaderDocument(doc, dbName = LUMINA_DB_NAME) {
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_DOCUMENTS, "readwrite");
    tx.objectStore(STORE_DOCUMENTS).put({
      ...doc,
      updatedAt: doc.updatedAt || Date.now()
    });
    await waitTx(tx);
  }
  async function getReaderDocument(docId, dbName = LUMINA_DB_NAME) {
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_DOCUMENTS, "readonly");
    const rec = await idbReq(tx.objectStore(STORE_DOCUMENTS).get(docId));
    return rec || null;
  }
  async function listReaderDocuments(limit = 20, dbName = LUMINA_DB_NAME) {
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_DOCUMENTS, "readonly");
    const all = await idbReq(tx.objectStore(STORE_DOCUMENTS).getAll());
    return all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, limit);
  }
  async function deleteReaderDocument(docId, dbName = LUMINA_DB_NAME) {
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_DOCUMENTS, "readwrite");
    tx.objectStore(STORE_DOCUMENTS).delete(docId);
    await waitTx(tx);
  }
  async function getCachedTtsAudio(cacheKey, dbName = LUMINA_DB_NAME) {
    try {
      const db = await openLuminaDb(dbName);
      const tx = db.transaction(STORE_TTS_AUDIO_CACHE, "readwrite");
      const store = tx.objectStore(STORE_TTS_AUDIO_CACHE);
      const rec = await idbReq(store.get(cacheKey));
      if (!rec) return null;
      const updated = { ...rec, lastAccessedAt: Date.now() };
      store.put(updated);
      await waitTx(tx);
      return updated;
    } catch {
      return null;
    }
  }
  async function putCachedTtsAudio(record, options) {
    const dbName = options?.dbName || LUMINA_DB_NAME;
    const maxEntries = options?.maxEntries ?? MAX_TTS_CACHE_ENTRIES;
    const maxBytes = options?.maxBytes ?? MAX_TTS_CACHE_BYTES;
    const now = Date.now();
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_TTS_AUDIO_CACHE, "readwrite");
    const store = tx.objectStore(STORE_TTS_AUDIO_CACHE);
    store.put({
      ...record,
      createdAt: now,
      lastAccessedAt: now
    });
    const all = await idbReq(store.getAll());
    all.sort((a, b) => (a.lastAccessedAt || 0) - (b.lastAccessedAt || 0));
    let totalBytes = all.reduce((sum, item) => sum + (item.byteSize || 0), 0);
    let totalEntries = all.length;
    let evictedCount = 0;
    for (const item of all) {
      if (totalEntries <= maxEntries && totalBytes <= maxBytes) break;
      if (item.cacheKey === record.cacheKey) continue;
      store.delete(item.cacheKey);
      totalEntries -= 1;
      totalBytes -= item.byteSize || 0;
      evictedCount += 1;
    }
    await waitTx(tx);
    return { evictedCount, totalEntries, totalBytes };
  }
  async function getStorageOverview(dbName = LUMINA_DB_NAME) {
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(
      [
        STORE_DICT_WORDS,
        STORE_DICT_LEMMAS,
        STORE_DICT_USER_OVERLAY,
        STORE_WORDBOOK_ITEMS,
        STORE_WORD_MEMORY,
        STORE_DOCUMENTS,
        STORE_TTS_AUDIO_CACHE
      ],
      "readonly"
    );
    const [dictWords, dictLemmas, dictOverlayCount, wordbookItems, wordMemory, documents, ttsAll] = await Promise.all([
      idbReq(tx.objectStore(STORE_DICT_WORDS).count()),
      idbReq(tx.objectStore(STORE_DICT_LEMMAS).count()),
      idbReq(tx.objectStore(STORE_DICT_USER_OVERLAY).count()),
      idbReq(tx.objectStore(STORE_WORDBOOK_ITEMS).count()),
      idbReq(tx.objectStore(STORE_WORD_MEMORY).count()),
      idbReq(tx.objectStore(STORE_DOCUMENTS).count()),
      idbReq(tx.objectStore(STORE_TTS_AUDIO_CACHE).getAll())
    ]);
    const ttsCacheBytes = ttsAll.reduce((s, r) => s + (r.byteSize || 0), 0);
    return {
      dictWords,
      dictLemmas,
      dictOverlayCount,
      wordbookItems,
      wordMemory,
      documents,
      ttsCacheEntries: ttsAll.length,
      ttsCacheBytes
    };
  }

  // src/shared/markdown/index.ts
  var markdown_exports = {};
  __export(markdown_exports, {
    buildTranslatableMathPlan: () => buildTranslatableMathPlan,
    escapeLatexText: () => escapeLatexText,
    isMarkdownFileName: () => isMarkdownFileName,
    looksLikeMarkdownOrMath: () => looksLikeMarkdownOrMath,
    normalizeLatexForKatex: () => normalizeLatexForKatex,
    parseMarkdownBlocks: () => parseMarkdownBlocks,
    protectInlineMarkdown: () => protectInlineMarkdown,
    reassembleTranslatedMath: () => reassembleTranslatedMath,
    restoreInlineMarkdown: () => restoreInlineMarkdown,
    splitMarkdownSentences: () => splitMarkdownSentences,
    tokenizeInlineMarkdown: () => tokenizeInlineMarkdown
  });
  var ABBREVIATIONS = /* @__PURE__ */ new Set([
    "mr",
    "mrs",
    "ms",
    "dr",
    "prof",
    "sr",
    "jr",
    "st",
    "vs",
    "etc",
    "fig",
    "eq",
    "al",
    "no",
    "vol",
    "ch",
    "sec",
    "inc",
    "ltd",
    "co",
    "jan",
    "feb",
    "mar",
    "apr",
    "jun",
    "jul",
    "aug",
    "sep",
    "sept",
    "oct",
    "nov",
    "dec",
    "e.g",
    "i.e",
    "u.s",
    "u.k",
    "a.m",
    "p.m",
    "ph.d",
    "cf",
    "approx",
    "ref"
  ]);
  var MATH_OPERATORS_NO_TRANSLATE = /* @__PURE__ */ new Set([
    "sin",
    "cos",
    "tan",
    "cot",
    "sec",
    "csc",
    "arcsin",
    "arccos",
    "arctan",
    "sinh",
    "cosh",
    "tanh",
    "log",
    "ln",
    "exp",
    "lim",
    "sup",
    "inf",
    "max",
    "min",
    "arg",
    "argmax",
    "argmin",
    "det",
    "dim",
    "gcd",
    "lcm",
    "mod",
    "deg",
    "ker",
    "hom",
    "pr",
    "var",
    "cov",
    "corr",
    "std",
    "mse",
    "mae",
    "rmse",
    "kl",
    "ce",
    "softmax",
    "sigmoid",
    "relu",
    "gelu",
    "tanh",
    "norm",
    "tr",
    "diag",
    "rank",
    "sign",
    "sgn",
    "re",
    "im",
    "const",
    "subject to",
    "s.t.",
    "st",
    "if",
    "else",
    "for",
    "and",
    "or",
    "where",
    "otherwise"
  ]);
  function isMarkdownFileName(fileName) {
    return /\.(md|markdown|mdx|mkd)$/i.test(String(fileName || "").trim());
  }
  function looksLikeMarkdownOrMath(text) {
    const sample = String(text || "").slice(0, 12e3);
    if (/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\begin\{(?:equation|align|aligned|gather|cases)\*?\}/.test(sample)) {
      return true;
    }
    let score = 0;
    if (/^#{1,6}\s+\S/m.test(sample)) score += 2;
    if (/^```/m.test(sample)) score += 2;
    if (/^\|.+\|\s*\n\|\s*:?-{3,}:?\s*\|/m.test(sample)) score += 2;
    if (/\*\*[^*\n]{2,80}\*\*/.test(sample)) score += 1;
    if (/^\s*[-*+]\s+\S/m.test(sample)) score += 1;
    if (/(?:^|[^\w\\])\$(?!\s)([^$\n]{2,120})(?<!\s)\$(?!\d)/.test(sample)) score += 1;
    return score >= 2;
  }
  function normalizeLatexForKatex(rawLatex) {
    const src = String(rawLatex || "").trim();
    if (!src) return "";
    const textCmdRe = /\\(?:text|textbf|textit|textrm|textsf|texttt|mbox|hbox)\s*\{/;
    let out = "";
    let i = 0;
    while (i < src.length) {
      if (src[i] === "\\") {
        const rest = src.slice(i);
        const m = rest.match(textCmdRe);
        if (m && m.index === 0) {
          const openBraceIdx = i + m[0].length - 1;
          let depth = 0;
          let j = openBraceIdx;
          while (j < src.length) {
            if (src[j] === "\\" && j + 1 < src.length) {
              j += 2;
              continue;
            }
            if (src[j] === "{") depth++;
            else if (src[j] === "}") {
              depth--;
              if (depth === 0) {
                j++;
                break;
              }
            }
            j++;
          }
          out += src.slice(i, j);
          i = j;
          continue;
        }
        if (i + 1 < src.length) {
          out += src[i] + src[i + 1];
          i += 2;
          continue;
        }
      }
      const ch = src[i];
      if (ch === "×") out += " \\times ";
      else if (ch === "÷") out += " \\div ";
      else if (ch === "≤") out += " \\le ";
      else if (ch === "≥") out += " \\ge ";
      else if (ch === "≠") out += " \\ne ";
      else if (ch === "±") out += " \\pm ";
      else if (ch === "≈") out += " \\approx ";
      else if (ch === "∞") out += " \\infty ";
      else if (ch === "·") out += " \\cdot ";
      else if (ch === "→") out += " \\to ";
      else if (ch === "←") out += " \\leftarrow ";
      else if (ch === "⇒") out += " \\Rightarrow ";
      else if (ch === "⇔") out += " \\Leftrightarrow ";
      else out += ch;
      i++;
    }
    return out;
  }
  function escapeLatexText(raw) {
    return String(raw || "").replace(/\\/g, "\\textbackslash{}").replace(/([#$%&_{}])/g, "\\$1").replace(/\^/g, "\\textasciicircum{}").replace(/~/g, "\\textasciitilde{}");
  }
  function isTranslatableMathLabel(label) {
    const clean = label.trim();
    if (!clean) return false;
    if (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(clean)) return true;
    const stripped = clean.replace(/[^A-Za-z\s]/g, " ").replace(/\s+/g, " ").trim();
    if (!stripped || stripped.length < 3) return false;
    const words = stripped.split(" ").filter(Boolean);
    if (words.every((w) => w.length <= 4 && w === w.toUpperCase())) return false;
    if (MATH_OPERATORS_NO_TRANSLATE.has(stripped.toLowerCase())) return false;
    return words.some((w) => w.length >= 3 && /[a-z]/.test(w));
  }
  function buildTranslatableMathPlan(latex) {
    const src = String(latex || "").trim();
    if (!src) return null;
    const textCmdRe = /\\(?:text|textbf|textit|textrm|textsf|mbox)\s*\{/;
    let out = "";
    let i = 0;
    const labels = [];
    while (i < src.length) {
      if (src[i] === "\\") {
        const rest = src.slice(i);
        const m = rest.match(textCmdRe);
        if (m && m.index === 0) {
          const prefix = m[0];
          const openBraceIdx = i + prefix.length - 1;
          let depth = 0;
          let j = openBraceIdx;
          while (j < src.length) {
            if (src[j] === "\\" && j + 1 < src.length) {
              j += 2;
              continue;
            }
            if (src[j] === "{") depth++;
            else if (src[j] === "}") {
              depth--;
              if (depth === 0) break;
            }
            j++;
          }
          if (depth === 0 && j < src.length && src[j] === "}") {
            const inner = src.slice(openBraceIdx + 1, j);
            if (isTranslatableMathLabel(inner)) {
              const idx = labels.length;
              labels.push(inner.trim());
              out += `${prefix}__LM${idx}__}`;
            } else {
              out += src.slice(i, j + 1);
            }
            i = j + 1;
            continue;
          }
        }
      }
      out += src[i];
      i++;
    }
    return labels.length > 0 ? { template: out, labels } : null;
  }
  function reassembleTranslatedMath(template, originalLabels, translatedLabels) {
    return template.replace(/__LM(\d+)__/g, (_match, numStr) => {
      const idx = Number(numStr);
      const chosen = translatedLabels[idx]?.trim() || originalLabels[idx] || "";
      return escapeLatexText(chosen);
    });
  }
  function isTableSeparatorLine(line) {
    const trimmed = line.trim();
    if (!trimmed.includes("|") || !trimmed.includes("-")) return null;
    let core = trimmed;
    if (core.startsWith("|")) core = core.slice(1);
    if (core.endsWith("|")) core = core.slice(0, -1);
    const parts = core.split("|").map((c) => c.trim());
    if (parts.length === 0) return null;
    const aligns = [];
    for (const part of parts) {
      if (!/^:?-{2,}:?$/.test(part)) return null;
      const left = part.startsWith(":");
      const right = part.endsWith(":");
      if (left && right) aligns.push("center");
      else if (right) aligns.push("right");
      else aligns.push("left");
    }
    return aligns;
  }
  function splitTableRow(line) {
    let core = line.trim();
    if (core.startsWith("|")) core = core.slice(1);
    if (core.endsWith("|") && !core.endsWith("\\|")) core = core.slice(0, -1);
    const cells = [];
    let cur = "";
    let inCode = false;
    let inMath = false;
    for (let i = 0; i < core.length; i++) {
      const ch = core[i];
      if (ch === "\\" && i + 1 < core.length) {
        if (core[i + 1] === "|") {
          cur += "|";
          i++;
          continue;
        }
        cur += ch + core[i + 1];
        i++;
        continue;
      }
      if (ch === "`") inCode = !inCode;
      else if (ch === "$" && !inCode) inMath = !inMath;
      if (ch === "|" && !inCode && !inMath) {
        cells.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  }
  function joinSoftLines(lines) {
    return lines.reduce((acc, rawLine) => {
      const line = rawLine.trim();
      if (!line) return acc;
      if (!acc) return line;
      if (acc.endsWith("-") && /^[a-z]/.test(line)) return acc.slice(0, -1) + line;
      const cjkJoin = /[\u4e00-\u9fff]$/.test(acc) && /^[\u4e00-\u9fff]/.test(line);
      return cjkJoin ? `${acc}${line}` : `${acc} ${line}`;
    }, "");
  }
  var MATH_ENV_NAMES = "equation|equation\\*|align|align\\*|aligned|gather|gather\\*|multline|multline\\*|cases";
  function isBlockStartLine(lines, idx) {
    const raw = lines[idx] ?? "";
    const trimmed = raw.trim();
    if (!trimmed) return true;
    if (/^#{1,6}\s+/.test(trimmed)) return true;
    if (/^(?:`{3,}|~{3,})/.test(trimmed)) return true;
    if (/^\$\$/.test(trimmed)) return true;
    if (/^\\\[/.test(trimmed)) return true;
    if (new RegExp(`^\\\\begin\\{(?:${MATH_ENV_NAMES})\\}`).test(trimmed)) return true;
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) return true;
    if (/^>\s?/.test(trimmed)) return true;
    if (/^\s*(?:[-*+•]|\d+[.)、])\s+/.test(raw)) return true;
    if (trimmed.includes("|") && idx + 1 < lines.length && isTableSeparatorLine(lines[idx + 1])) return true;
    return false;
  }
  function parseMarkdownBlocks(rawText) {
    let normalized = String(rawText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    if (/^---\n[\s\S]*?\n---(?:\n|$)/.test(normalized)) {
      normalized = normalized.replace(/^---\n[\s\S]*?\n---(?:\n|$)/, "");
    }
    const lines = normalized.split("\n");
    const blocks = [];
    let i = 0;
    while (i < lines.length) {
      const rawLine = lines[i];
      const trimmed = rawLine.trim();
      if (!trimmed) {
        i++;
        continue;
      }
      const fenceMatch = trimmed.match(/^(`{3,}|~{3,})\s*([A-Za-z0-9_+-]*)/);
      if (fenceMatch) {
        const fenceChar = fenceMatch[1][0];
        const fenceLen = fenceMatch[1].length;
        const codeLang = fenceMatch[2] || "";
        const codeLines = [];
        i++;
        while (i < lines.length) {
          const closeMatch = lines[i].trim().match(new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`));
          if (closeMatch) {
            i++;
            break;
          }
          codeLines.push(lines[i]);
          i++;
        }
        blocks.push({
          kind: "code",
          codeLang,
          text: codeLines.join("\n"),
          skipTranslation: true
        });
        continue;
      }
      if (trimmed.startsWith("$$")) {
        const afterOpen = trimmed.slice(2);
        let latex = "";
        const closeIdx = afterOpen.lastIndexOf("$$");
        if (closeIdx >= 0 && afterOpen.slice(closeIdx + 2).trim() === "") {
          latex = afterOpen.slice(0, closeIdx).trim();
          i++;
        } else {
          const mathLines = [];
          if (afterOpen.trim()) mathLines.push(afterOpen);
          i++;
          while (i < lines.length) {
            const t = lines[i].trim();
            if (t.endsWith("$$")) {
              const beforeClose = t.slice(0, -2).trim();
              if (beforeClose) mathLines.push(beforeClose);
              i++;
              break;
            }
            mathLines.push(lines[i]);
            i++;
          }
          latex = mathLines.join("\n").trim();
        }
        if (latex) {
          const plan = buildTranslatableMathPlan(latex);
          blocks.push({
            kind: "math",
            text: latex,
            mathLatex: latex,
            mathTemplate: plan?.template,
            mathLabels: plan?.labels,
            skipTranslation: !plan
          });
        }
        continue;
      }
      if (trimmed.startsWith("\\[")) {
        const afterOpen = trimmed.slice(2);
        let latex = "";
        if (afterOpen.endsWith("\\]")) {
          latex = afterOpen.slice(0, -2).trim();
          i++;
        } else {
          const mathLines = [];
          if (afterOpen.trim()) mathLines.push(afterOpen);
          i++;
          while (i < lines.length) {
            const t = lines[i].trim();
            if (t.endsWith("\\]")) {
              const beforeClose = t.slice(0, -2).trim();
              if (beforeClose) mathLines.push(beforeClose);
              i++;
              break;
            }
            mathLines.push(lines[i]);
            i++;
          }
          latex = mathLines.join("\n").trim();
        }
        if (latex) {
          const plan = buildTranslatableMathPlan(latex);
          blocks.push({
            kind: "math",
            text: latex,
            mathLatex: latex,
            mathTemplate: plan?.template,
            mathLabels: plan?.labels,
            skipTranslation: !plan
          });
        }
        continue;
      }
      const envStart = trimmed.match(new RegExp(`^\\\\begin\\{(${MATH_ENV_NAMES})\\}`));
      if (envStart) {
        const envName = envStart[1];
        const endTag = `\\end{${envName}}`;
        const envLines = [rawLine];
        i++;
        if (!trimmed.includes(endTag)) {
          while (i < lines.length) {
            envLines.push(lines[i]);
            if (lines[i].includes(endTag)) {
              i++;
              break;
            }
            i++;
          }
        }
        const latex = envLines.join("\n").trim();
        const plan = buildTranslatableMathPlan(latex);
        blocks.push({
          kind: "math",
          text: latex,
          mathLatex: latex,
          mathTemplate: plan?.template,
          mathLabels: plan?.labels,
          skipTranslation: !plan
        });
        continue;
      }
      if (/^(?:-\s*){3,}$|^(?:\*\s*){3,}$|^(?:_\s*){3,}$/.test(trimmed)) {
        blocks.push({ kind: "hr", text: "---", skipTranslation: true });
        i++;
        continue;
      }
      const headingMatch = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
      if (headingMatch) {
        blocks.push({
          kind: "heading",
          headingLevel: headingMatch[1].length,
          text: headingMatch[2].trim()
        });
        i++;
        continue;
      }
      if (trimmed.includes("|") && i + 1 < lines.length) {
        const aligns = isTableSeparatorLine(lines[i + 1]);
        if (aligns) {
          const headerCells = splitTableRow(rawLine);
          const colCount = Math.max(headerCells.length, aligns.length);
          const padRow = (row) => {
            const out = row.slice(0, colCount);
            while (out.length < colCount) out.push("");
            return out;
          };
          const tableRows = [padRow(headerCells)];
          i += 2;
          while (i < lines.length) {
            const rowLine = lines[i].trim();
            if (!rowLine || !rowLine.includes("|")) break;
            tableRows.push(padRow(splitTableRow(rowLine)));
            i++;
          }
          blocks.push({
            kind: "table",
            tableRows,
            tableAligns: aligns,
            tableHasHeader: true,
            text: tableRows.map((r) => r.join(" | ")).join("\n")
          });
          continue;
        }
      }
      if (/^>\s?/.test(trimmed)) {
        const qLines = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          const inner = lines[i].replace(/^\s*>\s?/, "").trim();
          if (inner) qLines.push(inner);
          i++;
        }
        const qText = joinSoftLines(qLines);
        if (qText) {
          blocks.push({ kind: "blockquote", text: qText });
        }
        continue;
      }
      const listMatch = rawLine.match(/^(\s*)(?:([-*+•])|(\d+[.)、]))\s+(?:\[([ xX])\]\s+)?(.*)$/);
      if (listMatch) {
        const indentLen = listMatch[1].replace(/\t/g, "  ").length;
        const listDepth = Math.min(3, Math.floor(indentLen / 2));
        const checkState = listMatch[4];
        const listMarker = checkState ? checkState.toLowerCase() === "x" ? "☑" : "☐" : listMatch[3] || "•";
        const itemLines = [listMatch[5].trim()];
        i++;
        while (i < lines.length) {
          const nextRaw = lines[i];
          if (!nextRaw.trim() || isBlockStartLine(lines, i)) break;
          itemLines.push(nextRaw.trim());
          i++;
        }
        const itemText = joinSoftLines(itemLines);
        if (itemText) {
          blocks.push({
            kind: "list-item",
            listMarker,
            listDepth,
            text: itemText
          });
        }
        continue;
      }
      const pLines = [trimmed];
      i++;
      while (i < lines.length && !isBlockStartLine(lines, i)) {
        pLines.push(lines[i].trim());
        i++;
      }
      const pText = joinSoftLines(pLines);
      if (pText) {
        blocks.push({ kind: "paragraph", text: pText });
      }
    }
    return blocks;
  }
  function findProtectedSpans(text) {
    const spans = [];
    const len = text.length;
    let i = 0;
    while (i < len) {
      if (text[i] === "`") {
        let ticks = 1;
        while (i + ticks < len && text[i + ticks] === "`") ticks++;
        const delim = "`".repeat(ticks);
        const end = text.indexOf(delim, i + ticks);
        if (end !== -1) {
          spans.push([i, end + ticks]);
          i = end + ticks;
          continue;
        }
      }
      if (text[i] === "$" && text[i + 1] === "$") {
        const end = text.indexOf("$$", i + 2);
        if (end !== -1) {
          spans.push([i, end + 2]);
          i = end + 2;
          continue;
        }
      }
      if (text[i] === "$" && (i === 0 || text[i - 1] !== "\\") && text[i + 1] !== "$") {
        let j = i + 1;
        while (j < len) {
          if (text[j] === "\\") {
            j += 2;
            continue;
          }
          if (text[j] === "$") break;
          j++;
        }
        if (j < len && text[j] === "$" && j > i + 1) {
          spans.push([i, j + 1]);
          i = j + 1;
          continue;
        }
      }
      if (text[i] === "\\" && (text[i + 1] === "(" || text[i + 1] === "[")) {
        const close = text[i + 1] === "(" ? "\\)" : "\\]";
        const end = text.indexOf(close, i + 2);
        if (end !== -1) {
          spans.push([i, end + 2]);
          i = end + 2;
          continue;
        }
      }
      if (text[i] === "[") {
        const closeBracket = text.indexOf("](", i + 1);
        if (closeBracket !== -1) {
          const closeParen = text.indexOf(")", closeBracket + 2);
          if (closeParen !== -1 && closeParen - closeBracket < 300) {
            spans.push([i, closeParen + 1]);
            i = closeParen + 1;
            continue;
          }
        }
      }
      i++;
    }
    return spans;
  }
  function isInsideSpan(pos, spans) {
    for (const [s, e] of spans) {
      if (pos >= s && pos < e) return true;
      if (s > pos) break;
    }
    return false;
  }
  function splitMarkdownSentences(paragraphText) {
    const clean = String(paragraphText || "").replace(/\s+/g, " ").trim();
    if (!clean) return [];
    if (clean.length <= 24) return [clean];
    const spans = findProtectedSpans(clean);
    const results = [];
    let start = 0;
    const len = clean.length;
    for (let i = 0; i < len; i++) {
      if (isInsideSpan(i, spans)) continue;
      const ch = clean[i];
      const isCjkEnd = ch === "。" || ch === "！" || ch === "？" || ch === "；";
      const isAsciiEnd = ch === "." || ch === "!" || ch === "?";
      if (!isCjkEnd && !isAsciiEnd) continue;
      let end = i + 1;
      while (end < len && !isInsideSpan(end, spans) && /[.!?。！？"'”’）)\]】》*]/.test(clean[end])) {
        end++;
      }
      if (isAsciiEnd) {
        if (ch === "." && i > 0 && i + 1 < len && /\d/.test(clean[i - 1]) && /\d/.test(clean[i + 1])) {
          continue;
        }
        if (end < len && !/\s/.test(clean[end])) {
          continue;
        }
        if (ch === ".") {
          const before = clean.slice(start, i);
          const tokenMatch = before.match(/([A-Za-z]+(?:\.[A-Za-z]+)*)$/);
          if (tokenMatch) {
            const token = tokenMatch[1].toLowerCase();
            if (ABBREVIATIONS.has(token) || token.length === 1 && /^[a-z]$/.test(token)) {
              continue;
            }
          }
        }
      }
      const piece = clean.slice(start, end).trim();
      if (piece) {
        if (piece.length < 4 && results.length > 0) {
          results[results.length - 1] = `${results[results.length - 1]} ${piece}`;
        } else {
          results.push(piece);
        }
      }
      start = end;
      while (start < len && /\s/.test(clean[start])) start++;
      i = start - 1;
    }
    if (start < len) {
      const tail = clean.slice(start).trim();
      if (tail) {
        if (tail.length < 4 && results.length > 0) {
          results[results.length - 1] = `${results[results.length - 1]} ${tail}`;
        } else {
          results.push(tail);
        }
      }
    }
    return results.length > 0 ? results : [clean];
  }
  function protectInlineMarkdown(text) {
    const src = String(text || "");
    const placeholders = [];
    let out = "";
    let i = 0;
    while (i < src.length) {
      if (src[i] === "`") {
        let ticks = 1;
        while (i + ticks < src.length && src[i + ticks] === "`") ticks++;
        const delim = "`".repeat(ticks);
        const end = src.indexOf(delim, i + ticks);
        if (end !== -1) {
          const original = src.slice(i, end + ticks);
          const token = `[[C${placeholders.length}]]`;
          placeholders.push({ token, original });
          out += token;
          i = end + ticks;
          continue;
        }
      }
      if (src[i] === "$" && src[i + 1] === "$") {
        const end = src.indexOf("$$", i + 2);
        if (end !== -1) {
          const original = src.slice(i, end + 2);
          const token = `[[M${placeholders.length}]]`;
          placeholders.push({ token, original });
          out += token;
          i = end + 2;
          continue;
        }
      }
      if (src[i] === "$" && (i === 0 || src[i - 1] !== "\\") && src[i + 1] !== "$" && src[i + 1] !== " " && src[i + 1] !== void 0) {
        let j = i + 1;
        while (j < src.length) {
          if (src[j] === "\\") {
            j += 2;
            continue;
          }
          if (src[j] === "$") break;
          j++;
        }
        if (j < src.length && src[j] === "$" && j > i + 1 && src[j - 1] !== " ") {
          const inner = src.slice(i + 1, j);
          const looksLikeCurrencyRange = /^\d+(?:[.,]\d+)?\s+[a-zA-Z]/.test(inner);
          if (!looksLikeCurrencyRange) {
            const original = src.slice(i, j + 1);
            const token = `[[M${placeholders.length}]]`;
            placeholders.push({ token, original });
            out += token;
            i = j + 1;
            continue;
          }
        }
      }
      if (src[i] === "\\" && (src[i + 1] === "(" || src[i + 1] === "[")) {
        const close = src[i + 1] === "(" ? "\\)" : "\\]";
        const end = src.indexOf(close, i + 2);
        if (end !== -1) {
          const original = src.slice(i, end + 2);
          const token = `[[M${placeholders.length}]]`;
          placeholders.push({ token, original });
          out += token;
          i = end + 2;
          continue;
        }
      }
      out += src[i];
      i++;
    }
    const stripped = out.replace(/\[\[[MC]\d+\]\]/g, "").replace(/[\s.,;:!?()[\]{}\-–—*/+=|<>]/g, "");
    return {
      protectedText: out,
      placeholders,
      isPureProtected: placeholders.length > 0 && stripped.length === 0
    };
  }
  function restoreInlineMarkdown(translated, placeholders) {
    if (!placeholders.length) return translated;
    return String(translated || "").replace(
      /(?:\[\s*\[|【\s*【?)\s*([MC])\s*(\d+)\s*(?:\]\s*\]|】\s*】?)/gi,
      (match, _kind, idxStr) => {
        const idx = Number(idxStr);
        return placeholders[idx] ? placeholders[idx].original : match;
      }
    );
  }
  function isSafeLinkHref(rawHref) {
    const trimmed = String(rawHref || "").trim();
    if (!trimmed) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "mailto:") {
        return parsed.toString();
      }
      return null;
    } catch {
      return null;
    }
  }
  function tokenizeInlineMarkdown(text, depth = 0) {
    const src = String(text || "");
    if (!src) return [];
    if (depth > 4) return [{ type: "text", text: src }];
    const tokens = [];
    let buf = "";
    let i = 0;
    const flushBuf = () => {
      if (buf) {
        tokens.push({ type: "text", text: buf });
        buf = "";
      }
    };
    while (i < src.length) {
      if (src[i] === "\\" && i + 1 < src.length && /[*_`~$[\]\\]/.test(src[i + 1])) {
        buf += src[i + 1];
        i += 2;
        continue;
      }
      if (src[i] === "`") {
        let ticks = 1;
        while (i + ticks < src.length && src[i + ticks] === "`") ticks++;
        const delim = "`".repeat(ticks);
        const end = src.indexOf(delim, i + ticks);
        if (end !== -1) {
          flushBuf();
          tokens.push({ type: "code", text: src.slice(i + ticks, end).trim() });
          i = end + ticks;
          continue;
        }
      }
      if (src[i] === "$" && src[i + 1] === "$") {
        const end = src.indexOf("$$", i + 2);
        if (end !== -1) {
          const latex = src.slice(i + 2, end).trim();
          if (latex) {
            flushBuf();
            tokens.push({ type: "math", latex, display: true });
            i = end + 2;
            continue;
          }
        }
      }
      if (src[i] === "$" && src[i + 1] !== "$" && src[i + 1] !== " " && src[i + 1] !== void 0) {
        let j = i + 1;
        while (j < src.length) {
          if (src[j] === "\\") {
            j += 2;
            continue;
          }
          if (src[j] === "$") break;
          j++;
        }
        if (j < src.length && src[j] === "$" && j > i + 1 && src[j - 1] !== " ") {
          const latex = src.slice(i + 1, j).trim();
          const looksLikeCurrencyRange = /^\d+(?:[.,]\d+)?\s+[a-zA-Z]/.test(latex);
          if (latex && !looksLikeCurrencyRange) {
            flushBuf();
            tokens.push({ type: "math", latex, display: false });
            i = j + 1;
            continue;
          }
        }
      }
      if (src[i] === "\\" && (src[i + 1] === "(" || src[i + 1] === "[")) {
        const isDisp = src[i + 1] === "[";
        const close = isDisp ? "\\]" : "\\)";
        const end = src.indexOf(close, i + 2);
        if (end !== -1) {
          const latex = src.slice(i + 2, end).trim();
          if (latex) {
            flushBuf();
            tokens.push({ type: "math", latex, display: isDisp });
            i = end + 2;
            continue;
          }
        }
      }
      if (src[i] === "*" && src[i + 1] === "*" || src[i] === "_" && src[i + 1] === "_") {
        const delim = src.slice(i, i + 2);
        const end = src.indexOf(delim, i + 2);
        if (end !== -1 && end > i + 2) {
          const inner = src.slice(i + 2, end);
          flushBuf();
          tokens.push({ type: "strong", children: tokenizeInlineMarkdown(inner, depth + 1) });
          i = end + 2;
          continue;
        }
      }
      if (src[i] === "~" && src[i + 1] === "~") {
        const end = src.indexOf("~~", i + 2);
        if (end !== -1 && end > i + 2) {
          flushBuf();
          tokens.push({ type: "del", children: tokenizeInlineMarkdown(src.slice(i + 2, end), depth + 1) });
          i = end + 2;
          continue;
        }
      }
      if (src[i] === "*" && src[i + 1] !== "*" && src[i + 1] !== " " && src[i + 1] !== void 0) {
        let end = -1;
        for (let j = i + 1; j < src.length; j++) {
          if (src[j] === "\\") {
            j++;
            continue;
          }
          if (src[j] === "*" && src[j - 1] !== " " && src[j + 1] !== "*") {
            end = j;
            break;
          }
        }
        if (end !== -1 && end > i + 1) {
          flushBuf();
          tokens.push({ type: "em", children: tokenizeInlineMarkdown(src.slice(i + 1, end), depth + 1) });
          i = end + 1;
          continue;
        }
      }
      if (src[i] === "[") {
        const mid = src.indexOf("](", i + 1);
        if (mid !== -1) {
          const end = src.indexOf(")", mid + 2);
          if (end !== -1) {
            const label = src.slice(i + 1, mid);
            const safeHref = isSafeLinkHref(src.slice(mid + 2, end));
            if (label && safeHref) {
              flushBuf();
              tokens.push({
                type: "link",
                href: safeHref,
                children: tokenizeInlineMarkdown(label, depth + 1)
              });
              i = end + 1;
              continue;
            }
          }
        }
      }
      buf += src[i];
      i++;
    }
    flushBuf();
    return tokens;
  }

  // src/shared/export/index.ts
  var export_exports = {};
  __export(export_exports, {
    autoFitSelectableOverlayDoc: () => autoFitSelectableOverlayDoc,
    buildExportFileName: () => buildExportFileName,
    buildPdfFromJpegPages: () => buildPdfFromJpegPages,
    exportDocxInPlace: () => exportDocxInPlace,
    exportFreshDocx: () => exportFreshDocx,
    exportMarkdownText: () => exportMarkdownText,
    exportPlainText: () => exportPlainText,
    exportStandaloneHtml: () => exportStandaloneHtml,
    extractDocxBlocksFromZip: () => extractDocxBlocksFromZip,
    getParagraphTranslatedText: () => getParagraphTranslatedText,
    hasParagraphTranslation: () => hasParagraphTranslation,
    listDocxTextPartPaths: () => listDocxTextPartPaths,
    renderLayoutPreservedPdfBinary: () => renderLayoutPreservedPdfBinary,
    renderSelectablePdfOverlayPrintHtml: () => renderSelectablePdfOverlayPrintHtml,
    splitTextAcrossColumnBoxes: () => splitTextAcrossColumnBoxes
  });

  // src/shared/export/pdfWriter.ts
  var ASCII_ENCODER = new TextEncoder();
  function asciiBytes(str) {
    return ASCII_ENCODER.encode(str);
  }
  function buildPdfFromJpegPages(pages) {
    if (pages.length === 0) {
      throw new Error("Cannot build PDF with zero pages.");
    }
    const chunks = [];
    let offset = 0;
    const pushBytes = (bytes) => {
      chunks.push(bytes);
      offset += bytes.length;
    };
    const pushAscii = (str) => pushBytes(asciiBytes(str));
    pushBytes(new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 10, 37, 226, 227, 207, 211, 10]));
    const totalObjects = 2 + pages.length * 3;
    const xrefOffsets = new Array(totalObjects + 1).fill(0);
    const beginObj = (objNum) => {
      xrefOffsets[objNum] = offset;
      pushAscii(`${objNum} 0 obj
`);
    };
    beginObj(1);
    pushAscii("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
    const kidRefs = pages.map((_, idx) => `${5 + idx * 3} 0 R`).join(" ");
    beginObj(2);
    pushAscii(`<< /Type /Pages /Kids [${kidRefs}] /Count ${pages.length} >>
endobj
`);
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      const wPt = Number(Math.max(72, p.widthPt).toFixed(2));
      const hPt = Number(Math.max(72, p.heightPt).toFixed(2));
      const imgObj = 3 + i * 3;
      const contentObj = 4 + i * 3;
      const pageObj = 5 + i * 3;
      beginObj(imgObj);
      pushAscii(
        `<< /Type /XObject /Subtype /Image /Width ${Math.round(p.pixelWidth)} /Height ${Math.round(p.pixelHeight)} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.length} >>
stream
`
      );
      pushBytes(p.jpegBytes);
      pushAscii("\nendstream\nendobj\n");
      const streamCmd = `q
${wPt} 0 0 ${hPt} 0 0 cm
/Im0 Do
Q
`;
      const streamBytes = asciiBytes(streamCmd);
      beginObj(contentObj);
      pushAscii(`<< /Length ${streamBytes.length} >>
stream
`);
      pushBytes(streamBytes);
      pushAscii("endstream\nendobj\n");
      beginObj(pageObj);
      pushAscii(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] /Resources << /XObject << /Im0 ${imgObj} 0 R >> >> /Contents ${contentObj} 0 R >>
endobj
`
      );
    }
    const xrefStart = offset;
    pushAscii(`xref
0 ${totalObjects + 1}
`);
    pushAscii("0000000000 65535 f \n");
    for (let objNum = 1; objNum <= totalObjects; objNum++) {
      const padded = String(xrefOffsets[objNum]).padStart(10, "0");
      pushAscii(`${padded} 00000 n 
`);
    }
    pushAscii(`trailer
<< /Size ${totalObjects + 1} /Root 1 0 R >>
startxref
${xrefStart}
%%EOF
`);
    const out = new Uint8Array(offset);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return out;
  }
  function splitTextAcrossColumnBoxes(text, boxes) {
    const clean = text.trim();
    if (boxes.length <= 1) return [clean];
    const totalWeight = boxes.reduce((sum, b) => sum + Math.max(1, b.charWeight || b.w * b.h), 0);
    const parts = [];
    let cursor = 0;
    for (let i = 0; i < boxes.length; i++) {
      if (i === boxes.length - 1) {
        parts.push(clean.slice(cursor).trim());
        break;
      }
      const ratio = Math.max(1, boxes[i].charWeight || boxes[i].w * boxes[i].h) / totalWeight;
      let targetEnd = Math.min(clean.length, cursor + Math.round(clean.length * ratio));
      if (targetEnd > cursor && targetEnd < clean.length) {
        const windowStart = Math.max(cursor + 1, targetEnd - 12);
        const windowEnd = Math.min(clean.length, targetEnd + 12);
        let bestBreak = targetEnd;
        let bestDist = Infinity;
        for (let k = windowStart; k < windowEnd; k++) {
          const ch = clean[k];
          if (/[\s，。；、,.;!?！？]/.test(ch)) {
            const dist = Math.abs(k - targetEnd);
            if (dist < bestDist) {
              bestDist = dist;
              bestBreak = k + 1;
            }
          }
        }
        targetEnd = bestBreak;
      }
      parts.push(clean.slice(cursor, targetEnd).trim());
      cursor = targetEnd;
    }
    return parts;
  }
  function wrapCanvasLines(ctx, text, maxWidth) {
    const lines = [];
    const paragraphs = text.replace(/\r\n/g, "\n").split("\n");
    for (const para of paragraphs) {
      const trimmed = para.trim();
      if (!trimmed) continue;
      const tokens = trimmed.match(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]|[A-Za-z0-9_./:-]+|\s+|[^\s]/g) || [trimmed];
      let current = "";
      for (const token of tokens) {
        if (!current && /^\s+$/.test(token)) continue;
        const candidate = current + token;
        if (ctx.measureText(candidate).width <= maxWidth || !current) {
          current = candidate;
        } else {
          lines.push(current.trimEnd());
          current = /^\s+$/.test(token) ? "" : token;
        }
      }
      if (current.trim()) {
        lines.push(current.trimEnd());
      }
    }
    return lines;
  }
  function sampleLocalBackgroundColor(ctx, x, y, w, h, canvasW, canvasH) {
    const sx = Math.max(0, Math.floor(x) - 2);
    const sy = Math.max(0, Math.floor(y) - 2);
    const sw = Math.min(canvasW - sx, Math.max(4, Math.ceil(w) + 4));
    const sh = Math.min(canvasH - sy, Math.max(4, Math.ceil(h) + 4));
    if (sw <= 0 || sh <= 0) return { bg: "#ffffff", isDarkBg: false };
    try {
      const img = ctx.getImageData(sx, sy, sw, sh).data;
      const rs = [];
      const gs = [];
      const bs = [];
      const samplePixel = (px, py) => {
        const idx = (py * sw + px) * 4;
        rs.push(img[idx]);
        gs.push(img[idx + 1]);
        bs.push(img[idx + 2]);
      };
      const stepX = Math.max(1, Math.floor(sw / 12));
      const stepY = Math.max(1, Math.floor(sh / 8));
      for (let px = 0; px < sw; px += stepX) {
        samplePixel(px, 0);
        samplePixel(px, sh - 1);
      }
      for (let py = 0; py < sh; py += stepY) {
        samplePixel(0, py);
        samplePixel(sw - 1, py);
      }
      if (rs.length === 0) return { bg: "#ffffff", isDarkBg: false };
      rs.sort((a, b2) => a - b2);
      gs.sort((a, b2) => a - b2);
      bs.sort((a, b2) => a - b2);
      const pIdx = Math.min(rs.length - 1, Math.floor(rs.length * 0.78));
      const r = rs[pIdx];
      const g = gs[pIdx];
      const b = bs[pIdx];
      const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
      return {
        bg: `rgb(${r}, ${g}, ${b})`,
        isDarkBg: luminance < 115
      };
    } catch {
      return { bg: "#ffffff", isDarkBg: false };
    }
  }
  function pdfRectToCanvasRect(rect, pageHeight, scale) {
    return {
      x: rect.x * scale,
      y: (pageHeight - (rect.y + rect.h)) * scale,
      w: rect.w * scale,
      h: rect.h * scale
    };
  }
  function dataUrlToUint8Array(dataUrl) {
    const commaIdx = dataUrl.indexOf(",");
    const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }
  async function renderLayoutPreservedPdfBinary(params) {
    const { pdfDoc, paragraphs, mode, onProgress } = params;
    const scale = params.scale ?? 2;
    const jpegQuality = params.jpegQuality ?? 0.9;
    const totalPages = pdfDoc.numPages;
    const byPage = /* @__PURE__ */ new Map();
    for (const para of paragraphs) {
      if (!para.pageNumber || !para.translatedText.trim() || !para.pdfBoxes || para.pdfBoxes.length === 0) {
        continue;
      }
      const list = byPage.get(para.pageNumber) || [];
      list.push(para);
      byPage.set(para.pageNumber, list);
    }
    const outputPages = [];
    const fontStack = '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Hiragino Sans GB", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      onProgress?.(pageNum, totalPages);
      const page = await pdfDoc.getPage(pageNum);
      const viewport1x = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale });
      const origCanvas = document.createElement("canvas");
      origCanvas.width = Math.round(viewport.width);
      origCanvas.height = Math.round(viewport.height);
      const origCtx = origCanvas.getContext("2d", { willReadFrequently: true });
      if (!origCtx) throw new Error("Canvas 2D context unavailable.");
      origCtx.fillStyle = "#ffffff";
      origCtx.fillRect(0, 0, origCanvas.width, origCanvas.height);
      await page.render({ canvasContext: origCtx, viewport }).promise;
      const transCanvas = document.createElement("canvas");
      transCanvas.width = origCanvas.width;
      transCanvas.height = origCanvas.height;
      const transCtx = transCanvas.getContext("2d", { willReadFrequently: true });
      if (!transCtx) throw new Error("Canvas 2D context unavailable.");
      transCtx.drawImage(origCanvas, 0, 0);
      const pageParas = byPage.get(pageNum) || [];
      const drawTasks = [];
      for (const para of pageParas) {
        const boxes = para.pdfBoxes || [];
        const textParts = splitTextAcrossColumnBoxes(para.translatedText, boxes);
        for (let bi = 0; bi < boxes.length; bi++) {
          const box = boxes[bi];
          const partText = textParts[bi] || "";
          if (!partText) continue;
          const cBox = pdfRectToCanvasRect(box, viewport1x.height, scale);
          const sampled = sampleLocalBackgroundColor(
            origCtx,
            cBox.x,
            cBox.y,
            cBox.w,
            cBox.h,
            origCanvas.width,
            origCanvas.height
          );
          const pad = 1.2 * scale;
          transCtx.fillStyle = sampled.bg;
          const rectsToErase = box.lineRects && box.lineRects.length > 0 ? box.lineRects : [{ x: box.x, y: box.y, w: box.w, h: box.h }];
          for (const lr of rectsToErase) {
            const cLr = pdfRectToCanvasRect(lr, viewport1x.height, scale);
            transCtx.fillRect(
              Math.max(0, cLr.x - pad),
              Math.max(0, cLr.y - pad * 0.6),
              cLr.w + pad * 2,
              cLr.h + pad * 1.2
            );
          }
          drawTasks.push({
            box,
            text: partText,
            isHeading: para.kind === "heading",
            bg: sampled.bg,
            isDarkBg: sampled.isDarkBg
          });
        }
      }
      for (const task of drawTasks) {
        const { box, text, isHeading, isDarkBg } = task;
        const cBox = pdfRectToCanvasRect(box, viewport1x.height, scale);
        const boxW = Math.max(16 * scale, cBox.w);
        const boxH = Math.max(10 * scale, cBox.h);
        const baseFontPx = Math.max(7.5 * scale, Math.min(28 * scale, (box.fontSize || 10.5) * scale * 0.96));
        const minFontPx = Math.max(5.5 * scale, baseFontPx * 0.56);
        const weight = isHeading ? "600 " : "";
        const allowedH = boxH * (box.lineRects && box.lineRects.length <= 1 ? 1.18 : 1.04);
        let lo = minFontPx;
        let hi = baseFontPx;
        let bestFontPx = minFontPx;
        let bestLines = [text];
        for (let iter = 0; iter < 9; iter++) {
          const mid = (lo + hi) / 2;
          transCtx.font = `${weight}${mid.toFixed(2)}px ${fontStack}`;
          const lines = wrapCanvasLines(transCtx, text, boxW);
          const lineHeight2 = mid * 1.24;
          const neededH = lines.length * lineHeight2;
          if (neededH <= allowedH) {
            bestFontPx = mid;
            bestLines = lines;
            lo = mid;
          } else {
            hi = mid;
          }
        }
        transCtx.save();
        transCtx.beginPath();
        transCtx.rect(cBox.x - 1 * scale, cBox.y - 1 * scale, boxW + 2 * scale, allowedH + 2 * scale);
        transCtx.clip();
        transCtx.font = `${weight}${bestFontPx.toFixed(2)}px ${fontStack}`;
        transCtx.fillStyle = isDarkBg ? "#f8fafc" : "#111827";
        transCtx.textBaseline = "top";
        const lineHeight = bestFontPx * 1.24;
        let drawY = cBox.y;
        for (const ln of bestLines) {
          if (drawY > cBox.y + allowedH) break;
          transCtx.fillText(ln, cBox.x, drawY);
          drawY += lineHeight;
        }
        transCtx.restore();
      }
      if (mode === "translated") {
        const jpegBytes = dataUrlToUint8Array(transCanvas.toDataURL("image/jpeg", jpegQuality));
        outputPages.push({
          widthPt: viewport1x.width,
          heightPt: viewport1x.height,
          pixelWidth: transCanvas.width,
          pixelHeight: transCanvas.height,
          jpegBytes
        });
      } else if (mode === "bilingual-stacked") {
        const origJpeg = dataUrlToUint8Array(origCanvas.toDataURL("image/jpeg", jpegQuality));
        const transJpeg = dataUrlToUint8Array(transCanvas.toDataURL("image/jpeg", jpegQuality));
        outputPages.push({
          widthPt: viewport1x.width,
          heightPt: viewport1x.height,
          pixelWidth: origCanvas.width,
          pixelHeight: origCanvas.height,
          jpegBytes: origJpeg
        });
        outputPages.push({
          widthPt: viewport1x.width,
          heightPt: viewport1x.height,
          pixelWidth: transCanvas.width,
          pixelHeight: transCanvas.height,
          jpegBytes: transJpeg
        });
      } else {
        const gapPx = Math.round(14 * scale);
        const spreadCanvas = document.createElement("canvas");
        spreadCanvas.width = origCanvas.width * 2 + gapPx;
        spreadCanvas.height = origCanvas.height;
        const spreadCtx = spreadCanvas.getContext("2d");
        if (!spreadCtx) throw new Error("Canvas 2D context unavailable.");
        spreadCtx.fillStyle = "#e2e8f0";
        spreadCtx.fillRect(0, 0, spreadCanvas.width, spreadCanvas.height);
        spreadCtx.drawImage(origCanvas, 0, 0);
        spreadCtx.drawImage(transCanvas, origCanvas.width + gapPx, 0);
        const spreadJpeg = dataUrlToUint8Array(spreadCanvas.toDataURL("image/jpeg", jpegQuality));
        outputPages.push({
          widthPt: viewport1x.width * 2 + 14,
          heightPt: viewport1x.height,
          pixelWidth: spreadCanvas.width,
          pixelHeight: spreadCanvas.height,
          jpegBytes: spreadJpeg
        });
      }
    }
    return buildPdfFromJpegPages(outputPages);
  }
  function escapeHtmlAttr(str) {
    return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  async function renderSelectablePdfOverlayPrintHtml(params) {
    const { pdfDoc, paragraphs, fileName, mode, onProgress } = params;
    const scale = params.scale ?? 1.8;
    const totalPages = pdfDoc.numPages;
    const byPage = /* @__PURE__ */ new Map();
    for (const para of paragraphs) {
      if (!para.pageNumber || !para.translatedText.trim() || !para.pdfBoxes || para.pdfBoxes.length === 0) {
        continue;
      }
      const list = byPage.get(para.pageNumber) || [];
      list.push(para);
      byPage.set(para.pageNumber, list);
    }
    const pageHtmlBlocks = [];
    let firstWidthPt = 595;
    let firstHeightPt = 842;
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      onProgress?.(pageNum, totalPages);
      const page = await pdfDoc.getPage(pageNum);
      const vp1 = page.getViewport({ scale: 1 });
      if (pageNum === 1) {
        firstWidthPt = vp1.width;
        firstHeightPt = vp1.height;
      }
      const vp = page.getViewport({ scale });
      const origCanvas = document.createElement("canvas");
      origCanvas.width = Math.round(vp.width);
      origCanvas.height = Math.round(vp.height);
      const origCtx = origCanvas.getContext("2d", { willReadFrequently: true });
      if (!origCtx) throw new Error("Canvas 2D context unavailable.");
      origCtx.fillStyle = "#ffffff";
      origCtx.fillRect(0, 0, origCanvas.width, origCanvas.height);
      await page.render({ canvasContext: origCtx, viewport: vp }).promise;
      const origDataUrl = mode !== "translated" ? origCanvas.toDataURL("image/jpeg", 0.88) : "";
      const maskedCanvas = document.createElement("canvas");
      maskedCanvas.width = origCanvas.width;
      maskedCanvas.height = origCanvas.height;
      const maskedCtx = maskedCanvas.getContext("2d", { willReadFrequently: true });
      if (!maskedCtx) throw new Error("Canvas 2D context unavailable.");
      maskedCtx.drawImage(origCanvas, 0, 0);
      const pageParas = byPage.get(pageNum) || [];
      const overlayDivs = [];
      for (const para of pageParas) {
        const boxes = para.pdfBoxes || [];
        const textParts = splitTextAcrossColumnBoxes(para.translatedText, boxes);
        for (let bi = 0; bi < boxes.length; bi++) {
          const box = boxes[bi];
          const partText = textParts[bi] || "";
          if (!partText) continue;
          const cBox = pdfRectToCanvasRect(box, vp1.height, scale);
          const sampled = sampleLocalBackgroundColor(
            origCtx,
            cBox.x,
            cBox.y,
            cBox.w,
            cBox.h,
            origCanvas.width,
            origCanvas.height
          );
          const pad = 1.2 * scale;
          maskedCtx.fillStyle = sampled.bg;
          const rectsToErase = box.lineRects && box.lineRects.length > 0 ? box.lineRects : [{ x: box.x, y: box.y, w: box.w, h: box.h }];
          for (const lr of rectsToErase) {
            const cLr = pdfRectToCanvasRect(lr, vp1.height, scale);
            maskedCtx.fillRect(
              Math.max(0, cLr.x - pad),
              Math.max(0, cLr.y - pad * 0.6),
              cLr.w + pad * 2,
              cLr.h + pad * 1.2
            );
          }
          const leftPct = (box.x / vp1.width * 100).toFixed(4);
          const topPct = ((vp1.height - (box.y + box.h)) / vp1.height * 100).toFixed(4);
          const widthPct = (box.w / vp1.width * 100).toFixed(4);
          const heightPct = (box.h * (box.lineRects && box.lineRects.length <= 1 ? 1.18 : 1.04) / vp1.height * 100).toFixed(4);
          const basePt = Math.max(7.2, Math.min(26, (box.fontSize || 10.5) * 0.94));
          const fw = para.kind === "heading" ? 600 : 400;
          const fg = sampled.isDarkBg ? "#f8fafc" : "#111827";
          overlayDivs.push(
            `<div class="pdf-tx" data-base-pt="${basePt.toFixed(2)}" style="left:${leftPct}%;top:${topPct}%;width:${widthPct}%;height:${heightPct}%;font-size:${basePt.toFixed(2)}pt;font-weight:${fw};color:${fg};">${escapeHtmlAttr(partText)}</div>`
          );
        }
      }
      const maskedDataUrl = maskedCanvas.toDataURL("image/jpeg", 0.9);
      const transPageHtml = `<div class="pdf-page" style="width:${vp1.width.toFixed(2)}pt;height:${vp1.height.toFixed(2)}pt;"><img class="pdf-bg" src="${maskedDataUrl}" alt="" />${overlayDivs.join("")}</div>`;
      const origPageHtml = origDataUrl ? `<div class="pdf-page" style="width:${vp1.width.toFixed(2)}pt;height:${vp1.height.toFixed(2)}pt;"><img class="pdf-bg" src="${origDataUrl}" alt="" /></div>` : "";
      if (mode === "translated") {
        pageHtmlBlocks.push(`<div class="sheet">${transPageHtml}</div>`);
      } else if (mode === "bilingual-stacked") {
        pageHtmlBlocks.push(`<div class="sheet">${origPageHtml}</div>`);
        pageHtmlBlocks.push(`<div class="sheet">${transPageHtml}</div>`);
      } else {
        pageHtmlBlocks.push(`<div class="sheet spread">${origPageHtml}${transPageHtml}</div>`);
      }
    }
    const pageSizeCss = mode === "bilingual-side" ? `${(firstWidthPt * 2 + 14).toFixed(1)}pt ${firstHeightPt.toFixed(1)}pt` : `${firstWidthPt.toFixed(1)}pt ${firstHeightPt.toFixed(1)}pt`;
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>${escapeHtmlAttr(fileName)} — Lumina 原版面双语导出</title>
<style>
  @page { size: ${pageSizeCss}; margin: 0; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #fff;
    font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet {
    display: flex;
    justify-content: center;
    margin: 0 auto;
    page-break-after: always;
    break-after: page;
  }
  .sheet:last-child { page-break-after: auto; break-after: auto; }
  .sheet.spread { gap: 14pt; }
  .pdf-page {
    position: relative;
    background: #fff;
    overflow: hidden;
  }
  .pdf-bg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: fill;
    pointer-events: none;
    user-select: none;
  }
  .pdf-tx {
    position: absolute;
    line-height: 1.24;
    overflow: hidden;
    word-break: break-word;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
</style>
</head>
<body>
  ${pageHtmlBlocks.join("\n")}
</body>
</html>`;
  }
  function autoFitSelectableOverlayDoc(targetDoc) {
    const boxes = targetDoc.querySelectorAll(".pdf-tx");
    for (let i = 0; i < boxes.length; i++) {
      const el = boxes[i];
      const base = parseFloat(el.getAttribute("data-base-pt") || "10");
      const minPt = Math.max(5.5, base * 0.56);
      if (el.scrollHeight <= el.clientHeight + 1) continue;
      let lo = minPt;
      let hi = base;
      let best = minPt;
      for (let k = 0; k < 8; k++) {
        const mid = (lo + hi) / 2;
        el.style.fontSize = `${mid.toFixed(2)}pt`;
        if (el.scrollHeight <= el.clientHeight + 1) {
          best = mid;
          lo = mid;
        } else {
          hi = mid;
        }
      }
      el.style.fontSize = `${best.toFixed(2)}pt`;
    }
  }

  // src/shared/export/index.ts
  var W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  var XML_NS = "http://www.w3.org/XML/1998/namespace";
  function hasAncestorLocalName(node, stopAt, names) {
    let cur = node?.parentNode || null;
    while (cur && cur !== stopAt) {
      if (cur.nodeType === 1 && names.has(cur.localName)) {
        return true;
      }
      cur = cur.parentNode;
    }
    return false;
  }
  var SKIP_DESCEND_IN_P = /* @__PURE__ */ new Set([
    "pPr",
    "rPr",
    "del",
    "txbxContent",
    "Fallback",
    "instrText",
    "fldChar"
  ]);
  function extractDirectParagraphText(pNode) {
    const parts = [];
    const walk = (node) => {
      for (let i = 0; i < node.childNodes.length; i++) {
        const child = node.childNodes[i];
        if (child.nodeType !== 1) continue;
        const el = child;
        const local = el.localName;
        if (SKIP_DESCEND_IN_P.has(local)) continue;
        if (local === "t") {
          parts.push(el.textContent || "");
        } else if (local === "tab" || local === "br" || local === "cr") {
          parts.push(" ");
        } else {
          walk(el);
        }
      }
    };
    walk(pNode);
    return parts.join("").replace(/\s+/g, " ").trim();
  }
  function isSeparatorNoteParagraph(pNode) {
    let cur = pNode.parentNode;
    while (cur && cur.nodeType === 1) {
      const el = cur;
      if (el.localName === "footnote" || el.localName === "endnote") {
        const noteType = (el.getAttribute("w:type") || el.getAttribute("type") || "").toLowerCase();
        return noteType === "separator" || noteType === "continuationseparator" || noteType === "continuationnotice";
      }
      cur = cur.parentNode;
    }
    return false;
  }
  function classifyDocxZone(partPath, pNode) {
    if (/^word\/header/i.test(partPath)) return "header";
    if (/^word\/footer/i.test(partPath)) return "footer";
    if (/^word\/footnotes\.xml$/i.test(partPath)) return "footnote";
    if (/^word\/endnotes\.xml$/i.test(partPath)) return "endnote";
    if (hasAncestorLocalName(pNode, null, /* @__PURE__ */ new Set(["txbxContent"]))) return "textbox";
    if (hasAncestorLocalName(pNode, null, /* @__PURE__ */ new Set(["tc", "tbl"]))) return "table";
    return "body";
  }
  function listDocxTextPartPaths(zip) {
    const names = Object.keys(zip.files || {}).filter((n) => !zip.files[n]?.dir);
    const parts = [];
    if (names.includes("word/document.xml")) parts.push("word/document.xml");
    const sortNum = (a, b) => a.localeCompare(b, void 0, { numeric: true });
    const headers = names.filter((n) => /^word\/header\d*\.xml$/i.test(n)).sort(sortNum);
    const footers = names.filter((n) => /^word\/footer\d*\.xml$/i.test(n)).sort(sortNum);
    parts.push(...headers, ...footers);
    if (names.includes("word/footnotes.xml")) parts.push("word/footnotes.xml");
    if (names.includes("word/endnotes.xml")) parts.push("word/endnotes.xml");
    return parts;
  }
  async function extractDocxBlocksFromZip(zip) {
    const partPaths = listDocxTextPartPaths(zip);
    if (partPaths.length === 0) {
      throw new Error("无效的 Word (.docx) 文件：未找到 word/document.xml。");
    }
    const parser = new DOMParser();
    const blocks = [];
    for (const partPath of partPaths) {
      const fileEntry = zip.file(partPath);
      if (!fileEntry) continue;
      const xmlText = await fileEntry.async("string");
      const xmlDoc = parser.parseFromString(xmlText, "application/xml");
      if (xmlDoc.getElementsByTagName("parsererror").length > 0) {
        if (partPath === "word/document.xml") {
          throw new Error("Word XML 结构解析失败，请确认文件未损坏。");
        }
        continue;
      }
      const pNodes = Array.from(xmlDoc.getElementsByTagNameNS("*", "p"));
      for (let pIndex = 0; pIndex < pNodes.length; pIndex++) {
        const pNode = pNodes[pIndex];
        if (hasAncestorLocalName(pNode, xmlDoc.documentElement, /* @__PURE__ */ new Set(["Fallback"]))) {
          continue;
        }
        if ((partPath === "word/footnotes.xml" || partPath === "word/endnotes.xml") && isSeparatorNoteParagraph(pNode)) {
          continue;
        }
        const text = extractDirectParagraphText(pNode);
        if (!text) continue;
        let styleVal = "";
        const pPr = Array.from(pNode.childNodes).find(
          (c) => c.nodeType === 1 && c.localName === "pPr"
        );
        if (pPr) {
          const pStyle = pPr.getElementsByTagNameNS("*", "pStyle")[0];
          if (pStyle) {
            styleVal = pStyle.getAttribute("w:val") || pStyle.getAttribute("val") || "";
          }
        }
        const outlineLvl = pPr?.getElementsByTagNameNS("*", "outlineLvl")[0];
        const zone = classifyDocxZone(partPath, pNode);
        const isHeading = zone === "body" && (/^(Heading|Title|Subtitle|标题|TOC)/i.test(styleVal) || Boolean(outlineLvl)) && text.length <= 160;
        blocks.push({
          text,
          kind: isHeading ? "heading" : "paragraph",
          docxTarget: { partPath, pIndex, zone }
        });
      }
    }
    return blocks;
  }
  function getParagraphTranslatedText(para, translations, fallbackToOriginal = true) {
    if (para.kind === "math" && para.mathTemplate && para.mathLabels && para.mathLabels.length > 0) {
      const labelTrans = para.sentences.map((s) => translations[s.id]);
      return reassembleTranslatedMath(para.mathTemplate, para.mathLabels, labelTrans);
    }
    if (para.sentences.length === 0) return para.text;
    const parts = para.sentences.map((s) => {
      const tr = translations[s.id]?.trim();
      return tr || (fallbackToOriginal ? s.text : "");
    });
    const nonEmpty = parts.filter(Boolean);
    if (nonEmpty.length === 0) return "";
    return nonEmpty.reduce((acc, seg) => {
      if (!acc) return seg;
      const cjkJoin = /[\u4e00-\u9fff。！？；：、，]$/.test(acc) && /^[\u4e00-\u9fff]/.test(seg);
      return cjkJoin ? `${acc}${seg}` : `${acc} ${seg}`;
    }, "");
  }
  function hasParagraphTranslation(para, translations) {
    return para.sentences.some((s) => Boolean(translations[s.id]?.trim()));
  }
  function collectDirectTextNodes(pNode) {
    const out = [];
    const walk = (node) => {
      for (let i = 0; i < node.childNodes.length; i++) {
        const child = node.childNodes[i];
        if (child.nodeType !== 1) continue;
        const el = child;
        const local = el.localName;
        if (SKIP_DESCEND_IN_P.has(local) || local === "drawing" || local === "pict") continue;
        if (local === "t") {
          out.push(el);
        } else {
          walk(el);
        }
      }
    };
    walk(pNode);
    return out;
  }
  function findFirstDirectRunPr(pNode) {
    for (let i = 0; i < pNode.childNodes.length; i++) {
      const child = pNode.childNodes[i];
      if (child.nodeType !== 1) continue;
      const el = child;
      if (el.localName === "r") {
        const hasT = Array.from(el.childNodes).some((c) => c.nodeType === 1 && c.localName === "t");
        if (hasT) {
          const rPr = Array.from(el.childNodes).find((c) => c.nodeType === 1 && c.localName === "rPr");
          if (rPr) return rPr;
        }
      }
    }
    return null;
  }
  function createStyledRun(xmlDoc, text, templateRPr, accentColorHex) {
    const r = xmlDoc.createElementNS(W_NS, "w:r");
    const rPr = templateRPr ? templateRPr.cloneNode(true) : xmlDoc.createElementNS(W_NS, "w:rPr");
    if (accentColorHex) {
      const oldColor = Array.from(rPr.childNodes).find(
        (c) => c.nodeType === 1 && c.localName === "color"
      );
      if (oldColor) rPr.removeChild(oldColor);
      const colorEl = xmlDoc.createElementNS(W_NS, "w:color");
      colorEl.setAttributeNS(W_NS, "w:val", accentColorHex);
      rPr.appendChild(colorEl);
    }
    if (rPr.childNodes.length > 0) {
      r.appendChild(rPr);
    }
    const t = xmlDoc.createElementNS(W_NS, "w:t");
    t.setAttributeNS(XML_NS, "xml:space", "preserve");
    t.textContent = text;
    r.appendChild(t);
    return r;
  }
  async function exportDocxInPlace(params) {
    const { JSZip, sourceBuffer, doc, translations, mode } = params;
    const zip = await JSZip.loadAsync(sourceBuffer);
    const byPart = /* @__PURE__ */ new Map();
    for (const para of doc.paragraphs) {
      if (!para.docxTarget) continue;
      if (!hasParagraphTranslation(para, translations)) continue;
      const translated = getParagraphTranslatedText(para, translations, true).trim();
      if (!translated) continue;
      const list = byPart.get(para.docxTarget.partPath) || [];
      list.push({
        pIndex: para.docxTarget.pIndex,
        zone: para.docxTarget.zone,
        translated
      });
      byPart.set(para.docxTarget.partPath, list);
    }
    const parser = new DOMParser();
    const serializer = new XMLSerializer();
    for (const [partPath, items] of byPart.entries()) {
      const entry = zip.file(partPath);
      if (!entry) continue;
      const xmlText = await entry.async("string");
      const xmlDoc = parser.parseFromString(xmlText, "application/xml");
      if (xmlDoc.getElementsByTagName("parsererror").length > 0) continue;
      const pNodes = Array.from(xmlDoc.getElementsByTagNameNS("*", "p"));
      const sortedItems = [...items].sort((a, b) => b.pIndex - a.pIndex);
      for (const item of sortedItems) {
        const pNode = pNodes[item.pIndex];
        if (!pNode) continue;
        if (mode === "translated") {
          const directTs = collectDirectTextNodes(pNode);
          if (directTs.length > 0) {
            directTs[0].setAttributeNS(XML_NS, "xml:space", "preserve");
            directTs[0].textContent = item.translated;
            for (let i = 1; i < directTs.length; i++) {
              directTs[i].textContent = "";
            }
          } else {
            pNode.appendChild(createStyledRun(xmlDoc, item.translated, findFirstDirectRunPr(pNode)));
          }
        } else {
          const compactZone = item.zone === "header" || item.zone === "footer";
          if (compactZone) {
            pNode.appendChild(createStyledRun(xmlDoc, `  |  ${item.translated}`, findFirstDirectRunPr(pNode), "334155"));
          } else if (pNode.parentNode) {
            const siblingP = xmlDoc.createElementNS(W_NS, "w:p");
            const origPPr = Array.from(pNode.childNodes).find(
              (c) => c.nodeType === 1 && c.localName === "pPr"
            );
            if (origPPr) {
              const clonedPPr = origPPr.cloneNode(true);
              const numPr = Array.from(clonedPPr.childNodes).find(
                (c) => c.nodeType === 1 && c.localName === "numPr"
              );
              if (numPr) clonedPPr.removeChild(numPr);
              const pageBreak = Array.from(clonedPPr.childNodes).find(
                (c) => c.nodeType === 1 && c.localName === "pageBreakBefore"
              );
              if (pageBreak) clonedPPr.removeChild(pageBreak);
              siblingP.appendChild(clonedPPr);
            }
            siblingP.appendChild(createStyledRun(xmlDoc, item.translated, findFirstDirectRunPr(pNode), "1E3A8A"));
            pNode.parentNode.insertBefore(siblingP, pNode.nextSibling);
          }
        }
      }
      const updatedXml = serializer.serializeToString(xmlDoc);
      zip.file(partPath, updatedXml);
    }
    return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  }
  function escapeXml(str) {
    return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  }
  function stripInlineMarkdownToPlain(text) {
    const tokens = tokenizeInlineMarkdown(text);
    const flatten = (list) => list.map((tok) => {
      if (tok.type === "text" || tok.type === "code") return tok.text;
      if (tok.type === "math") return tok.latex;
      return flatten(tok.children);
    }).join("");
    return flatten(tokens);
  }
  function buildDocxInlineRunsXml(text, isMarkdown, baseColor) {
    const colorXml = baseColor ? `<w:color w:val="${baseColor}"/>` : "";
    if (!isMarkdown) {
      return `<w:r>${colorXml ? `<w:rPr>${colorXml}</w:rPr>` : ""}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
    }
    const tokens = tokenizeInlineMarkdown(text);
    const renderTokens = (list, style) => {
      let out = "";
      for (const tok of list) {
        if (tok.type === "text") {
          const rPrParts = [];
          if (style.bold) rPrParts.push("<w:b/>");
          if (style.italic) rPrParts.push("<w:i/>");
          if (style.strike) rPrParts.push("<w:strike/>");
          if (style.code) {
            rPrParts.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>');
          }
          if (style.link) {
            rPrParts.push('<w:color w:val="2563EB"/><w:u w:val="single"/>');
          } else if (baseColor) {
            rPrParts.push(colorXml);
          }
          const rPr = rPrParts.length > 0 ? `<w:rPr>${rPrParts.join("")}</w:rPr>` : "";
          out += `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(tok.text)}</w:t></w:r>`;
        } else if (tok.type === "code") {
          out += `<w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:color w:val="0F172A"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:rPr><w:t xml:space="preserve">${escapeXml(tok.text)}</w:t></w:r>`;
        } else if (tok.type === "math") {
          out += `<w:r><w:rPr><w:i/><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/><w:color w:val="1E293B"/></w:rPr><w:t xml:space="preserve">${escapeXml(tok.latex)}</w:t></w:r>`;
        } else if (tok.type === "strong") {
          out += renderTokens(tok.children, { ...style, bold: true });
        } else if (tok.type === "em") {
          out += renderTokens(tok.children, { ...style, italic: true });
        } else if (tok.type === "del") {
          out += renderTokens(tok.children, { ...style, strike: true });
        } else if (tok.type === "link") {
          out += renderTokens(tok.children, { ...style, link: true });
        }
      }
      return out;
    };
    return renderTokens(tokens, {});
  }
  function makeDocxParagraphXml(runsXml, pPrInner = "") {
    return `<w:p>${pPrInner ? `<w:pPr>${pPrInner}</w:pPr>` : ""}${runsXml}</w:p>`;
  }
  function getTableDimensions(para) {
    if (para.tableRows && para.tableRows.length > 0) {
      const cols = para.tableRows.reduce((m, r) => Math.max(m, r.length), 0);
      return { rows: para.tableRows.length, cols };
    }
    return { rows: para.tableRowCount || 0, cols: para.tableColCount || 0 };
  }
  function getTableCellText(para, r, c, translations, useTranslation) {
    const cellSent = para.sentences.find(
      (s) => (s.cellRow ?? s.tableRow) === r && (s.cellCol ?? s.tableCol) === c
    );
    const orig = cellSent?.text ?? para.tableRows?.[r]?.[c] ?? "";
    if (!useTranslation) return orig;
    return (cellSent ? translations[cellSent.id]?.trim() : "") || orig;
  }
  async function exportFreshDocx(params) {
    const { JSZip, doc, translations, mode } = params;
    const bodyXml = [];
    const renderSingleBlockXml = (para, useTranslation, accentColor) => {
      const isMd = Boolean(para.isMarkdown || doc.richMarkdown || doc.format === "md");
      if (para.kind === "hr") {
        return makeDocxParagraphXml(
          "",
          '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CBD5E1"/></w:pBdr><w:spacing w:before="120" w:after="120"/>'
        );
      }
      if (para.kind === "code") {
        const codeLines = para.text.split("\n");
        return codeLines.map(
          (ln) => makeDocxParagraphXml(
            `<w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="19"/><w:color w:val="1E293B"/></w:rPr><w:t xml:space="preserve">${escapeXml(ln || " ")}</w:t></w:r>`,
            '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/><w:ind w:left="240" w:right="240"/><w:spacing w:before="20" w:after="20"/>'
          )
        ).join("");
      }
      if (para.kind === "math") {
        const formula = useTranslation ? getParagraphTranslatedText(para, translations, true) : para.mathLatex || para.text;
        return makeDocxParagraphXml(
          `<w:r><w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/><w:i/><w:color w:val="${accentColor || "0F172A"}"/></w:rPr><w:t xml:space="preserve">${escapeXml(formula)}</w:t></w:r>`,
          '<w:jc w:val="center"/><w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/><w:pBdr><w:top w:val="single" w:sz="4" w:space="6" w:color="E2E8F0"/><w:bottom w:val="single" w:sz="4" w:space="6" w:color="E2E8F0"/></w:pBdr><w:spacing w:before="120" w:after="120"/>'
        );
      }
      const { rows, cols } = getTableDimensions(para);
      if (para.kind === "table" && rows > 0 && cols > 0) {
        const cellWidth = Math.floor(9e3 / Math.max(1, cols));
        let tbl = '<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/></w:tblBorders></w:tblPr>';
        for (let r = 0; r < rows; r++) {
          const isHeader = Boolean(para.tableHasHeader) && r === 0;
          tbl += "<w:tr>";
          for (let c = 0; c < cols; c++) {
            const cellText = getTableCellText(para, r, c, translations, useTranslation);
            const shd = isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>' : "";
            const runs = isHeader ? `<w:r><w:rPr><w:b/>${accentColor ? `<w:color w:val="${accentColor}"/>` : ""}</w:rPr><w:t xml:space="preserve">${escapeXml(stripInlineMarkdownToPlain(cellText))}</w:t></w:r>` : buildDocxInlineRunsXml(cellText, isMd, accentColor);
            tbl += `<w:tc><w:tcPr><w:tcW w:w="${cellWidth}" w:type="dxa"/>${shd}</w:tcPr>${makeDocxParagraphXml(runs, '<w:spacing w:before="60" w:after="60"/>')}</w:tc>`;
          }
          tbl += "</w:tr>";
        }
        tbl += "</w:tbl>";
        return tbl;
      }
      const content = useTranslation ? getParagraphTranslatedText(para, translations, true) : para.text;
      if (para.kind === "heading") {
        const lvl = Math.min(4, Math.max(1, para.headingLevel || 2));
        return makeDocxParagraphXml(
          buildDocxInlineRunsXml(content, isMd, accentColor),
          `<w:pStyle w:val="Heading${lvl}"/><w:spacing w:before="220" w:after="100"/>`
        );
      }
      if (para.kind === "blockquote") {
        return makeDocxParagraphXml(
          buildDocxInlineRunsXml(content, isMd, accentColor || "334155"),
          '<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="3B82F6"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/><w:ind w:left="360"/><w:spacing w:before="80" w:after="80"/>'
        );
      }
      if (para.kind === "list-item") {
        const depth = para.listDepth || 0;
        const marker = `${para.listMarker || "•"} `;
        const indent = 320 + depth * 300;
        return makeDocxParagraphXml(
          `<w:r><w:rPr><w:b/><w:color w:val="2563EB"/></w:rPr><w:t xml:space="preserve">${escapeXml(marker)}</w:t></w:r>${buildDocxInlineRunsXml(content, isMd, accentColor)}`,
          `<w:ind w:left="${indent}" w:hanging="220"/><w:spacing w:before="40" w:after="60"/>`
        );
      }
      return makeDocxParagraphXml(
        buildDocxInlineRunsXml(content, isMd, accentColor),
        '<w:spacing w:before="60" w:after="120" w:line="320" w:lineRule="auto"/>'
      );
    };
    if (mode === "bilingual-side") {
      let tbl = '<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/></w:tblBorders></w:tblPr>';
      tbl += '<w:tr><w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>原文 · Source</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="EFF6FF"/></w:tcPr><w:p><w:r><w:rPr><w:b/><w:color w:val="1E3A8A"/></w:rPr><w:t>译文 · Translation</w:t></w:r></w:p></w:tc></w:tr>';
      for (const para of doc.paragraphs) {
        if (para.kind === "hr") continue;
        const leftCell = renderSingleBlockXml(para, false);
        const rightCell = para.skipTranslation ? renderSingleBlockXml(para, false) : renderSingleBlockXml(para, true, "1E3A8A");
        tbl += `<w:tr><w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/></w:tcPr>${leftCell}</w:tc><w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/></w:tcPr>${rightCell}</w:tc></w:tr>`;
      }
      tbl += "</w:tbl>";
      bodyXml.push(tbl);
    } else {
      for (const para of doc.paragraphs) {
        if (para.kind === "hr" || para.kind === "code" || para.skipTranslation) {
          bodyXml.push(renderSingleBlockXml(para, false));
          continue;
        }
        if (mode === "translated") {
          bodyXml.push(renderSingleBlockXml(para, true));
        } else {
          bodyXml.push(renderSingleBlockXml(para, false));
          if (hasParagraphTranslation(para, translations)) {
            bodyXml.push(renderSingleBlockXml(para, true, "1E3A8A"));
          }
        }
      }
    }
    const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;
    const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
    const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W_NS}">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei"/>
        <w:sz w:val="22"/>
        <w:color w:val="1E293B"/>
      </w:rPr>
    </w:rPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="36"/><w:color w:val="0F172A"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="30"/><w:color w:val="0F172A"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="26"/><w:color w:val="1E293B"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="24"/><w:color w:val="334155"/></w:rPr></w:style>
</w:styles>`;
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W_NS}">
  <w:body>
    ${bodyXml.join("\n    ")}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;
    const zip = new JSZip();
    zip.file("[Content_Types].xml", contentTypesXml);
    zip.file("_rels/.rels", rootRelsXml);
    zip.file("word/_rels/document.xml.rels", docRelsXml);
    zip.file("word/styles.xml", stylesXml);
    zip.file("word/document.xml", documentXml);
    return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  }
  function exportMarkdownText(params) {
    const { doc, translations, mode } = params;
    const lines = [];
    if (mode !== "translated") {
      lines.push(`# ${doc.fileName}`);
      lines.push("");
      lines.push(`> Exported offline by Lumina Translate${params.appVersion ? ` v${params.appVersion}` : ""} · ${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}`);
      lines.push("");
    }
    const formatMdTable = (para, useTrans) => {
      const { rows, cols } = getTableDimensions(para);
      const aligns = para.tableAligns || [];
      const out = [];
      for (let r = 0; r < rows; r++) {
        const cells = [];
        for (let c = 0; c < cols; c++) {
          const val = getTableCellText(para, r, c, translations, useTrans);
          cells.push(val.replace(/\|/g, "\\|"));
        }
        out.push(`| ${cells.join(" | ")} |`);
        if (r === 0 && para.tableHasHeader) {
          const sep = Array.from({ length: cols }, (_, c) => {
            const a = aligns[c] || "left";
            if (a === "center") return ":---:";
            if (a === "right") return "---:";
            return ":---";
          });
          out.push(`| ${sep.join(" | ")} |`);
        }
      }
      return out;
    };
    for (const para of doc.paragraphs) {
      if (para.kind === "hr") {
        lines.push("---", "");
        continue;
      }
      if (para.kind === "code") {
        lines.push(`\`\`\`${para.codeLang || ""}`, para.text, "```", "");
        continue;
      }
      if (para.kind === "math") {
        const origLatex = para.mathLatex || para.text;
        const transLatex = getParagraphTranslatedText(para, translations, true);
        if (mode === "translated") {
          lines.push(`$$${transLatex}$$`, "");
        } else {
          lines.push(`$$${origLatex}$$`, "");
          if (!para.skipTranslation && hasParagraphTranslation(para, translations) && transLatex !== origLatex) {
            lines.push(`$$${transLatex}$$`, "");
          }
        }
        continue;
      }
      const mdTblDim = getTableDimensions(para);
      if (para.kind === "table" && mdTblDim.rows > 0 && mdTblDim.cols > 0) {
        if (mode === "translated") {
          lines.push(...formatMdTable(para, true), "");
        } else {
          lines.push(...formatMdTable(para, false), "");
          if (hasParagraphTranslation(para, translations)) {
            lines.push(...formatMdTable(para, true), "");
          }
        }
        continue;
      }
      const translated = getParagraphTranslatedText(para, translations, true);
      const hasTrans = hasParagraphTranslation(para, translations);
      if (para.kind === "heading") {
        const prefix = "#".repeat(Math.min(6, Math.max(1, para.headingLevel || 2)));
        if (mode === "translated") {
          lines.push(`${prefix} ${translated}`, "");
        } else {
          lines.push(`${prefix} ${para.text}`);
          if (hasTrans) lines.push("", `> ${translated}`);
          lines.push("");
        }
        continue;
      }
      if (para.kind === "list-item") {
        const indent = "  ".repeat(para.listDepth || 0);
        const rawMarker = para.listMarker || "•";
        const mdMarker = rawMarker === "•" ? "*" : rawMarker === "☐" ? "- [ ]" : rawMarker === "☑" ? "- [x]" : rawMarker;
        if (mode === "translated") {
          lines.push(`${indent}${mdMarker} ${translated}`);
        } else {
          lines.push(`${indent}${mdMarker} ${para.text}`);
          if (hasTrans) lines.push(`${indent}  > ${translated}`);
        }
        lines.push("");
        continue;
      }
      if (para.kind === "blockquote") {
        if (mode === "translated") {
          lines.push(`> ${translated}`, "");
        } else {
          lines.push(`> ${para.text}`);
          if (hasTrans) lines.push(`>`, `> ${translated}`);
          lines.push("");
        }
        continue;
      }
      if (mode === "translated") {
        lines.push(translated, "");
      } else {
        lines.push(para.text);
        if (hasTrans) lines.push("", `> ${translated}`);
        lines.push("");
      }
    }
    return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
  }
  function exportPlainText(params) {
    const { doc, translations, mode } = params;
    const blocks = [];
    for (const para of doc.paragraphs) {
      if (para.kind === "hr") {
        blocks.push("----------------------------------------");
        continue;
      }
      if (para.kind === "code") {
        blocks.push(para.text);
        continue;
      }
      const txtDim = getTableDimensions(para);
      if (para.kind === "table" && txtDim.rows > 0 && txtDim.cols > 0) {
        const renderTbl = (useTrans) => {
          const rows = [];
          for (let r = 0; r < txtDim.rows; r++) {
            const cols = [];
            for (let c = 0; c < txtDim.cols; c++) {
              const raw = getTableCellText(para, r, c, translations, useTrans);
              cols.push(stripInlineMarkdownToPlain(raw));
            }
            rows.push(cols.join("	"));
          }
          return rows.join("\n");
        };
        if (mode === "translated") {
          blocks.push(renderTbl(true));
        } else {
          blocks.push(renderTbl(false));
          if (hasParagraphTranslation(para, translations)) blocks.push(renderTbl(true));
        }
        continue;
      }
      const isMd = Boolean(para.isMarkdown || doc.richMarkdown || doc.format === "md");
      const orig = isMd ? stripInlineMarkdownToPlain(para.text) : para.text;
      const trRaw = getParagraphTranslatedText(para, translations, true);
      const tr = isMd ? stripInlineMarkdownToPlain(trRaw) : trRaw;
      const prefix = para.kind === "list-item" ? `${"  ".repeat(para.listDepth || 0)}${para.listMarker || "•"} ` : "";
      if (mode === "translated" || para.skipTranslation) {
        blocks.push(`${prefix}${para.skipTranslation ? orig : tr}`);
      } else {
        blocks.push(`${prefix}${orig}`);
        if (hasParagraphTranslation(para, translations)) {
          blocks.push(`${prefix}${tr}`);
        }
      }
    }
    return blocks.join("\n\n").trim() + "\n";
  }
  function escapeHtml(str) {
    return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function renderInlineMarkdownToSafeHtml(text, isMarkdown, katex) {
    if (!isMarkdown) return escapeHtml(text);
    const tokens = tokenizeInlineMarkdown(text);
    const renderList = (list) => list.map((tok) => {
      if (tok.type === "text") return escapeHtml(tok.text);
      if (tok.type === "code") return `<code>${escapeHtml(tok.text)}</code>`;
      if (tok.type === "math") {
        if (katex) {
          try {
            return `<span class="katex-inline">${katex.renderToString(normalizeLatexForKatex(tok.latex), {
              displayMode: false,
              throwOnError: false,
              strict: "ignore",
              trust: false
            })}</span>`;
          } catch {
          }
        }
        return `<code class="math-fallback">${escapeHtml(tok.latex)}</code>`;
      }
      if (tok.type === "strong") return `<strong>${renderList(tok.children)}</strong>`;
      if (tok.type === "em") return `<em>${renderList(tok.children)}</em>`;
      if (tok.type === "del") return `<del>${renderList(tok.children)}</del>`;
      if (tok.type === "link") {
        return `<a href="${escapeHtml(tok.href)}" target="_blank" rel="noopener noreferrer">${renderList(tok.children)}</a>`;
      }
      return "";
    }).join("");
    return renderList(tokens);
  }
  function exportStandaloneHtml(params) {
    const { doc, translations, mode, katex, katexCssText, autoPrintToolbar } = params;
    const renderBlockHtml = (para, useTrans, extraClass = "") => {
      const isMd = Boolean(para.isMarkdown || doc.richMarkdown || doc.format === "md");
      if (para.kind === "hr") return '<hr class="doc-hr" />';
      if (para.kind === "code") {
        return `<pre class="doc-code"><code>${escapeHtml(para.text)}</code></pre>`;
      }
      if (para.kind === "math") {
        const latex = useTrans ? getParagraphTranslatedText(para, translations, true) : para.mathLatex || para.text;
        let inner = `<code>${escapeHtml(latex)}</code>`;
        if (katex) {
          try {
            inner = katex.renderToString(normalizeLatexForKatex(latex), {
              displayMode: true,
              throwOnError: false,
              strict: "ignore",
              trust: false
            });
          } catch {
          }
        }
        return `<div class="doc-math ${extraClass}">${inner}</div>`;
      }
      const { rows, cols } = getTableDimensions(para);
      if (para.kind === "table" && rows > 0 && cols > 0) {
        const aligns = para.tableAligns || [];
        let html = `<div class="doc-table-wrap ${extraClass}"><table class="doc-table">`;
        for (let r = 0; r < rows; r++) {
          const isHead = Boolean(para.tableHasHeader) && r === 0;
          if (r === 0 && isHead) html += "<thead>";
          if (r === 1 && para.tableHasHeader || r === 0 && !para.tableHasHeader) html += "<tbody>";
          html += "<tr>";
          for (let c = 0; c < cols; c++) {
            const text = getTableCellText(para, r, c, translations, useTrans);
            const tag = isHead ? "th" : "td";
            const align = aligns[c] || "left";
            html += `<${tag} style="text-align:${align}">${renderInlineMarkdownToSafeHtml(text, isMd, katex)}</${tag}>`;
          }
          html += "</tr>";
          if (r === 0 && isHead) html += "</thead>";
        }
        html += "</tbody></table></div>";
        return html;
      }
      const content = useTrans ? getParagraphTranslatedText(para, translations, true) : para.text;
      const inlineHtml = renderInlineMarkdownToSafeHtml(content, isMd, katex);
      if (para.kind === "heading") {
        const lvl = Math.min(4, Math.max(1, para.headingLevel || 2));
        return `<h${lvl} class="doc-h${lvl} ${extraClass}">${inlineHtml}</h${lvl}>`;
      }
      if (para.kind === "blockquote") {
        return `<blockquote class="doc-quote ${extraClass}">${inlineHtml}</blockquote>`;
      }
      if (para.kind === "list-item") {
        const padLeft = (para.listDepth || 0) * 20;
        return `<div class="doc-li ${extraClass}" style="padding-left:${padLeft}px"><span class="doc-li-marker">${escapeHtml(para.listMarker || "•")}</span><div class="doc-li-body">${inlineHtml}</div></div>`;
      }
      return `<p class="doc-p ${extraClass}">${inlineHtml}</p>`;
    };
    let bodyInner = "";
    if (mode === "bilingual-side") {
      const rowsHtml = doc.paragraphs.map((para) => {
        if (para.kind === "hr") return '<div class="side-full"><hr class="doc-hr" /></div>';
        if (para.kind === "code" || para.skipTranslation) {
          return `<div class="side-full">${renderBlockHtml(para, false)}</div>`;
        }
        return `<div class="side-row"><div class="side-col src">${renderBlockHtml(para, false)}</div><div class="side-col tgt">${renderBlockHtml(para, true, "is-trans")}</div></div>`;
      }).join("\n");
      bodyInner = `<div class="side-grid"><div class="side-row head"><div class="side-col">原文 · Source</div><div class="side-col">译文 · Translation</div></div>${rowsHtml}</div>`;
    } else {
      bodyInner = doc.paragraphs.map((para) => {
        if (para.kind === "hr" || para.kind === "code" || para.skipTranslation) {
          return renderBlockHtml(para, false);
        }
        if (mode === "translated") {
          return renderBlockHtml(para, true);
        }
        const origHtml = renderBlockHtml(para, false, "is-orig");
        const transHtml = hasParagraphTranslation(para, translations) ? renderBlockHtml(para, true, "is-trans-stacked") : "";
        return `<section class="stacked-pair">${origHtml}${transHtml}</section>`;
      }).join("\n");
    }
    const toolbarHtml = autoPrintToolbar ? `<div class="print-toolbar"><span>Lumina 离线排版导出 · ${escapeHtml(doc.fileName)}</span><button type="button" onclick="window.print()">打印 / 另存为 PDF</button></div>` : "";
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(doc.fileName)} — Lumina 离线导出</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    background: #f8fafc;
    color: #0f172a;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
    line-height: 1.75;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .print-toolbar {
    position: sticky;
    top: 0;
    z-index: 50;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 24px;
    background: rgba(15, 23, 42, 0.92);
    color: #fff;
    font-size: 13px;
  }
  .print-toolbar button {
    border: none;
    border-radius: 8px;
    padding: 7px 14px;
    background: #2563eb;
    color: #fff;
    font-weight: 600;
    cursor: pointer;
  }
  .page-wrap {
    max-width: ${mode === "bilingual-side" ? "1120px" : "820px"};
    margin: 28px auto;
    padding: 36px 42px;
    background: #fff;
    border-radius: 14px;
    box-shadow: 0 4px 24px rgba(15, 23, 42, 0.06);
  }
  .doc-h1 { font-size: 24px; font-weight: 700; margin: 20px 0 12px; line-height: 1.35; break-after: avoid; }
  .doc-h2 { font-size: 19px; font-weight: 650; margin: 18px 0 10px; line-height: 1.4; break-after: avoid; }
  .doc-h3 { font-size: 16px; font-weight: 650; margin: 15px 0 8px; line-height: 1.45; break-after: avoid; }
  .doc-h4 { font-size: 14.5px; font-weight: 600; margin: 12px 0 6px; break-after: avoid; }
  .doc-p { margin: 8px 0 12px; font-size: 14.5px; }
  .doc-hr { border: none; border-top: 1px solid #e2e8f0; margin: 18px 0; }
  .doc-quote { margin: 10px 0; padding: 8px 14px; border-left: 3px solid #3b82f6; background: #f8fafc; border-radius: 0 8px 8px 0; color: #334155; }
  .doc-code { margin: 12px 0; padding: 14px 16px; border-radius: 10px; background: #f1f5f9; border: 1px solid #e2e8f0; overflow-x: auto; font-size: 12.5px; line-height: 1.6; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; break-inside: avoid; }
  code { padding: 1px 5px; border-radius: 5px; background: #f1f5f9; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.88em; color: #1d4ed8; }
  .doc-code code { padding: 0; background: transparent; color: #0f172a; }
  .doc-math { margin: 12px 0; padding: 14px 16px; border-radius: 10px; background: #f8fafc; border: 1px solid #e2e8f0; overflow-x: auto; text-align: center; break-inside: avoid; }
  .doc-li { display: flex; align-items: flex-start; gap: 8px; margin: 6px 0; font-size: 14.5px; }
  .doc-li-marker { color: #2563eb; font-weight: 600; flex-shrink: 0; }
  .doc-li-body { flex: 1; min-width: 0; }
  .doc-table-wrap { margin: 14px 0; overflow-x: auto; break-inside: avoid; }
  .doc-table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  .doc-table th, .doc-table td { border: 1px solid #cbd5e1; padding: 8px 11px; vertical-align: top; }
  .doc-table th { background: #f1f5f9; font-weight: 600; }
  .stacked-pair { margin-bottom: 14px; break-inside: avoid; }
  .is-trans-stacked { color: #1e3a8a; border-left: 2.5px solid #93c5fd; padding-left: 12px; margin-top: 4px; }
  .side-grid { border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; }
  .side-row { display: grid; grid-template-columns: 1fr 1fr; border-bottom: 1px solid #e2e8f0; break-inside: avoid; }
  .side-row:last-child { border-bottom: none; }
  .side-row.head { background: #f1f5f9; font-size: 12px; font-weight: 650; color: #475569; }
  .side-col { padding: 12px 16px; min-width: 0; }
  .side-col:first-child { border-right: 1px solid #e2e8f0; }
  .side-col.tgt { color: #1e3a8a; background: #fafcff; }
  .side-full { padding: 10px 16px; border-bottom: 1px solid #e2e8f0; }
  .katex .mord.text, .katex .text { font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; }
  @media print {
    body { background: #fff; }
    .print-toolbar { display: none !important; }
    .page-wrap { max-width: none; margin: 0; padding: 0; box-shadow: none; border-radius: 0; }
  }
  ${katexCssText || ""}
</style>
</head>
<body>
  ${toolbarHtml}
  <main class="page-wrap">
    ${bodyInner}
  </main>
</body>
</html>`;
  }
  function buildExportFileName(sourceFileName, format, mode, sourceFormat) {
    const base = sourceFileName.replace(/\.[^.]+$/, "") || "lumina-document";
    const resolvedExt = format === "original" ? sourceFormat : format === "pdf-print" ? "html" : format;
    const modeTag = mode === "translated" ? "translated" : mode === "bilingual-side" ? "bilingual-side" : "bilingual";
    return `${base}-${modeTag}.${resolvedExt}`;
  }

  // src/shared/earTraining/index.ts
  var earTraining_exports = {};
  __export(earTraining_exports, {
    DEFAULT_EAR_TRAINING_CONFIG: () => DEFAULT_EAR_TRAINING_CONFIG,
    EAR_TRAINING_PRESETS: () => EAR_TRAINING_PRESETS,
    applyEarPreset: () => applyEarPreset,
    buildSpokenSpelling: () => buildSpokenSpelling,
    buildWordPlaybackSteps: () => buildWordPlaybackSteps,
    computeForgettingRiskScore: () => computeForgettingRiskScore,
    encodePcm16Wav: () => encodePcm16Wav,
    estimateEarSessionSeconds: () => estimateEarSessionSeconds,
    exportEarTrainingWav: () => exportEarTrainingWav,
    formatSpokenGloss: () => formatSpokenGloss,
    normalizeEarTrainingConfig: () => normalizeEarTrainingConfig,
    orderEarTrainingQueue: () => orderEarTrainingQueue,
    resolveWordExample: () => resolveWordExample
  });
  var EAR_TRAINING_PRESETS = {
    commute: {
      id: "commute",
      label: "通勤速刷",
      desc: "词×2 → 释义×1 · 紧凑高效",
      patch: {
        preset: "commute",
        wordCount: 2,
        wordAccent: "en-US",
        spellCount: 0,
        thinkGapMs: 0,
        glossCount: 1,
        exampleEnCount: 0,
        exampleZhCount: 0,
        stepGapMs: 320,
        wordGapMs: 700,
        blindMask: false
      }
    },
    deep: {
      id: "deep",
      label: "深度精听",
      desc: "词×2(美英交替) → 释义×1 → 英例×2 → 中例×1",
      patch: {
        preset: "deep",
        wordCount: 2,
        wordAccent: "alternate",
        spellCount: 0,
        thinkGapMs: 0,
        glossCount: 1,
        exampleEnCount: 2,
        exampleZhCount: 1,
        stepGapMs: 420,
        wordGapMs: 950,
        blindMask: false
      }
    },
    blind: {
      id: "blind",
      label: "盲听自测",
      desc: "词×2 → 留白 2s 回忆 → 释义×1 → 英例×1",
      patch: {
        preset: "blind",
        wordCount: 2,
        wordAccent: "en-US",
        spellCount: 0,
        thinkGapMs: 2e3,
        glossCount: 1,
        exampleEnCount: 1,
        exampleZhCount: 0,
        stepGapMs: 400,
        wordGapMs: 900,
        blindMask: true
      }
    }
  };
  var DEFAULT_EAR_TRAINING_CONFIG = {
    ...EAR_TRAINING_PRESETS.deep.patch,
    speakingRate: 1,
    order: "sequential",
    loopMode: "loop",
    sleepMinutes: 0
  };
  function clampInt(val, min, max, fallback) {
    const n = Math.round(Number(val));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }
  function normalizeEarTrainingConfig(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const preset = src.preset === "commute" || src.preset === "deep" || src.preset === "blind" || src.preset === "custom" ? src.preset : DEFAULT_EAR_TRAINING_CONFIG.preset;
    const wordAccent = src.wordAccent === "en-US" || src.wordAccent === "en-GB" || src.wordAccent === "alternate" ? src.wordAccent : DEFAULT_EAR_TRAINING_CONFIG.wordAccent;
    const order = src.order === "sequential" || src.order === "shuffle" || src.order === "risk" ? src.order : DEFAULT_EAR_TRAINING_CONFIG.order;
    const loopMode = src.loopMode === "once" || src.loopMode === "loop" ? src.loopMode : "loop";
    const rawRate = Number(src.speakingRate);
    const speakingRate = Number.isFinite(rawRate) ? Math.round(Math.min(1.35, Math.max(0.75, rawRate)) * 20) / 20 : 1;
    return {
      preset,
      wordCount: clampInt(src.wordCount, 0, 5, DEFAULT_EAR_TRAINING_CONFIG.wordCount),
      wordAccent,
      spellCount: clampInt(src.spellCount, 0, 1, DEFAULT_EAR_TRAINING_CONFIG.spellCount),
      thinkGapMs: clampInt(src.thinkGapMs, 0, 4e3, DEFAULT_EAR_TRAINING_CONFIG.thinkGapMs),
      glossCount: clampInt(src.glossCount, 0, 3, DEFAULT_EAR_TRAINING_CONFIG.glossCount),
      exampleEnCount: clampInt(src.exampleEnCount, 0, 3, DEFAULT_EAR_TRAINING_CONFIG.exampleEnCount),
      exampleZhCount: clampInt(src.exampleZhCount, 0, 2, DEFAULT_EAR_TRAINING_CONFIG.exampleZhCount),
      stepGapMs: clampInt(src.stepGapMs, 150, 1500, DEFAULT_EAR_TRAINING_CONFIG.stepGapMs),
      wordGapMs: clampInt(src.wordGapMs, 300, 3e3, DEFAULT_EAR_TRAINING_CONFIG.wordGapMs),
      speakingRate,
      order,
      loopMode,
      sleepMinutes: clampInt(src.sleepMinutes, 0, 120, 0),
      blindMask: Boolean(src.blindMask)
    };
  }
  function applyEarPreset(current, presetId) {
    const preset = EAR_TRAINING_PRESETS[presetId] || EAR_TRAINING_PRESETS.deep;
    return {
      ...current,
      ...preset.patch
    };
  }
  function formatSpokenGloss(rawTranslation, word = "") {
    const raw = String(rawTranslation || "").trim();
    if (!raw) return "";
    if (word && raw.toLowerCase() === word.trim().toLowerCase()) return "";
    const lines = raw.split(/\r?\n+/).map(
      (line) => line.replace(/^\s*(?:n|v|vt|vi|adj|adv|prep|conj|pron|art|int|num|a|aux|pl)\.\s*/i, "").replace(/\[[^\]]*\]/g, "").replace(/\([^)]*\)/g, "").replace(/（[^）]*）/g, "").trim()
    ).filter(Boolean);
    if (lines.length === 0) return raw.slice(0, 42);
    const picked = lines.slice(0, 2).join("，");
    const trimmed = picked.replace(/[;；]+/g, "，").replace(/，{2,}/g, "，").trim();
    return trimmed.length > 52 ? trimmed.slice(0, 50) : trimmed;
  }
  function buildSpokenSpelling(word) {
    const letters = String(word || "").trim().toLowerCase().replace(/[^a-z]/g, "");
    if (!letters || letters.length > 26) return "";
    return letters.split("").join(", ");
  }
  function resolveWordExample(item) {
    const firstEx = Array.isArray(item.examples) ? item.examples.find((e) => e?.en && e.en.trim()) : null;
    const en = String(firstEx?.en || item.contextSentence || "").trim();
    const zh = String(firstEx?.zh || item.contextSentenceZh || "").trim();
    return { en, zh };
  }
  function buildWordPlaybackSteps(item, cfg) {
    const config = normalizeEarTrainingConfig(cfg);
    const steps = [];
    const word = String(item?.word || "").trim();
    if (!word) return steps;
    for (let i = 1; i <= config.wordCount; i++) {
      const lang = config.wordAccent === "alternate" ? i % 2 === 1 ? "en-US" : "en-GB" : config.wordAccent;
      steps.push({
        kind: "word",
        label: "单词朗读",
        text: word,
        lang,
        repeatIndex: i,
        repeatTotal: config.wordCount,
        accentTag: lang === "en-GB" ? "英音" : "美音"
      });
    }
    if (config.spellCount > 0) {
      const spelled = buildSpokenSpelling(word);
      if (spelled) {
        for (let i = 1; i <= config.spellCount; i++) {
          steps.push({
            kind: "spell",
            label: "字母拼读",
            text: spelled,
            lang: config.wordAccent === "en-GB" ? "en-GB" : "en-US",
            repeatIndex: i,
            repeatTotal: config.spellCount
          });
        }
      }
    }
    const spokenGloss = formatSpokenGloss(item.translation, word);
    const { en: exampleEn, zh: exampleZh } = resolveWordExample(item);
    if (config.thinkGapMs > 0 && (config.wordCount > 0 || config.spellCount > 0) && (config.glossCount > 0 && spokenGloss)) {
      steps.push({
        kind: "think",
        label: "盲听思考留白",
        text: "",
        lang: "",
        repeatIndex: 1,
        repeatTotal: 1,
        durationMs: config.thinkGapMs
      });
    }
    if (config.glossCount > 0 && spokenGloss) {
      for (let i = 1; i <= config.glossCount; i++) {
        steps.push({
          kind: "gloss",
          label: "中文释义",
          text: spokenGloss,
          lang: "zh-CN",
          repeatIndex: i,
          repeatTotal: config.glossCount
        });
      }
    }
    if (config.exampleEnCount > 0 && exampleEn) {
      const exLang = config.wordAccent === "en-GB" ? "en-GB" : "en-US";
      for (let i = 1; i <= config.exampleEnCount; i++) {
        steps.push({
          kind: "exampleEn",
          label: "英文例句",
          text: exampleEn,
          lang: exLang,
          repeatIndex: i,
          repeatTotal: config.exampleEnCount,
          accentTag: exLang === "en-GB" ? "英音" : "美音"
        });
      }
    }
    if (config.exampleZhCount > 0 && exampleZh) {
      for (let i = 1; i <= config.exampleZhCount; i++) {
        steps.push({
          kind: "exampleZh",
          label: "中文例句",
          text: exampleZh,
          lang: "zh-CN",
          repeatIndex: i,
          repeatTotal: config.exampleZhCount
        });
      }
    }
    if (steps.length === 0) {
      steps.push({
        kind: "word",
        label: "单词朗读",
        text: word,
        lang: "en-US",
        repeatIndex: 1,
        repeatTotal: 1,
        accentTag: "美音"
      });
    }
    return steps;
  }
  function computeForgettingRiskScore(item, now = Date.now()) {
    let score = 0;
    const status = item.status || "new";
    if (status === "learning") score += 45;
    else if (status === "new") score += 30;
    else if (status === "mastered") score -= 40;
    if (typeof item.nextReviewAt === "number" && item.nextReviewAt > 0 && item.nextReviewAt <= now) {
      const overdueDays = Math.min(30, (now - item.nextReviewAt) / 864e5);
      score += 35 + overdueDays * 1.2;
    }
    if (typeof item.lapses === "number" && item.lapses > 0) {
      score += Math.min(30, item.lapses * 8);
    }
    if (typeof item.stability === "number" && item.stability > 0) {
      score += Math.max(0, 20 - Math.min(20, item.stability));
    }
    if (typeof item.lookupCount === "number" && item.lookupCount > 0) {
      score += Math.min(24, item.lookupCount * 4);
    }
    return score;
  }
  function orderEarTrainingQueue(items, order, now = Date.now()) {
    const copy = [...items];
    if (order === "shuffle") {
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    }
    if (order === "risk") {
      return copy.sort((a, b) => computeForgettingRiskScore(b, now) - computeForgettingRiskScore(a, now));
    }
    return copy;
  }
  function estimateEarSessionSeconds(items, cfg) {
    const config = normalizeEarTrainingConfig(cfg);
    const rate = config.speakingRate || 1;
    let totalSec = 0;
    for (const item of items) {
      const steps = buildWordPlaybackSteps(item, config);
      for (const s of steps) {
        if (s.kind === "think") {
          totalSec += (s.durationMs || 0) / 1e3;
        } else if (s.kind === "word") {
          totalSec += 0.85 / rate;
        } else if (s.kind === "spell") {
          totalSec += Math.max(1.2, s.text.length * 0.14) / rate;
        } else if (s.kind === "gloss") {
          totalSec += Math.max(1.1, s.text.length * 0.16) / rate;
        } else {
          totalSec += Math.max(2, s.text.length * 0.075) / rate;
        }
        totalSec += config.stepGapMs / 1e3;
      }
      totalSec += config.wordGapMs / 1e3;
    }
    return Math.round(totalSec);
  }
  function encodePcm16Wav(samples, sampleRate = 24e3) {
    const numChannels = 1;
    const bitsPerSample = 16;
    const blockAlign = numChannels * (bitsPerSample / 8);
    const byteRate = sampleRate * blockAlign;
    const dataSize = samples.length * 2;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);
    const writeStr = (offset2, s) => {
      for (let i = 0; i < s.length; i++) {
        view.setUint8(offset2 + i, s.charCodeAt(i));
      }
    };
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitsPerSample, true);
    writeStr(36, "data");
    view.setUint32(40, dataSize, true);
    let offset = 44;
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), true);
      offset += 2;
    }
    return new Uint8Array(buffer);
  }
  function resampleMonoLinear(input, fromRate, toRate) {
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
  function mixAudioBufferToMono(buf, targetRate) {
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
  async function exportEarTrainingWav(options) {
    const sampleRate = options.sampleRate || 24e3;
    const cfg = normalizeEarTrainingConfig(options.config);
    const items = options.items || [];
    if (items.length === 0) {
      throw new Error("没有可导出的磨耳朵词条");
    }
    const AudioCtx = typeof window !== "undefined" ? window.AudioContext || window.webkitAudioContext : void 0;
    if (!AudioCtx) {
      throw new Error("当前浏览器不支持 Web Audio 本地音频拼接");
    }
    const ctx = new AudioCtx();
    const decodedCache = /* @__PURE__ */ new Map();
    const chunks = [];
    let totalSamples = 0;
    let clipCount = 0;
    const pushSilence = (ms) => {
      const count = Math.max(0, Math.round(ms / 1e3 * sampleRate));
      if (count > 0) {
        chunks.push(new Float32Array(count));
        totalSamples += count;
      }
    };
    try {
      for (let wi = 0; wi < items.length; wi++) {
        if (options.signal?.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        const item = items[wi];
        options.onProgress?.(wi, items.length, item.word);
        const steps = buildWordPlaybackSteps(item, cfg);
        for (let si = 0; si < steps.length; si++) {
          if (options.signal?.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }
          const step = steps[si];
          if (step.kind === "think") {
            pushSilence(step.durationMs || cfg.thinkGapMs);
            continue;
          }
          if (!step.text || !step.lang) continue;
          const cacheKey = `${step.lang}|${cfg.speakingRate}|${step.text}`;
          let pcm = decodedCache.get(cacheKey) || null;
          if (!pcm) {
            const bytes = await options.fetchTtsBytes(step.text, step.lang, cfg.speakingRate);
            if (bytes && bytes.byteLength > 0) {
              const copyBuf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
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
          if (si < steps.length - 1 && steps[si + 1]?.kind !== "think") {
            pushSilence(cfg.stepGapMs);
          }
        }
        if (wi < items.length - 1) {
          pushSilence(cfg.wordGapMs);
        }
      }
      options.onProgress?.(items.length, items.length, "正在封装本地 WAV 音频…");
    } finally {
      try {
        await ctx.close();
      } catch {
      }
    }
    if (totalSamples === 0) {
      throw new Error("未能合成任何有效语音片段，请检查网络或切换语音引擎后重试");
    }
    const merged = new Float32Array(totalSamples);
    let cursor = 0;
    for (const c of chunks) {
      merged.set(c, cursor);
      cursor += c.length;
    }
    const wavBytes = encodePcm16Wav(merged, sampleRate);
    const blob = new Blob([wavBytes.buffer], { type: "audio/wav" });
    return {
      blob,
      durationSec: Math.round(totalSamples / sampleRate * 10) / 10,
      wordCount: items.length,
      clipCount
    };
  }

  // src/shared/lookupHistory.ts
  var lookupHistory_exports = {};
  __export(lookupHistory_exports, {
    DEFAULT_LOOKUP_HISTORY_MAX: () => DEFAULT_LOOKUP_HISTORY_MAX,
    createLookupHistory: () => createLookupHistory,
    enterFreshLookupSlot: () => enterFreshLookupSlot,
    formatHistoryPreview: () => formatHistoryPreview,
    getLookupHistoryMeta: () => getLookupHistoryMeta,
    normalizeLookupHistoryKey: () => normalizeLookupHistoryKey,
    pushLookupHistory: () => pushLookupHistory,
    restoreLookupHistory: () => restoreLookupHistory,
    stepLookupHistory: () => stepLookupHistory,
    updateLookupHistorySnapshot: () => updateLookupHistorySnapshot
  });
  var DEFAULT_LOOKUP_HISTORY_MAX = 25;
  function normalizeLookupHistoryKey(sourceText) {
    return String(sourceText || "").trim().replace(/\s+/g, " ").toLowerCase();
  }
  function formatHistoryPreview(text, maxChars = 16) {
    const compact = String(text || "").trim().replace(/\s+/g, " ");
    if (!compact) return "";
    const chars = Array.from(compact);
    if (chars.length <= maxChars) return compact;
    return `${chars.slice(0, maxChars).join("")}…`;
  }
  function createLookupHistory(maxSize = DEFAULT_LOOKUP_HISTORY_MAX) {
    return {
      entries: [],
      index: -1,
      maxSize: Math.max(2, Math.floor(maxSize) || DEFAULT_LOOKUP_HISTORY_MAX)
    };
  }
  function pushLookupHistory(state, sourceText, snapshot, now = Date.now()) {
    const cleanText = String(sourceText || "").trim();
    const key = normalizeLookupHistoryKey(cleanText);
    if (!key) return state;
    const current = state.index >= 0 && state.index < state.entries.length ? state.entries[state.index] : null;
    if (current && current.key === key) {
      const nextEntries = state.entries.slice();
      nextEntries[state.index] = {
        key,
        sourceText: cleanText,
        snapshot,
        updatedAt: now
      };
      return {
        ...state,
        entries: nextEntries
      };
    }
    const head = state.index >= 0 ? state.entries.slice(0, Math.min(state.entries.length, state.index + 1)) : [];
    const lastInHead = head.length > 0 ? head[head.length - 1] : null;
    if (lastInHead && lastInHead.key === key) {
      head[head.length - 1] = {
        key,
        sourceText: cleanText,
        snapshot,
        updatedAt: now
      };
      return {
        ...state,
        entries: head,
        index: head.length - 1
      };
    }
    head.push({
      key,
      sourceText: cleanText,
      snapshot,
      updatedAt: now
    });
    const overflow = head.length - state.maxSize;
    const trimmed = overflow > 0 ? head.slice(overflow) : head;
    return {
      ...state,
      entries: trimmed,
      index: trimmed.length - 1
    };
  }
  function enterFreshLookupSlot(state) {
    if (state.entries.length === 0) return state;
    return {
      ...state,
      index: state.entries.length
    };
  }
  function updateLookupHistorySnapshot(state, sourceText, updater, now = Date.now()) {
    const key = normalizeLookupHistoryKey(sourceText);
    if (!key || state.index < 0 || state.index >= state.entries.length) {
      return state;
    }
    const current = state.entries[state.index];
    if (!current || current.key !== key) {
      return state;
    }
    const nextEntries = state.entries.slice();
    nextEntries[state.index] = {
      ...current,
      snapshot: updater(current.snapshot),
      updatedAt: now
    };
    return {
      ...state,
      entries: nextEntries
    };
  }
  function stepLookupHistory(state, delta) {
    const targetIndex = state.index + delta;
    if (targetIndex < 0 || targetIndex >= state.entries.length) {
      return { state, entry: null };
    }
    const nextState = {
      ...state,
      index: targetIndex
    };
    return {
      state: nextState,
      entry: nextState.entries[targetIndex] ?? null
    };
  }
  function getLookupHistoryMeta(state) {
    const size = state.entries.length;
    const index = state.index;
    const canBack = index > 0 && index <= size;
    const canForward = index >= 0 && index < size - 1;
    const prevEntry = canBack ? state.entries[index - 1] : null;
    const nextEntry = canForward ? state.entries[index + 1] : null;
    const currentEntry = index >= 0 && index < size ? state.entries[index] : null;
    return {
      canBack,
      canForward,
      prevEntry,
      nextEntry,
      currentEntry,
      backPreview: prevEntry ? formatHistoryPreview(prevEntry.sourceText) : "",
      forwardPreview: nextEntry ? formatHistoryPreview(nextEntry.sourceText) : "",
      size,
      index
    };
  }
  function restoreLookupHistory(raw, maxSize = DEFAULT_LOOKUP_HISTORY_MAX) {
    const base = createLookupHistory(maxSize);
    if (!raw || typeof raw !== "object") return base;
    const obj = raw;
    if (!Array.isArray(obj.entries)) return base;
    const validEntries = [];
    for (const item of obj.entries) {
      if (!item || typeof item !== "object") continue;
      const rec = item;
      const cleanText = String(rec.sourceText || "").trim();
      const key = normalizeLookupHistoryKey(cleanText);
      if (!key) continue;
      validEntries.push({
        key,
        sourceText: cleanText,
        snapshot: rec.snapshot,
        updatedAt: typeof rec.updatedAt === "number" ? rec.updatedAt : Date.now()
      });
    }
    const trimmed = validEntries.length > base.maxSize ? validEntries.slice(validEntries.length - base.maxSize) : validEntries;
    if (trimmed.length === 0) return base;
    const rawIndex = typeof obj.index === "number" ? Math.floor(obj.index) : trimmed.length - 1;
    const adjustedIndex = validEntries.length > base.maxSize ? rawIndex - (validEntries.length - base.maxSize) : rawIndex;
    const clampedIndex = Math.max(0, Math.min(trimmed.length - 1, adjustedIndex));
    return {
      entries: trimmed,
      index: clampedIndex,
      maxSize: base.maxSize
    };
  }

  // src/shared/defaultFavorite.ts
  var defaultFavorite_exports = {};
  __export(defaultFavorite_exports, {
    PERSONAL_BOOK_ID: () => PERSONAL_BOOK_ID,
    PERSONAL_BOOK_NAME: () => PERSONAL_BOOK_NAME,
    PRESET_WORDBOOK_CATALOG: () => PRESET_WORDBOOK_CATALOG,
    applyPresetBookOverride: () => applyPresetBookOverride,
    getNextDefaultBookIdOnDelete: () => getNextDefaultBookIdOnDelete,
    getPresetWordbookMeta: () => getPresetWordbookMeta,
    isPresetWordbookId: () => isPresetWordbookId,
    isWordInPresetBook: () => isWordInPresetBook,
    normalizeFavoriteWordKey: () => normalizeFavoriteWordKey,
    resolveDefaultFavoriteBookMeta: () => resolveDefaultFavoriteBookMeta,
    resolveEffectiveDefaultBookId: () => resolveEffectiveDefaultBookId,
    sanitizePresetOverride: () => sanitizePresetOverride,
    toggleWordInPresetBookOverride: () => toggleWordInPresetBookOverride
  });
  var PERSONAL_BOOK_ID = "my-favorites";
  var PERSONAL_BOOK_NAME = "我的生词本";
  var PRESET_WORDBOOK_CATALOG = Object.freeze([
    { id: "preset-primary", name: "小学核心词汇", category: "k12" },
    { id: "preset-junior", name: "初中中考核心词", category: "k12" },
    { id: "preset-senior", name: "高中高考核心词", category: "k12" },
    { id: "preset-cet4", name: "大学英语四级 (CET-4)", category: "university" },
    { id: "preset-cet6", name: "大学英语六级 (CET-6)", category: "university" },
    { id: "preset-kaoyan", name: "考研英语核心词", category: "university" },
    { id: "preset-toefl", name: "托福核心词汇 (TOEFL)", category: "abroad" },
    { id: "preset-toefl-xdf", name: "新东方托福核心 · 词以类记", category: "abroad" },
    { id: "preset-ielts", name: "雅思核心词汇 (IELTS)", category: "abroad" },
    { id: "preset-gre", name: "GRE 红宝书精选", category: "abroad" },
    { id: "preset-toeic", name: "托业商务全量词 (TOEIC)", category: "career" }
  ]);
  function normalizeFavoriteWordKey(text) {
    return String(text || "").trim().replace(/^[\s"'`“”‘’.,!?;:()[\]{}<>]+|[\s"'`“”‘’.,!?;:()[\]{}<>]+$/g, "").replace(/\s+/g, " ").toLowerCase();
  }
  function getPresetWordbookMeta(bookId, extraPresetBooks) {
    const clean = String(bookId || "").trim();
    if (!clean) return null;
    if (Array.isArray(extraPresetBooks)) {
      const found = extraPresetBooks.find((b) => b && b.id === clean);
      if (found) {
        return {
          id: found.id,
          name: String(found.name || clean),
          category: "preset"
        };
      }
    }
    const hit = PRESET_WORDBOOK_CATALOG.find((b) => b.id === clean);
    return hit ? { ...hit } : null;
  }
  function isPresetWordbookId(bookId, extraPresetBooks) {
    return getPresetWordbookMeta(bookId, extraPresetBooks) !== null;
  }
  function resolveEffectiveDefaultBookId(wantedId, customBooks = [], presetBooks = PRESET_WORDBOOK_CATALOG) {
    const clean = String(wantedId || "").trim();
    if (!clean || clean === PERSONAL_BOOK_ID) return PERSONAL_BOOK_ID;
    if (Array.isArray(customBooks) && customBooks.some((b) => b && b.id === clean)) {
      return clean;
    }
    if (Array.isArray(presetBooks) && presetBooks.some((b) => b && b.id === clean)) {
      return clean;
    }
    if (PRESET_WORDBOOK_CATALOG.some((b) => b.id === clean)) {
      return clean;
    }
    return PERSONAL_BOOK_ID;
  }
  function resolveDefaultFavoriteBookMeta(wantedId, customBooks = [], presetBooks = PRESET_WORDBOOK_CATALOG) {
    const clean = String(wantedId || "").trim();
    if (!clean || clean === PERSONAL_BOOK_ID) {
      return { id: PERSONAL_BOOK_ID, name: PERSONAL_BOOK_NAME, kind: "personal" };
    }
    const custom = Array.isArray(customBooks) ? customBooks.find((b) => b && b.id === clean) : void 0;
    if (custom) {
      return {
        id: custom.id,
        name: String(custom.name || "自定义单词本"),
        kind: "custom"
      };
    }
    const preset = getPresetWordbookMeta(clean, presetBooks);
    if (preset) {
      return {
        id: preset.id,
        name: preset.name,
        kind: "preset"
      };
    }
    return { id: PERSONAL_BOOK_ID, name: PERSONAL_BOOK_NAME, kind: "personal" };
  }
  function sanitizePresetOverride(raw) {
    const obj = raw && typeof raw === "object" ? raw : {};
    const added = [];
    const addedSeen = /* @__PURE__ */ new Set();
    if (Array.isArray(obj.added)) {
      for (const item of obj.added) {
        const w = Array.isArray(item) ? String(item[0] || "").trim() : String(item || "").trim();
        const ch = Array.isArray(item) ? String(item[1] || "划词收藏").trim() : "划词收藏";
        const key = normalizeFavoriteWordKey(w);
        if (!key || addedSeen.has(key)) continue;
        addedSeen.add(key);
        added.push([w, ch || "划词收藏"]);
      }
    }
    const removed = [];
    const removedSeen = /* @__PURE__ */ new Set();
    if (Array.isArray(obj.removed)) {
      for (const item of obj.removed) {
        const key = normalizeFavoriteWordKey(item);
        if (!key || removedSeen.has(key)) continue;
        removedSeen.add(key);
        removed.push(key);
      }
    }
    return { added, removed };
  }
  function applyPresetBookOverride(baseWords, override) {
    const clean = sanitizePresetOverride(override);
    if (clean.added.length === 0 && clean.removed.length === 0) {
      return Array.isArray(baseWords) ? baseWords.slice() : [];
    }
    const removedSet = new Set(clean.removed);
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    for (const [w, ch] of clean.added) {
      const key = normalizeFavoriteWordKey(w);
      if (!key || removedSet.has(key) || seen.has(key)) continue;
      seen.add(key);
      out.push([w, ch || "划词收藏"]);
    }
    for (const item of baseWords || []) {
      const w = Array.isArray(item) ? item[0] : item;
      const key = normalizeFavoriteWordKey(w);
      if (!key || removedSet.has(key) || seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  }
  function isWordInPresetBook(params) {
    const key = normalizeFavoriteWordKey(params.word);
    if (!key) return false;
    const clean = sanitizePresetOverride(params.override);
    if (clean.removed.includes(key)) return false;
    if (clean.added.some(([w]) => normalizeFavoriteWordKey(w) === key)) return true;
    return Boolean(params.baseHasWord);
  }
  function toggleWordInPresetBookOverride(params) {
    const cleanWord = String(params.word || "").trim();
    const key = normalizeFavoriteWordKey(cleanWord);
    const current = sanitizePresetOverride(params.override);
    if (!key) {
      return {
        saved: false,
        nextOverride: current.added.length > 0 || current.removed.length > 0 ? current : null
      };
    }
    const currentlyPresent = isWordInPresetBook({
      word: cleanWord,
      baseHasWord: params.baseHasWord,
      override: current
    });
    let nextAdded = current.added.filter(([w]) => normalizeFavoriteWordKey(w) !== key);
    let nextRemoved = current.removed.filter((k) => k !== key);
    let saved;
    if (currentlyPresent) {
      saved = false;
      if (params.baseHasWord) {
        nextRemoved = [...nextRemoved, key];
      }
    } else {
      saved = true;
      if (!params.baseHasWord) {
        const ch = String(params.chapter || "划词收藏").trim().slice(0, 28) || "划词收藏";
        nextAdded = [[cleanWord, ch], ...nextAdded];
      }
    }
    const isEmpty = nextAdded.length === 0 && nextRemoved.length === 0;
    return {
      saved,
      nextOverride: isEmpty ? null : { added: nextAdded, removed: nextRemoved }
    };
  }
  function getNextDefaultBookIdOnDelete(currentDefaultId, deletedBookId) {
    const cur = String(currentDefaultId || "").trim() || PERSONAL_BOOK_ID;
    if (cur === deletedBookId) return PERSONAL_BOOK_ID;
    return cur;
  }

  // src/shared/coreBundleEntry.ts
  var LuminaCore = {
    version: "2.1.19",
    fsrs: fsrs_exports,
    lemma: lemma_exports,
    pdfLayout: columnLayout_exports,
    streaming: sseParser_exports,
    db: luminaDb_exports,
    markdown: markdown_exports,
    exporter: export_exports,
    earTraining: earTraining_exports,
    lookupHistory: lookupHistory_exports,
    defaultFavorite: defaultFavorite_exports
  };
  if (typeof globalThis !== "undefined") {
    globalThis.LuminaCore = LuminaCore;
  }
})();
