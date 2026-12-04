import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

/**
 * Light-mode visibility, pinned.
 *
 * The day theme once had excellent text (14:1) on invisible surfaces: a
 * mint-on-mint hairline measured 1.08:1 and white cards sat 1.02:1 off the
 * page, so cards, inputs and dividers had no edge at all. These checks read
 * the real tokens out of src/index.css, so "beautiful but not visible" cannot
 * quietly come back.
 */

const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');

function themeTokens(): Record<string, string> {
  const start = css.indexOf(':root {');
  const end = css.indexOf('.dark {', start);
  const block = css.slice(start, end);
  const tokens: Record<string, string> = {};
  for (const [, key, value] of block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    tokens[key] = value.toLowerCase();
  }
  return tokens;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const channel = (value: number) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

const tokens = themeTokens();

const CHECKS: Array<[string, string, string, number]> = [
  ['body text on the page', 'foreground', 'background', 7],
  ['muted text on a card', 'muted-foreground', 'card', 4.5],
  ['secondary text on its fill', 'secondary-foreground', 'secondary', 4.5],
  ['accent text on its fill', 'accent-foreground', 'accent', 4.5],
  ['button label on primary', 'primary-foreground', 'primary', 4.5],
  ['form field line on a card', 'input', 'card', 3],
  ['card edge on a card', 'border', 'card', 1.5],
  ['card against the page', 'card', 'background', 1.1],
  ['active sidebar item against the sidebar', 'sidebar-accent', 'sidebar', 1.25],
];

describe('light theme contrast', () => {
  test('reads the day tokens from index.css', () => {
    expect(tokens.background).toBe('#e6f6ee');
    expect(tokens.input).not.toBe(tokens.border);
  });

  for (const [label, foreground, background, minimum] of CHECKS) {
    test(`${label} is at least ${minimum}:1`, () => {
      expect(tokens[foreground]).toBeDefined();
      expect(tokens[background]).toBeDefined();
      expect(contrast(tokens[foreground], tokens[background])).toBeGreaterThanOrEqual(minimum);
    });
  }
});
