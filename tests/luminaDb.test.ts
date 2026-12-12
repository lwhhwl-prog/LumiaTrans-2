import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import {
  openLuminaDb,
  hydrateDictionaryAndWordbooks,
  lookupDictWord,
  migrateV1StorageToIdb,
  saveReaderDocument,
  listReaderDocuments,
  getReaderDocument,
  deleteReaderDocument,
  putCachedTtsAudio,
  getCachedTtsAudio,
  getStorageOverview,
  STORE_META,
  STORE_DICT_WORDS,
  STORE_DICT_LEMMAS,
  STORE_WORDBOOK_ITEMS,
  STORE_WORDBOOKS_META,
  STORE_WORD_MEMORY,
  STORE_STUDY_LOGS,
  STORE_DOCUMENTS,
  STORE_TTS_AUDIO_CACHE,
  type WordMemoryRecord,
} from '../src/shared/db/luminaDb';

describe('Unified IndexedDB Storage Layer (lumina_db_v2)', () => {
  it('creates all 9 required object stores cleanly', async () => {
    const dbName = `lumina_test_schema_${Date.now()}`;
    const db = await openLuminaDb(dbName);
    const names = Array.from(db.objectStoreNames);
    for (const store of [
      STORE_META,
      STORE_DICT_WORDS,
      STORE_DICT_LEMMAS,
      STORE_WORDBOOK_ITEMS,
      STORE_WORDBOOKS_META,
      STORE_WORD_MEMORY,
      STORE_STUDY_LOGS,
      STORE_DOCUMENTS,
      STORE_TTS_AUDIO_CACHE,
    ]) {
      expect(names).toContain(store);
    }
  });

  it('supports cold-start shard fallback before hydration and IDB lemma lookup after batched hydration', async () => {
    const dbName = `lumina_test_dict_${Date.now()}`;

    // Before hydration -> falls back to lightweight first-letter shard
    const shardHit = await lookupDictWord('serendipity', {
      dbName,
      loadShard: async (key) => {
        expect(key).toBe('s');
        return {
          words: {
            serendipity: { word: 'serendipity', sw: 'serendipity', t: 'n. 意外发现珍奇事物的运气' },
          },
        };
      },
    });
    expect(shardHit?.source).toBe('shard');
    expect(shardHit?.entry.t).toContain('意外发现');

    // Hydrate into IndexedDB
    const res = await hydrateDictionaryAndWordbooks(
      {
        version: 'test-v2.1.1',
        words: {
          analyze: { word: 'analyze', sw: 'analyze', t: 'v. 分析' },
          resilient: { word: 'resilient', sw: 'resilient', t: 'adj. 有韧性的' },
        },
        lemmas: {
          analyzed: 'analyze',
        },
      },
      {
        books: [
          {
            id: 'cet6',
            name: '六级核心',
            words: [['analyze', 'Ch1'], ['resilient', 'Ch1']],
          },
        ],
      },
      'test-hash-v2.1.1',
      { dbName, batchSize: 10 },
    );

    expect(res.wordCount).toBe(2);
    expect(res.lemmaCount).toBe(1);
    expect(res.bookItemCount).toBe(2);

    const idbHit = await lookupDictWord('analyzed', { dbName });
    expect(idbHit?.source).toBe('idb');
    expect(idbHit?.canonicalWord).toBe('analyze');
    expect(idbHit?.matchedViaLemma).toBe(true);
  });

  it('performs lossless v1.7.x migration with highest-mastery merge, keeps legacy keys, and emits compact luminaHighlightSet', async () => {
    const dbName = `lumina_test_mig_${Date.now()}`;
    const storeState: Record<string, unknown> = {
      luminaVocab: [
        {
          word: 'ubiquitous',
          translation: '无处不在的',
          status: 'learning',
          reviewCount: 1,
          lookupCount: 3,
          nextReviewAt: Date.now() + 86400_000,
        },
        {
          word: 'ephemeral',
          translation: '短暂的',
          status: 'new',
          reviewCount: 0,
          lookupCount: 1,
        },
      ],
      luminaExtBookProgress: {
        ielts: {
          ubiquitous: { status: 'mastered', reviewCount: 5, nextReviewAt: Date.now() + 25 * 86400_000 },
        },
      },
    };

    const mockStorage = {
      get: async (keys: string[]) => {
        const out: Record<string, unknown> = {};
        for (const k of keys) out[k] = storeState[k];
        return out;
      },
      set: async (items: Record<string, unknown>) => {
        Object.assign(storeState, items);
      },
    };

    const result = await migrateV1StorageToIdb(mockStorage, dbName);
    expect(result.migrated).toBe(true);
    expect(result.mergedWordCount).toBe(2);

    // Legacy keys must remain intact as rollback safety net
    expect(Array.isArray(storeState.luminaVocab)).toBe(true);
    expect(storeState.luminaExtBookProgress).toBeDefined();

    // Compact highlight set must ONLY contain unmastered words ("ephemeral", NOT mastered "ubiquitous")
    expect(storeState.luminaHighlightSet).toEqual(['ephemeral']);

    // Verify unified mastery in IndexedDB word_memory
    const db = await openLuminaDb(dbName);
    const tx = db.transaction(STORE_WORD_MEMORY, 'readonly');
    const rec = await new Promise<WordMemoryRecord | undefined>((resolve) => {
      const r = tx.objectStore(STORE_WORD_MEMORY).get('ubiquitous');
      r.onsuccess = () => resolve(r.result as WordMemoryRecord | undefined);
    });
    expect(rec?.status).toBe('mastered');
    expect(rec?.isFavorited).toBe(1);
    expect(rec?.lookupCount).toBe(3);
  });

  it('persists reader documents bookshelf CRUD and enforces persistent TTS LRU eviction', async () => {
    const dbName = `lumina_test_docs_tts_${Date.now()}`;

    await saveReaderDocument(
      {
        docId: 'doc-1',
        fileName: 'paper.pdf',
        format: 'pdf',
        fileSize: 1024,
        pageCount: 2,
        charCount: 100,
        sentenceCount: 2,
        detectedLang: 'en-US',
        paragraphs: [],
        translations: { s1: '译文1' },
        scrollPosition: 240,
        createdAt: 1000,
        updatedAt: 2000,
      },
      dbName,
    );

    const list = await listReaderDocuments(10, dbName);
    expect(list.length).toBe(1);
    expect((await getReaderDocument('doc-1', dbName))?.scrollPosition).toBe(240);

    await deleteReaderDocument('doc-1', dbName);
    expect(await getReaderDocument('doc-1', dbName)).toBeNull();

    // TTS LRU eviction (maxEntries = 2)
    const buf = new Uint8Array([1, 2, 3, 4]).buffer;
    await putCachedTtsAudio(
      { cacheKey: 'k1', audioData: buf, mimeType: 'audio/mpeg', engine: 'edge-tts', voice: 'v1', byteSize: 4 },
      { dbName, maxEntries: 2, maxBytes: 100 },
    );
    await new Promise((r) => setTimeout(r, 5));
    await putCachedTtsAudio(
      { cacheKey: 'k2', audioData: buf, mimeType: 'audio/mpeg', engine: 'edge-tts', voice: 'v1', byteSize: 4 },
      { dbName, maxEntries: 2, maxBytes: 100 },
    );
    await new Promise((r) => setTimeout(r, 5));
    // Touch k1 so k2 becomes the least-recently-used entry
    expect(await getCachedTtsAudio('k1', dbName)).not.toBeNull();
    await new Promise((r) => setTimeout(r, 5));
    const ev = await putCachedTtsAudio(
      { cacheKey: 'k3', audioData: buf, mimeType: 'audio/mpeg', engine: 'edge-tts', voice: 'v1', byteSize: 4 },
      { dbName, maxEntries: 2, maxBytes: 100 },
    );
    expect(ev.evictedCount).toBe(1);
    expect(await getCachedTtsAudio('k2', dbName)).toBeNull();
    expect(await getCachedTtsAudio('k1', dbName)).not.toBeNull();
    expect(await getCachedTtsAudio('k3', dbName)).not.toBeNull();

    const overview = await getStorageOverview(dbName);
    expect(overview.ttsCacheEntries).toBe(2);
  });

  it('losslessly expands v2 indexed/grouped wordbooks, exchange lemmas (including cross-shard irregulars), compact tuples, and shard-streaming hydration', async () => {
    const {
      expandWordbookWords,
      expandExchangeLemmas,
      normalizeCompactCognates,
      normalizeCompactExamples,
      hydrateDictionaryFromShards,
      clearShardMemoryCache,
    } = await import('../src/shared/db/luminaDb');

    // 1. v2 order-preserving indexed wordbook preserves interleaved chapter order 100%
    const expandedIndexed = expandWordbookWords({
      id: 'preset-primary',
      name: '小学核心词汇',
      units: ['成长与探索', '品格与情感'],
      words: ['adventure', 'brave', 'curious', 'discover'],
      unitIdx: [0, 1, 1, 0],
    });
    expect(expandedIndexed).toEqual([
      { word: 'adventure', chapter: '成长与探索' },
      { word: 'brave', chapter: '品格与情感' },
      { word: 'curious', chapter: '品格与情感' },
      { word: 'discover', chapter: '成长与探索' },
    ]);

    // 2. Compact tuple normalization for cognates & examples
    expect(normalizeCompactCognates([['substance', '实质'], { word: 'constant', gloss: '恒定的' }])).toEqual([
      { word: 'substance', gloss: '实质' },
      { word: 'constant', gloss: '恒定的' },
    ]);
    expect(normalizeCompactExamples([['Hello world.', '你好世界。'], { en: 'Second.', zh: '第二。' }])).toEqual([
      { en: 'Hello world.', zh: '你好世界。' },
      { en: 'Second.', zh: '第二。' },
    ]);

    // 3. Exchange lemma reconstruction + cross-shard irregular residual lemma
    const lemmasA = expandExchangeLemmas(
      {
        adventure: ['ədˈventʃər', 'n. 冒险', '', '', 'zk', 3, 1, 100, 200, 's:adventures/p:adventured/i:adventuring'],
      },
      { overridden: 'adventure' },
    );
    expect(lemmasA.adventures).toBe('adventure');
    expect(lemmasA.adventured).toBe('adventure');
    expect(lemmasA.adventuring).toBe('adventure');
    expect(lemmasA.overridden).toBe('adventure');

    // 4. Cold-start shard lookup resolves both exchange-derived AND cross-shard irregular lemmas before hydration
    clearShardMemoryCache();
    const dbName = `lumina_test_shards_v3_${Date.now()}`;
    const mockShards: Record<string, { words: Record<string, unknown[]>; lemmas: Record<string, string> }> = {
      g: {
        words: {
          go: ['ɡoʊ', 'v. 去', '', '', 'zk', 5, 1, 50, 50, 'd:gone/i:going/3:goes'],
        },
        lemmas: {},
      },
      w: {
        words: {
          walk: ['wɔːk', 'v. 走', '', '', 'zk', 4, 1, 100, 100, 'p:walked/i:walking'],
        },
        lemmas: {
          went: 'go', // cross-shard irregular kept in shard w!
        },
      },
    };

    const coldWalk = await lookupDictWord('walked', {
      dbName,
      loadShard: async (k) => mockShards[k] || null,
    });
    expect(coldWalk?.source).toBe('shard');
    expect(coldWalk?.canonicalWord).toBe('walk');
    expect(coldWalk?.matchedViaLemma).toBe(true);

    const coldWent = await lookupDictWord('went', {
      dbName,
      loadShard: async (k) => mockShards[k] || null,
    });
    expect(coldWent?.source).toBe('shard');
    expect(coldWent?.canonicalWord).toBe('go');
    expect(coldWent?.matchedViaLemma).toBe(true);

    // 5. Shard-streaming hydration populates dict_words, expanded dict_lemmas, and v2 wordbook_items
    const hydrated = await hydrateDictionaryFromShards(
      ['g', 'w'],
      async (k) => mockShards[k] || null,
      {
        schemaVersion: 'lumina-ext-wordbooks-v2',
        books: [
          {
            id: 'preset-test',
            name: '测试词书',
            units: ['Unit 1'],
            words: ['go', 'walk'],
            unitIdx: [0, 0],
          },
        ],
      },
      'hash-v3-test',
      { dbName, batchSize: 10 },
    );
    expect(hydrated.wordCount).toBe(2);
    expect(hydrated.lemmaCount).toBe(6); // gone, going, goes, walked, walking, went
    expect(hydrated.bookItemCount).toBe(2);

    const idbWent = await lookupDictWord('went', { dbName });
    expect(idbWent?.source).toBe('idb');
    expect(idbWent?.canonicalWord).toBe('go');
    expect(idbWent?.matchedViaLemma).toBe(true);
  });
});
