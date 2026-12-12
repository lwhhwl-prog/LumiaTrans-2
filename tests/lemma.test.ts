import { describe, it, expect } from 'vitest';
import {
  generateLemmaCandidates,
  resolveCanonicalMatch,
  scanTextForVocabMatches,
} from '../src/shared/lemma/index';

describe('English Lemmatizer & Single-Pass O(n) Vocab Scanner', () => {
  it('resolves irregular verbs, irregular plurals, and regular inflections', () => {
    expect(generateLemmaCandidates('went')).toContain('go');
    expect(generateLemmaCandidates('children')).toContain('child');
    expect(generateLemmaCandidates('analyses')).toContain('analysis');
    expect(generateLemmaCandidates('stopped')).toContain('stop');
    expect(generateLemmaCandidates('studying')).toContain('study');
    expect(generateLemmaCandidates('studies')).toContain('study');
    expect(generateLemmaCandidates('leaves')).toContain('leaf');
    expect(generateLemmaCandidates('better')).toContain('good');
  });

  it('matches canonical vocabulary across inflected surface forms and multi-word phrases', () => {
    const vocab = new Set(['go', 'child', 'analysis', 'stop', 'run', 'break']);
    const phrases = new Set(['break down', 'in light of']);

    expect(resolveCanonicalMatch('went', vocab)).toBe('go');
    expect(resolveCanonicalMatch('children', vocab)).toBe('child');
    expect(resolveCanonicalMatch('analyses', vocab)).toBe('analysis');

    const text = 'The children went home after running analyses; in light of this, systems break down.';
    const matches = scanTextForVocabMatches(text, vocab, { phraseSet: phrases });
    const canonicals = matches.map((m) => m.canonical);

    expect(canonicals).toContain('child');
    expect(canonicals).toContain('go');
    expect(canonicals).toContain('run');
    expect(canonicals).toContain('analysis');
    expect(canonicals).toContain('in light of');
    expect(canonicals).toContain('break down');

    // Verify exact byte/character offsets match the surface slice
    for (const m of matches) {
      expect(text.slice(m.start, m.end)).toBe(m.surface);
    }
  });

  it('scans 1,500+ vocabulary entries over a long paragraph in single-pass O(n) with no 160-word cap', () => {
    const largeVocab = new Set<string>();
    for (let i = 0; i < 1500; i++) {
      largeVocab.add(`word${i}`);
    }
    largeVocab.add('ubiquitous');
    largeVocab.add('ephemeral');
    largeVocab.add('resilient');

    const text =
      'Modern resilient architectures are ubiquitous across distributed systems, replacing ephemeral designs. '.repeat(20);

    const t0 = performance.now();
    const matches = scanTextForVocabMatches(text, largeVocab);
    const elapsedMs = performance.now() - t0;

    expect(matches.length).toBe(60);
    expect(elapsedMs).toBeLessThan(100);
  });
});
