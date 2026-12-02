/**
 * Knowledge retrieval relevance gate.
 *
 * sqlite-vec always returns its nearest neighbours, even when the query has
 * nothing to do with the stored text. A nonsense query can therefore inject a
 * random policy chunk into the prompt at a cosine score around 0.5. Keep the
 * floor configurable, but also require lexical overlap for mid-confidence
 * hits: on the bundled embedding model a real policy passage scored 0.46 for
 * "return window", while an unrelated query scored 0.51. A pure score floor
 * cannot separate those two; a term-overlap check can.
 */

export const DEFAULT_KNOWLEDGE_MIN_SCORE = 0.35;
export const DEFAULT_KNOWLEDGE_STRONG_SCORE = 0.65;

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'do', 'does', 'for',
  'from', 'has', 'have', 'how', 'i', 'in', 'is', 'it', 'me', 'my', 'of', 'on',
  'or', 'please', 'tell', 'that', 'the', 'their', 'this', 'to', 'was', 'what',
  'when', 'where', 'which', 'who', 'why', 'will', 'with', 'you', 'your',
]);

function parseScore(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1) return fallback;
  return value;
}

export function knowledgeMinScore(raw = process.env.BUNWA_KNOWLEDGE_MIN_SCORE): number {
  return parseScore(raw, DEFAULT_KNOWLEDGE_MIN_SCORE);
}

export function knowledgeStrongScore(
  raw = process.env.BUNWA_KNOWLEDGE_STRONG_SCORE,
): number {
  return parseScore(raw, DEFAULT_KNOWLEDGE_STRONG_SCORE);
}

/** Lowercase word terms, excluding punctuation and conversational stopwords. */
export function knowledgeQueryTerms(query: string): string[] {
  return [...new Set(
    query
      .toLowerCase()
      .match(/[a-z0-9]{3,}/g)
      ?.filter((term) => !STOPWORDS.has(term)) ?? [],
  )];
}

function lexicalOverlap(text: string, terms: string[]): number {
  if (!terms.length) return 0;
  const haystack = text.toLowerCase();
  let matches = 0;
  for (const term of terms) {
    if (haystack.includes(term)) matches += 1;
  }
  return matches;
}

export function filterKnowledgeHits<T extends { score: number; text?: string }>(
  hits: T[],
  query = '',
  options: { minScore?: number; strongScore?: number } = {},
): T[] {
  const minScore = options.minScore ?? knowledgeMinScore();
  const strongScore = Math.max(minScore, options.strongScore ?? knowledgeStrongScore());
  const terms = knowledgeQueryTerms(query);

  return hits.filter((hit) => {
    if (!Number.isFinite(hit.score) || hit.score < minScore) return false;
    if (!terms.length || hit.score >= strongScore) return true;
    return lexicalOverlap(hit.text ?? '', terms) > 0;
  });
}
