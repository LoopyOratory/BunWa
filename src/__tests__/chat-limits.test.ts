import { describe, expect, test } from 'bun:test';
import { validateButtons, validateList, validatePoll } from '../common/validation/chat-limits';

describe('chat limits', () => {
  test('a poll needs 2 to 12 non-empty options', () => {
    expect(validatePoll({ name: 'Pick', options: ['A', 'B'] })).toBeNull();
    expect(validatePoll({ name: 'Pick', options: ['A'] })).toContain('2 to 12');
    expect(validatePoll({ name: 'Pick', options: Array.from({ length: 13 }, (_, i) => String(i)) })).toContain('2 to 12');
    expect(validatePoll({ name: 'Pick', options: ['A', ' '] })).toContain('cannot be empty');
    expect(validatePoll({ name: '', options: ['A', 'B'] })).toContain('name');
  });

  test('at most 3 buttons, each with text', () => {
    expect(validateButtons([{ text: 'A' }, { text: 'B' }])).toBeNull();
    expect(validateButtons([])).toContain('1 to 3');
    expect(validateButtons([{ text: 'A' }, { text: 'B' }, { text: 'C' }, { text: 'D' }])).toContain('at most 3');
    expect(validateButtons([{ text: ' ' }])).toContain('needs text');
  });

  test('a list needs 1-3 sections, rows with title and rowId, at most 10 rows', () => {
    const row = (n: number) => ({ title: `Row ${n}`, rowId: `r${n}` });
    expect(validateList([{ title: 'S', rows: [row(1), row(2)] }])).toBeNull();
    expect(validateList([])).toContain('at least 1 section');
    expect(validateList([1, 2, 3, 4].map((n) => ({ title: `S${n}`, rows: [row(n)] })))).toContain('at most 3');
    expect(validateList([{ title: 'S', rows: Array.from({ length: 11 }, (_, i) => row(i)) }])).toContain('at most 10');
    expect(validateList([{ title: 'S', rows: [{ title: 'No id' }] }])).toContain('rowId');
  });
});
