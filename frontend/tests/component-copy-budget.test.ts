import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Component copy budget — the dialog half of the ratchet.
 *
 * The page budget only saw `<p>` tags in pages, so every dense dialog in
 * components went uncounted (the Model roles dialog grew a paragraph per
 * field, the handoff form explained itself three times). This test counts
 * static paragraphs in components: any `<p>` or `DialogDescription` whose own
 * text is longer than PROSE_CHARS and contains no dynamic expression. Labels,
 * hints and interpolated values do not count.
 *
 * MAX_UNLISTED is the real rule: a component that is not listed below may
 * hold at most ONE long paragraph. Listed files are the deliberate
 * exceptions, and their numbers only go down.
 */

const PROSE_CHARS = 80;
const MAX_UNLISTED = 1;

const BUDGET: Record<string, number> = {
  // Chart captions that name the series being drawn.
  'agent-analytics/agent-analytics-charts.tsx': 2,
  // Webhook signature and live-model support details; setup documentation.
  'tool-setup-guide.tsx': 2,
  // The destructive-operations warning is a safety notice and stays long.
  'session-settings-dialog.tsx': 1,
  // Trimmed to zero and pinned so they cannot grow back.
  'agent-analytics/conversation-history-table.tsx': 0,
  'agent-sessions-picker.tsx': 0,
  'attachment-reader-card.tsx': 0,
  'external-mcp-servers-dialog.tsx': 0,
  'handoff-fields.tsx': 0,
  'session-screenshot-dialog.tsx': 0,
  'skill-import-button.tsx': 0,
};

function proseParagraphs(source: string): number {
  let count = 0;
  for (const match of source.matchAll(/<(p|DialogDescription)\b[^>]*>(.*?)<\/\1>/gs)) {
    const body = match[2] ?? '';
    // Interpolated text is dynamic status, not copy.
    if (body.includes('{')) continue;
    const text = body
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (text.length > PROSE_CHARS) count += 1;
  }
  return count;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (entry.endsWith('.tsx')) out.push(path);
  }
  return out;
}

const root = new URL('../src/components/', import.meta.url).pathname;
const components = walk(root).map((path) => path.slice(root.length));

/** One-line section subtitles, not paragraphs. */
const HEADER_LIMITS: Record<string, number> = { PageLayout: 80, SectionHeading: 70 };

function longHeaderDescriptions(source: string): Array<[string, number]> {
  const out: Array<[string, number]> = [];
  for (const match of source.matchAll(/<(\w+)\b[\s\S]{0,300}?\bdescription="([^"]+)"/g)) {
    const limit = HEADER_LIMITS[match[1]];
    if (limit && match[2].length > limit) out.push([match[1], match[2].length]);
  }
  return out;
}

describe('component copy budget', () => {
  test('section descriptions stay on one line', () => {
    for (const file of components) {
      const offenders = longHeaderDescriptions(readFileSync(join(root, file), 'utf8'));
      expect(offenders, file).toEqual([]);
    }
  });

  test(`no unlisted component holds more than ${MAX_UNLISTED} long paragraph`, () => {
    const offenders = components
      .filter((file) => !(file in BUDGET))
      .map((file) => [file, proseParagraphs(readFileSync(join(root, file), 'utf8'))] as const)
      .filter(([, count]) => count > MAX_UNLISTED);
    expect(offenders).toEqual([]);
  });

  for (const [file, budget] of Object.entries(BUDGET)) {
    test(`${file} keeps at most ${budget} long paragraph${budget === 1 ? '' : 's'}`, () => {
      expect(proseParagraphs(readFileSync(join(root, file), 'utf8'))).toBeLessThanOrEqual(budget);
    });
  }
});
