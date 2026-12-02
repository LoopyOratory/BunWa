import { describe, expect, test } from 'bun:test';
import { readChatSessions } from '../core/agent/chat-bindings';

describe('chat session bindings', () => {
  test('reads the legacy single session', () => {
    expect(readChatSessions({ enabled: true, session: 'personal' })).toEqual(['personal']);
  });

  test('reads several sessions and removes duplicates', () => {
    expect(
      readChatSessions({
        enabled: true,
        sessions: ['personal', 'calltest', 'personal', '  callpeer  ', 42],
      }),
    ).toEqual(['personal', 'calltest', 'callpeer']);
  });

  test('merges the legacy field without repeating a session', () => {
    expect(readChatSessions({ enabled: true, sessions: ['personal'], session: 'personal' })).toEqual([
      'personal',
    ]);
    expect(readChatSessions({ enabled: true, sessions: ['personal'], session: 'calltest' })).toEqual([
      'personal',
      'calltest',
    ]);
  });

  test('no sessions when replies are disabled or the value is malformed', () => {
    expect(readChatSessions({ enabled: false, session: 'personal', sessions: ['calltest'] })).toEqual([]);
    expect(readChatSessions({ enabled: true })).toEqual([]);
    expect(readChatSessions(null)).toEqual([]);
    expect(readChatSessions('personal')).toEqual([]);
  });
});
