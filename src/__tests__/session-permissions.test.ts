import { describe, it, expect, afterEach } from 'bun:test';
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, statSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { hardenSessionPermissions } from '../core/security/session-permissions';

let dir: string | null = null;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe('session permission hardening', () => {
  it('makes the session tree owner-only without touching outside roots', () => {
    dir = mkdtempSync(join(tmpdir(), 'bunwa-perms-'));
    const profile = join(dir, 'profile');
    mkdirSync(profile);
    const creds = join(profile, 'creds.json');
    writeFileSync(creds, '{"me":{}}');
    const outside = mkdtempSync(join(tmpdir(), 'bunwa-outside-'));
    const outsideFile = join(outside, 'keep.txt');
    writeFileSync(outsideFile, 'public');
    chmodSync(profile, 0o755);
    chmodSync(creds, 0o644);
    chmodSync(outsideFile, 0o644);

    hardenSessionPermissions(dir);

    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(profile).mode & 0o777).toBe(0o700);
    expect(statSync(creds).mode & 0o777).toBe(0o600);
    expect(statSync(outsideFile).mode & 0o777).toBe(0o644);
    rmSync(outside, { recursive: true, force: true });
  });

  it('does not throw when the session root is absent', () => {
    expect(() => hardenSessionPermissions(join(tmpdir(), 'missing-bunwa-sessions'))).not.toThrow();
  });
});
