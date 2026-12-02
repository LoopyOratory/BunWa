import { describe, expect, test } from 'bun:test';
import { EventBuffer } from '../core/event-buffer';

function clock(start = 1_000_000) {
  let value = start;
  return { now: () => value, advance: (ms: number) => (value += ms) };
}

describe('event buffer', () => {
  test('replays events inside the window and drops older ones', () => {
    const time = clock();
    const buffer = new EventBuffer(30 * 60_000, 100, time.now);
    buffer.push('message', 'personal', { body: 'old' });
    time.advance(20 * 60_000);
    buffer.push('message', 'calltest', { body: 'recent' });
    time.advance(31 * 60_000);
    buffer.push('message.ack', 'personal', { ack: 3 });

    const all = buffer.list();
    expect(all.map((entry) => entry.event)).toEqual(['message.ack']);
    expect(buffer.size).toBe(1);
  });

  test('list accepts a custom window within the retained range', () => {
    const time = clock();
    const buffer = new EventBuffer(60 * 60_000, 100, time.now);
    buffer.push('message', 'personal', { body: 'old' });
    time.advance(20 * 60_000);
    buffer.push('message', 'calltest', { body: 'recent' });
    time.advance(31 * 60_000);
    buffer.push('message.ack', 'personal', { ack: 3 });

    expect(buffer.list('*', 35 * 60_000).map((entry) => entry.session)).toEqual(['calltest', 'personal']);
    expect(buffer.list('*', 60 * 60_000).map((entry) => entry.session)).toEqual([
      'personal',
      'calltest',
      'personal',
    ]);
  });

  test('filters by session', () => {
    const buffer = new EventBuffer(30 * 60_000, 100);
    buffer.push('message', 'personal', {});
    buffer.push('message', 'calltest', {});
    expect(buffer.list('personal').map((entry) => entry.session)).toEqual(['personal']);
    expect(buffer.list('*').length).toBe(2);
  });

  test('caps the buffer by count', () => {
    const buffer = new EventBuffer(30 * 60_000, 3);
    for (let index = 0; index < 5; index += 1) buffer.push('message', 'personal', { index });
    expect(buffer.size).toBe(3);
    expect(buffer.list().map((entry) => (entry.payload as { index: number }).index)).toEqual([2, 3, 4]);
  });
});
