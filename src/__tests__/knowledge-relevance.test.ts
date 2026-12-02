import { describe, it, expect, afterEach } from 'bun:test';
import {
  DEFAULT_KNOWLEDGE_MIN_SCORE,
  DEFAULT_KNOWLEDGE_STRONG_SCORE,
  filterKnowledgeHits,
  knowledgeMinScore,
  knowledgeQueryTerms,
  knowledgeStrongScore,
} from '../core/agent/knowledge-relevance';

const savedMin = process.env.BUNWA_KNOWLEDGE_MIN_SCORE;
const savedStrong = process.env.BUNWA_KNOWLEDGE_STRONG_SCORE;

afterEach(() => {
  if (savedMin === undefined) delete process.env.BUNWA_KNOWLEDGE_MIN_SCORE;
  else process.env.BUNWA_KNOWLEDGE_MIN_SCORE = savedMin;
  if (savedStrong === undefined) delete process.env.BUNWA_KNOWLEDGE_STRONG_SCORE;
  else process.env.BUNWA_KNOWLEDGE_STRONG_SCORE = savedStrong;
});

describe('knowledge relevance', () => {
  it('keeps a mid-confidence hit only when the query terms overlap the text', () => {
    const hits = [
      { id: 'policy', score: 0.46, text: 'Returns are accepted within 7 days of delivery.' },
      { id: 'noise', score: 0.51, text: 'Store hours and parking information.' },
    ];
    const filtered = filterKnowledgeHits(hits, 'What is the return window?', {
      minScore: DEFAULT_KNOWLEDGE_MIN_SCORE,
      strongScore: DEFAULT_KNOWLEDGE_STRONG_SCORE,
    });
    expect(filtered.map((h) => h.id)).toEqual(['policy']);
  });

  it('drops a high-scoring nearest neighbour when nothing in the text matches', () => {
    const hits = [{ id: 'noise', score: 0.505, text: 'Returns are accepted within 7 days.' }];
    expect(filterKnowledgeHits(hits, 'purple elephant quantum banana')).toEqual([]);
  });

  it('trusts a strong semantic score even without an exact term', () => {
    const hits = [{ id: 'paraphrase', score: 0.8, text: 'Refunds are available for seven days.' }];
    expect(filterKnowledgeHits(hits, 'How long do I have to send it back?')).toHaveLength(1);
  });

  it('keeps every hit when the operator sets a zero floor', () => {
    expect(filterKnowledgeHits([{ id: 'a', score: 0.1 }], 'anything', { minScore: 0, strongScore: 0 })).toHaveLength(1);
  });

  it('reads valid env overrides and ignores malformed values', () => {
    process.env.BUNWA_KNOWLEDGE_MIN_SCORE = '0.2';
    process.env.BUNWA_KNOWLEDGE_STRONG_SCORE = '0.75';
    expect(knowledgeMinScore()).toBe(0.2);
    expect(knowledgeStrongScore()).toBe(0.75);
    process.env.BUNWA_KNOWLEDGE_MIN_SCORE = 'not-a-number';
    process.env.BUNWA_KNOWLEDGE_STRONG_SCORE = '2';
    expect(knowledgeMinScore()).toBe(DEFAULT_KNOWLEDGE_MIN_SCORE);
    expect(knowledgeStrongScore()).toBe(DEFAULT_KNOWLEDGE_STRONG_SCORE);
  });

  it('removes stopwords but keeps meaningful terms', () => {
    expect(knowledgeQueryTerms('What is the return window for my order?')).toEqual([
      'return',
      'window',
      'order',
    ]);
  });

  it('drops non-finite scores instead of letting NaN through', () => {
    expect(filterKnowledgeHits([{ id: 'bad', score: Number.NaN }], 'return', { minScore: 0 })).toEqual([]);
  });
});
