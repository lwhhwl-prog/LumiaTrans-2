/**
 * Lumina Translate v2.1 — Fast English Lemmatizer & Single-Pass Vocab Token Scanner
 * Supports irregular verbs/nouns/adjectives and regular morphological inflections
 * (-s/-es/-ies/-ves/-ed/-ing/-er/-est) in O(n) single-pass text scanning (<3ms).
 */

export const IRREGULAR_LEMMAS: Record<string, string> = {
  // Common irregular verbs
  am: 'be', is: 'be', are: 'be', was: 'be', were: 'be', been: 'be', being: 'be',
  arose: 'arise', arisen: 'arise', awoke: 'awake', awoken: 'awake',
  bore: 'bear', borne: 'bear', born: 'bear', beat: 'beat', beaten: 'beat',
  became: 'become', began: 'begin', begun: 'begin', bent: 'bend',
  bet: 'bet', bound: 'bind', bit: 'bite', bitten: 'bite', bled: 'bleed',
  blew: 'blow', blown: 'blow', broke: 'break', broken: 'break',
  bred: 'breed', brought: 'bring', built: 'build', burnt: 'burn',
  bought: 'buy', caught: 'catch', chose: 'choose', chosen: 'choose',
  clung: 'cling', came: 'come', crept: 'creep', dealt: 'deal',
  dug: 'dig', did: 'do', done: 'do', does: 'do', drew: 'draw', drawn: 'draw',
  dreamt: 'dream', drank: 'drink', drunk: 'drink', drove: 'drive', driven: 'drive',
  ate: 'eat', eaten: 'eat', fell: 'fall', fallen: 'fall', fed: 'feed',
  felt: 'feel', fought: 'fight', found: 'find', fled: 'flee', flung: 'fling',
  flew: 'fly', flown: 'fly', forbade: 'forbid', forbidden: 'forbid',
  forgot: 'forget', forgotten: 'forget', forgave: 'forgive', forgiven: 'forgive',
  froze: 'freeze', frozen: 'freeze', got: 'get', gotten: 'get',
  gave: 'give', given: 'give', went: 'go', gone: 'go', goes: 'go',
  ground: 'grind', grew: 'grow', grown: 'grow', hung: 'hang',
  had: 'have', has: 'have', heard: 'hear', hid: 'hide', hidden: 'hide',
  held: 'hold', kept: 'keep', knelt: 'kneel', knew: 'know', known: 'know',
  laid: 'lay', led: 'lead', leant: 'lean', leapt: 'leap', learnt: 'learn',
  left: 'leave', lent: 'lend', lay: 'lie', lain: 'lie', lit: 'light',
  lost: 'lose', made: 'make', meant: 'mean', met: 'meet',
  overcame: 'overcome', oversaw: 'oversee', overseen: 'oversee',
  overtook: 'overtake', overtaken: 'overtake',
  paid: 'pay', proven: 'prove', ran: 'run', said: 'say', saw: 'see', seen: 'see',
  sought: 'seek', sold: 'sell', sent: 'send', shook: 'shake', shaken: 'shake',
  shone: 'shine', shot: 'shoot', shown: 'show', shrank: 'shrink', shrunk: 'shrink',
  sang: 'sing', sung: 'sing', sank: 'sink', sunk: 'sink', sat: 'sit',
  slept: 'sleep', slid: 'slide', slung: 'sling', spoke: 'speak', spoken: 'speak',
  sped: 'speed', spent: 'spend', spun: 'spin', spat: 'spit',
  spoilt: 'spoil', sprang: 'spring', sprung: 'spring', stood: 'stand',
  stole: 'steal', stolen: 'steal', stuck: 'stick', stung: 'sting',
  stank: 'stink', stunk: 'stink', strode: 'stride', struck: 'strike',
  strung: 'string', strove: 'strive', striven: 'strive', swore: 'swear', sworn: 'swear',
  swept: 'sweep', swollen: 'swell', swam: 'swim', swum: 'swim', swung: 'swing',
  took: 'take', taken: 'take', taught: 'teach', tore: 'tear', torn: 'tear',
  told: 'tell', thought: 'think', threw: 'throw', thrown: 'throw',
  trod: 'tread', trodden: 'tread', underwent: 'undergo', undergone: 'undergo',
  understood: 'understand', undertook: 'undertake', undertaken: 'undertake',
  undid: 'undo', undone: 'undo', upheld: 'uphold',
  woke: 'wake', woken: 'wake', wore: 'wear', worn: 'wear',
  wove: 'weave', woven: 'weave', wept: 'weep', won: 'win',
  wound: 'wind', withdrew: 'withdraw', withdrawn: 'withdraw',
  withheld: 'withhold', withstood: 'withstand', wrung: 'wring',
  wrote: 'write', written: 'write',
  // Common irregular plurals & adjectives
  men: 'man', women: 'woman', children: 'child', feet: 'foot', teeth: 'tooth',
  geese: 'goose', mice: 'mouse', people: 'person', oxen: 'ox',
  analyses: 'analysis', axes: 'axis', bases: 'basis', crises: 'crisis',
  criteria: 'criterion', curricula: 'curriculum', data: 'datum',
  diagnoses: 'diagnosis', ellipses: 'ellipsis', formulae: 'formula',
  fungi: 'fungus', hypotheses: 'hypothesis', indices: 'index',
  matrices: 'matrix', media: 'medium', memoranda: 'memorandum',
  nuclei: 'nucleus', oases: 'oasis', phenomena: 'phenomenon',
  radii: 'radius', stimuli: 'stimulus', strata: 'stratum',
  syllabi: 'syllabus', symposia: 'symposium', synopses: 'synopsis',
  theses: 'thesis', vertices: 'vertex',
  better: 'good', best: 'good', worse: 'bad', worst: 'bad',
  farther: 'far', farthest: 'far', further: 'far', furthest: 'far',
  elder: 'old', eldest: 'old', less: 'little', least: 'little',
};

/**
 * Generate ordered canonical lemma candidates for an English surface word.
 * Always yields lowercase forms with the original word first.
 */
export function generateLemmaCandidates(rawWord: string): string[] {
  const lower = String(rawWord || '').trim().toLowerCase().replace(/^['’]+|['’]+$/g, '');
  if (!lower || !/^[a-z][a-z'-]*$/.test(lower)) return [];

  const out: string[] = [lower];
  const add = (candidate: string) => {
    if (candidate && candidate.length >= 2 && !out.includes(candidate)) {
      out.push(candidate);
    }
  };

  // Strip possessive 's
  if (lower.endsWith("'s") || lower.endsWith('’s')) {
    add(lower.slice(0, -2));
  }

  // Irregular lookup
  if (IRREGULAR_LEMMAS[lower]) {
    add(IRREGULAR_LEMMAS[lower]);
  }

  const len = lower.length;

  // Plurals & 3rd-person singular (-ies, -ves, -es, -s)
  if (len > 4 && lower.endsWith('ies')) {
    add(lower.slice(0, -3) + 'y');
  }
  if (len > 4 && lower.endsWith('ves')) {
    add(lower.slice(0, -3) + 'f');
    add(lower.slice(0, -3) + 'fe');
  }
  if (len > 3 && lower.endsWith('es')) {
    add(lower.slice(0, -2));
    add(lower.slice(0, -1));
  } else if (len > 2 && lower.endsWith('s') && !lower.endsWith('ss') && !lower.endsWith('us') && !lower.endsWith('is')) {
    add(lower.slice(0, -1));
  }

  // Past tense / participle (-ied, -ed)
  if (len > 4 && lower.endsWith('ied')) {
    add(lower.slice(0, -3) + 'y');
    add(lower.slice(0, -1)); // died -> die
  } else if (len > 3 && lower.endsWith('ed')) {
    const stem = lower.slice(0, -2);
    add(stem);
    add(stem + 'e');
    // Doubled final consonant: stopped -> stop, occurred -> occur
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      add(stem.slice(0, -1));
    }
    // panicked -> panic
    if (stem.endsWith('ck')) {
      add(stem.slice(0, -1));
    }
  }

  // Present participle / gerund (-ying, -ing)
  if (len > 4 && lower.endsWith('ying')) {
    add(lower.slice(0, -4) + 'ie');
    add(lower.slice(0, -3));
  } else if (len > 4 && lower.endsWith('ing')) {
    const stem = lower.slice(0, -3);
    add(stem);
    add(stem + 'e');
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      add(stem.slice(0, -1));
    }
    if (stem.endsWith('ck')) {
      add(stem.slice(0, -1));
    }
  }

  // Comparative / superlative (-ier/-iest, -er/-est)
  if (len > 4 && lower.endsWith('ier')) {
    add(lower.slice(0, -3) + 'y');
  } else if (len > 4 && lower.endsWith('er')) {
    const stem = lower.slice(0, -2);
    add(stem);
    add(stem + 'e');
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      add(stem.slice(0, -1));
    }
  }

  if (len > 5 && lower.endsWith('iest')) {
    add(lower.slice(0, -4) + 'y');
  } else if (len > 5 && lower.endsWith('est')) {
    const stem = lower.slice(0, -3);
    add(stem);
    add(stem + 'e');
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      add(stem.slice(0, -1));
    }
  }

  // Adverb (-ily / -ly)
  if (len > 5 && lower.endsWith('ily')) {
    add(lower.slice(0, -3) + 'y');
  } else if (len > 4 && lower.endsWith('ly')) {
    add(lower.slice(0, -2));
    add(lower.slice(0, -2) + 'e');
  }

  return out;
}

/**
 * Resolve a surface English word against a target canonical vocabulary Set
 * (plus an optional external lemma lookup map, e.g., ECDICT dict_lemmas).
 */
export function resolveCanonicalMatch(
  surfaceWord: string,
  vocabSet: Set<string>,
  externalLemmaMap?: Map<string, string> | Record<string, string>,
): string | null {
  if (!surfaceWord || vocabSet.size === 0) return null;
  const lower = surfaceWord.toLowerCase();
  if (vocabSet.has(lower)) return lower;

  if (externalLemmaMap) {
    const ext =
      externalLemmaMap instanceof Map ? externalLemmaMap.get(lower) : externalLemmaMap[lower];
    if (ext && vocabSet.has(ext)) return ext;
  }

  const candidates = generateLemmaCandidates(lower);
  for (let i = 1; i < candidates.length; i++) {
    const cand = candidates[i];
    if (vocabSet.has(cand)) return cand;
    if (externalLemmaMap) {
      const ext =
        externalLemmaMap instanceof Map ? externalLemmaMap.get(cand) : externalLemmaMap[cand];
      if (ext && vocabSet.has(ext)) return ext;
    }
  }
  return null;
}

export interface TextVocabMatch {
  start: number;
  end: number;
  surface: string;
  canonical: string;
}

const ASCII_WORD_RE = /[A-Za-z][A-Za-z'-]*[A-Za-z]|[A-Za-z]{2,}/g;

/**
 * Single-pass O(n) English token scanner supporting arbitrarily large vocabulary sets
 * (no 160-word RegExp cap!) plus optional multi-word phrase matching (up to 3 words).
 */
export function scanTextForVocabMatches(
  text: string,
  vocabSet: Set<string>,
  options?: {
    phraseSet?: Set<string>;
    externalLemmaMap?: Map<string, string> | Record<string, string>;
    maxMatches?: number;
  },
): TextVocabMatch[] {
  if (!text || vocabSet.size === 0) return [];
  const maxMatches = options?.maxMatches ?? 500;
  const phraseSet = options?.phraseSet;
  const externalLemmaMap = options?.externalLemmaMap;

  const tokens: Array<{ start: number; end: number; surface: string; lower: string }> = [];
  ASCII_WORD_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ASCII_WORD_RE.exec(text)) !== null) {
    const surface = m[0];
    if (surface.length < 2) continue;
    tokens.push({
      start: m.index,
      end: m.index + surface.length,
      surface,
      lower: surface.toLowerCase(),
    });
  }

  const matches: TextVocabMatch[] = [];
  for (let i = 0; i < tokens.length && matches.length < maxMatches; i++) {
    const tok = tokens[i];

    // Check 3-word and 2-word phrases first if phraseSet is present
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
              canonical: phrase3,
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
              canonical: phrase2,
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
        canonical,
      });
    }
  }

  return matches;
}
