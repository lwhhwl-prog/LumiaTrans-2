import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import {
  openLuminaDb,
  hydrateDictionaryFromShards,
  lookupDictWord,
  validateOverlayCandidate,
  upsertDictUserOverlay,
  getDictUserOverlay,
  listDictUserOverlays,
  countDictUserOverlays,
  deleteDictUserOverlay,
  clearDictUserOverlay,
  getStorageOverview,
  STORE_DICT_USER_OVERLAY,
  type ShardData,
} from '../src/shared/db/luminaDb';

function makeDbName(prefix: string): string {
  return `lumina_overlay_${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

async function seedSampleBaseDict(dbName: string, dictHash = 'hash_v1') {
  const shards: Record<string, ShardData> = {
    r: {
      words: {
        // [phonetic, translation, definition, pos, tag, collins, oxford, bnc, frq, exchange]
        resilient: [
          'rɪˈzɪliənt',
          'adj. 有弹性的；有复原力的；适应力强的',
          'able to withstand or recover quickly from difficult conditions',
          'a:100',
          'cet6 ielts toefl gre',
          3,
          1,
          5200,
          4800,
          '',
        ],
      },
      lemmas: {},
    },
    h: {
      words: {
        hallucinate: [
          'həˈluːsɪneɪt',
          'v. 产生幻觉；出现错觉',
          'experience a seeming perception of something not actually present',
          'v:100',
          'gre',
          1,
          0,
          12000,
          14000,
          'd:hallucinated/i:hallucinating/p:hallucinated/3:hallucinates',
        ],
      },
      lemmas: {
        hallucinated: 'hallucinate',
      },
    },
  };

  await hydrateDictionaryFromShards(
    ['r', 'h'],
    async (key) => shards[key] || null,
    null,
    dictHash,
    { dbName, batchSize: 100 },
  );
}

describe('dict_user_overlay — Smart Fill-Only & 5-Gate Quality Filter', () => {
  it('creates dict_user_overlay store cleanly on IndexedDB v2', async () => {
    const dbName = makeDbName('schema');
    const db = await openLuminaDb(dbName);
    expect(Array.from(db.objectStoreNames)).toContain(STORE_DICT_USER_OVERLAY);
  });

  it('Gate 1: rejects sentences, numbers, URLs, snake_case, and camelCase code tokens', () => {
    const badWords = [
      'hello world',
      '12345',
      'https://example.com',
      'user_id',
      'getUserId',
      'onClickHandler',
      'a',
      'well--known',
      'foo/bar',
      'word!',
    ];
    for (const w of badWords) {
      const res = validateOverlayCandidate({
        word: w,
        source: 'deepseek',
        translation: '测试释义',
      });
      expect(res.ok, `expected "${w}" to be rejected`).toBe(false);
    }

    // Valid English words & hyphenated terms & proper technical terms pass
    for (const w of ['agentic', 'fine-tuning', 'Kubernetes', "don't"]) {
      const res = validateOverlayCandidate({
        word: w,
        source: 'deepseek',
        translation: '有效的中文释义',
      });
      expect(res.ok, `expected "${w}" to pass`).toBe(true);
    }
  });

  it('Gate 2: strictly allows only trusted sources (youdao/deepseek/gemini/qwen/custom-openai) and rejects bing/google', () => {
    for (const badSource of ['bing', 'google', 'offline', 'free-dict', '']) {
      const res = validateOverlayCandidate({
        word: 'agentic',
        source: badSource,
        translation: '智能体驱动的',
      });
      expect(res.ok, `expected source "${badSource}" to be rejected`).toBe(false);
      expect(res.reason).toBe('untrusted_source');
    }

    for (const goodSource of ['youdao', 'deepseek', 'gemini', 'qwen', 'custom-openai']) {
      const res = validateOverlayCandidate({
        word: 'agentic',
        source: goodSource,
        translation: '智能体驱动的',
      });
      expect(res.ok, `expected source "${goodSource}" to pass`).toBe(true);
    }
  });

  it('Gate 4: filters AI refusal strings, echoed English, HTML tags, and offline fallback placeholders', () => {
    expect(
      validateOverlayCandidate({
        word: 'agentic',
        source: 'deepseek',
        translation: '抱歉，我无法翻译该词汇。',
      }).ok,
    ).toBe(false);

    expect(
      validateOverlayCandidate({
        word: 'agentic',
        source: 'deepseek',
        translation: 'agentic',
      }).ok,
    ).toBe(false);

    expect(
      validateOverlayCandidate({
        word: 'agentic',
        source: 'gemini',
        etymology: {
          mnemonic: '配置 DeepSeek / Gemini / Qwen 密钥后可生成深度词源助记',
        },
      }).ok,
    ).toBe(false);

    const sanitized = validateOverlayCandidate({
      word: 'agentic',
      source: 'youdao',
      translation: '<b>adj.</b> 自主代理的；智能体化的',
      phoneticUs: '/eɪˈdʒentɪk/',
    });
    expect(sanitized.ok).toBe(true);
    expect(sanitized.cleaned?.t).toBe('adj. 自主代理的；智能体化的');
    expect(sanitized.cleaned?.p_us).toBe('eɪˈdʒentɪk');
  });

  it('Gate 5: respects disabled toggle on both write and read', async () => {
    const dbName = makeDbName('toggle');
    await seedSampleBaseDict(dbName);

    const writeOff = await upsertDictUserOverlay(
      {
        word: 'agentic',
        source: 'deepseek',
        translation: 'adj. 智能体驱动的；具备自主代理能力的',
      },
      { enabled: false, dbName },
    );
    expect(writeOff.written).toBe(false);
    expect(writeOff.reason).toBe('disabled');
    expect(await countDictUserOverlays(dbName)).toBe(0);

    // Enable write
    const writeOn = await upsertDictUserOverlay(
      {
        word: 'agentic',
        source: 'deepseek',
        translation: 'adj. 智能体驱动的；具备自主代理能力的',
        phoneticUs: 'eɪˈdʒentɪk',
      },
      { enabled: true, dbName },
    );
    expect(writeOn.written).toBe(true);
    expect(writeOn.kind).toBe('new');

    // Read with includeOverlay: false -> MUST NOT see overlay entry
    const missWhenOff = await lookupDictWord('agentic', { dbName, includeOverlay: false });
    expect(missWhenOff).toBeNull();

    // Read with includeOverlay: true -> 0ms offline overlay hit
    const hitWhenOn = await lookupDictWord('agentic', { dbName, includeOverlay: true });
    expect(hitWhenOn).not.toBeNull();
    expect(hitWhenOn?.source).toBe('overlay');
    expect(hitWhenOn?.fromOverlay).toBe(true);
    expect(hitWhenOn?.overlayKind).toBe('new');
    expect(hitWhenOn?.overlaySource).toBe('deepseek');
    expect(hitWhenOn?.entry.t).toContain('智能体驱动的');
  });

  it('Smart Fill-Only: NEVER overwrites base authoritative ECDICT fields, only fills missing etym/eg/p_uk', async () => {
    const dbName = makeDbName('fill_only');
    await seedSampleBaseDict(dbName);

    const res = await upsertDictUserOverlay(
      {
        word: 'resilient',
        source: 'gemini',
        model: 'gemini-3.1-flash-lite',
        // Attempt to overwrite base translation, pos, and US phonetic — MUST BE IGNORED
        translation: '错误的覆盖翻译',
        pos: 'n:100',
        phoneticUs: 'fake-us',
        // Missing fields in base dict — MUST BE FILLED
        phoneticUk: 'rɪˈzɪliənt',
        etymology: {
          summary: 're- + sil(跳) + -ient',
          mnemonic: '往回(re-)弹跳(sil) -> 有弹性的、有复原力的',
          parts: [
            { text: 're-', kind: 'prefix', gloss: '回、再' },
            { text: 'sil', kind: 'root', gloss: '跳跃' },
            { text: '-ient', kind: 'suffix', gloss: '形容词后缀' },
          ],
          cognates: [{ word: 'salient', gloss: '显著的' }],
        },
        exampleEn: 'Local supply chains proved remarkably resilient.',
        exampleZh: '本地供应链展现出惊人的韧性。',
      },
      { enabled: true, dbName },
    );

    expect(res.written).toBe(true);
    expect(res.kind).toBe('enrich');
    expect(res.canonicalWord).toBe('resilient');

    // Verify overlay record itself did NOT store overridden base fields
    const overlayRow = await getDictUserOverlay('resilient', dbName);
    expect(overlayRow?.t).toBeUndefined();
    expect(overlayRow?.pos).toBeUndefined();
    expect(overlayRow?.p_us).toBeUndefined();
    expect(overlayRow?.p_uk).toBe('rɪˈzɪliənt');
    expect(overlayRow?.etym?.mnemonic).toContain('有复原力的');
    expect(overlayRow?.eg).toBe('Local supply chains proved remarkably resilient.');

    // Verify pure base lookup (includeOverlay: false) is 100% untouched
    const pureBase = await lookupDictWord('resilient', { dbName, includeOverlay: false });
    expect(pureBase?.entry.t).toBe('adj. 有弹性的；有复原力的；适应力强的');
    expect(pureBase?.entry.collins).toBe(3);
    expect(pureBase?.entry.etym).toBeUndefined();
    expect(pureBase?.fromOverlay).toBeUndefined();

    // Verify merged lookup (includeOverlay: true) preserves base gloss/collins AND merges missing etym/eg/p_uk
    const merged = await lookupDictWord('resilient', { dbName, includeOverlay: true });
    expect(merged?.entry.t).toBe('adj. 有弹性的；有复原力的；适应力强的');
    expect(merged?.entry.p_us).toBe('rɪˈzɪliənt');
    expect(merged?.entry.collins).toBe(3);
    expect(merged?.entry.p_uk).toBe('rɪˈzɪliənt');
    expect(merged?.entry.etym).toBeDefined();
    expect(merged?.entry.eg).toBe('Local supply chains proved remarkably resilient.');
    expect(merged?.fromOverlay).toBe(true);
    expect(merged?.overlayKind).toBe('enrich');
    expect(merged?.overlaySource).toBe('gemini');
  });

  it('Gate 3: deduplicates inflected words against base lemmas without creating duplicate entries', async () => {
    const dbName = makeDbName('lemma_dedup');
    await seedSampleBaseDict(dbName);

    const res = await upsertDictUserOverlay(
      {
        word: 'hallucinated',
        source: 'qwen',
        translation: '产生了幻觉',
        exampleEn: 'The model hallucinated a citation.',
        exampleZh: '该模型编造了一条引文。',
      },
      { enabled: true, dbName },
    );

    expect(res.written).toBe(true);
    expect(res.kind).toBe('enrich');
    expect(res.canonicalWord).toBe('hallucinate');

    expect(await getDictUserOverlay('hallucinated', dbName)).toBeNull();
    const canonicalOverlay = await getDictUserOverlay('hallucinate', dbName);
    expect(canonicalOverlay?.word).toBe('hallucinate');
    expect(canonicalOverlay?.t).toBeUndefined(); // Base already has translation
    expect(canonicalOverlay?.eg).toBe('The model hallucinated a citation.');
  });

  it('rejects creating a brand-new word stub without valid Chinese gloss', async () => {
    const dbName = makeDbName('no_stub');
    await seedSampleBaseDict(dbName);

    const res = await upsertDictUserOverlay(
      {
        word: 'vibe-coding',
        source: 'deepseek',
        phoneticUs: 'vaɪb ˈkoʊdɪŋ',
      },
      { enabled: true, dbName },
    );
    expect(res.written).toBe(false);
    expect(res.reason).toBe('missing_translation_for_new_word');
    expect(await countDictUserOverlays(dbName)).toBe(0);
  });

  it('survives base dictionary shard re-hydration upgrades and supports list/delete/clear', async () => {
    const dbName = makeDbName('upgrade_survival');
    await seedSampleBaseDict(dbName, 'hash_v1');

    await upsertDictUserOverlay(
      {
        word: 'agentic',
        source: 'youdao',
        translation: 'adj. 智能体驱动的',
      },
      { enabled: true, dbName },
    );
    await upsertDictUserOverlay(
      {
        word: 'quantization',
        source: 'deepseek',
        translation: 'n. 量化（模型压缩技术）',
      },
      { enabled: true, dbName },
    );

    expect(await countDictUserOverlays(dbName)).toBe(2);

    // Re-hydrate base dictionary with a new version hash (which clears dict_words & dict_lemmas)
    await seedSampleBaseDict(dbName, 'hash_v2');

    // Overlay must be 100% preserved!
    expect(await countDictUserOverlays(dbName)).toBe(2);
    const overview = await getStorageOverview(dbName);
    expect(overview.dictOverlayCount).toBe(2);

    const listed = await listDictUserOverlays({ dbName });
    expect(listed.map((r) => r.word).sort()).toEqual(['agentic', 'quantization']);

    await deleteDictUserOverlay('agentic', dbName);
    expect(await countDictUserOverlays(dbName)).toBe(1);

    await clearDictUserOverlay(dbName);
    expect(await countDictUserOverlays(dbName)).toBe(0);

    // Base dictionary remains completely intact after clearing overlay
    const baseStillThere = await lookupDictWord('resilient', { dbName, includeOverlay: true });
    expect(baseStillThere?.entry.t).toBe('adj. 有弹性的；有复原力的；适应力强的');
  });
});
