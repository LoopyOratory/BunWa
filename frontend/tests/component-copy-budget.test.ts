import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Component copy budget — the dialog half of the ratchet.
 *
 * The page budget only saw `<p>` tags in pages, so every dense dialog in
 * components went uncounted (the Model roles dialog grew a paragraph per
 * field). This test counts static paragraphs in components: any `<p>` or
 * `DialogDescription` whose own text is longer than PROSE_CHARS and contains
 * no dynamic expression. Labels, hints and interpolated values do not count.
 *
 * A component may hold up to MAX_UNLISTED paragraphs. Dense ones are listed
 * with their current count and the numbers only go down.
 */

const PROSE_CHARS = 80;
/** No single component may exceed this unless it is listed below. */
const MAX_UNLISTED = 2;

const BUDGET: Record<string, number> = {
  'agent-analytics/agent-analytics-charts.tsx': 2,
  'agent-analytics/conversation-history-table.tsx': 1,
  'agent-sessions-picker.tsx': 1,
  'attachment-reader-card.tsx': 2,
  'handoff-fields.tsx': 3,
  'session-screenshot-dialog.tsx': 1,
  'session-settings-dialog.tsx': 1, // the destructive-operations warning
  'tool-setup-guide.tsx': 2,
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

describe('component copy budget', () => {
  test('no unlisted component holds more than two prose paragraphs', () => {
    const offenders = components
      .filter((file) => !(file in BUDGET))
      .map((file) => [file, proseParagraphs(readFileSync(join(root, file), 'utf8'))] as const)
      .filter(([, count]) => count > MAX_UNLISTED);
    expect(offenders).toEqual([]);
  });

  for (const [file, budget] of Object.entries(BUDGET)) {
    test(`${file} keeps at most ${budget} prose paragraph${budget === 1 ? '' : 's'}`, () => {
      expect(proseParagraphs(readFileSync(join(root, file), 'utf8'))).toBeLessThanOrEqual(budget);
    });
  }
});
