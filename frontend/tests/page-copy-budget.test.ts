import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';

/**
 * Page copy budget — a ratchet.
 *
 * Pages accumulate explanatory paragraphs until every route is a wall of
 * text. A `<p>` whose static copy is longer than PROSE_CHARS counts as a
 * paragraph; labels, hints and dynamic values do not. Each page may hold at
 * most its budget, and the budgets only go down: add a page, choose a number,
 * and lower it when the copy is trimmed.
 */

const PROSE_CHARS = 80;

const BUDGET: Record<string, number> = {
  // Dynamic values only (a source line, an issued key).
  'agents-page.tsx': 2,
  'docs-page.tsx': 4,
  'agent-analytics-page.tsx': 1,
  'session-detail-dialog.tsx': 1,
  // These pages are already free of prose; the budget keeps them that way.
  'analytics-page.tsx': 0,
  'apps-page.tsx': 0,
  'chat-page.tsx': 0,
  'dashboard-page.tsx': 0,
  'event-monitor-page.tsx': 0,
  'infrastructure-page.tsx': 0,
  'login-page.tsx': 0,
  'logs-page.tsx': 0,
  'message-tester-page.tsx': 0,
  'not-found-page.tsx': 0,
  'profiles-page.tsx': 0,
  'sessions-page.tsx': 0,
  'templates-page.tsx': 0,
  'workers-page.tsx': 0,
};

function proseParagraphs(source: string): number {
  let count = 0;
  for (const match of source.matchAll(/<p\b[^>]*>(.*?)<\/p>/gs)) {
    const text = (match[1] ?? '')
      .replace(/\{[^{}]*\}/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (text.length > PROSE_CHARS) count += 1;
  }
  return count;
}

const pages = readdirSync(new URL('../src/pages/', import.meta.url)).filter((file) => file.endsWith('.tsx'));

/** One-line page and section subtitles, not paragraphs. */
const HEADER_LIMITS: Record<string, number> = { PageLayout: 80, SectionHeading: 70 };

function longHeaderDescriptions(source: string): Array<[string, number]> {
  const out: Array<[string, number]> = [];
  for (const match of source.matchAll(/<(\w+)\b[\s\S]{0,300}?\bdescription="([^"]+)"/g)) {
    const limit = HEADER_LIMITS[match[1]];
    if (limit && match[2].length > limit) out.push([match[1], match[2].length]);
  }
  return out;
}

describe('page copy budget', () => {
  test('every page declares a budget', () => {
    for (const page of pages) expect(BUDGET[page], `${page} has no copy budget`).toBeDefined();
  });

  test('page and section descriptions stay on one line', () => {
    for (const page of pages) {
      const source = readFileSync(new URL(`../src/pages/${page}`, import.meta.url), 'utf8');
      expect(longHeaderDescriptions(source), page).toEqual([]);
    }
  });

  for (const [page, budget] of Object.entries(BUDGET)) {
    if (!pages.includes(page)) continue;
    test(`${page} keeps at most ${budget} prose paragraph${budget === 1 ? '' : 's'}`, () => {
      const source = readFileSync(new URL(`../src/pages/${page}`, import.meta.url), 'utf8');
      expect(proseParagraphs(source)).toBeLessThanOrEqual(budget);
    });
  }
});
