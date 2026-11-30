import '../common/env-alias';
// Bun test preload (see bunfig.toml [test] preload). Runs before any test
// file's imports resolve, so env vars set here take effect on module-level
// consts computed from them (e.g. manager.core.ts's getSessionsDir()).
//
// Points session storage at an isolated temp directory instead of this
// project's real .sessions/ — without this, any test that resolves
// SessionManager directly (bypassing restoreSessions(), so its in-memory
// state starts empty) will overwrite the real .sessions-index.json with its
// own incomplete state on the first upsert()/delete(), silently wiping the
// config of any real, already-paired session sharing this machine.
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

if (!process.env.BUNWA_LOCAL_STORE_BASE_DIR) {
  process.env.BUNWA_LOCAL_STORE_BASE_DIR = mkdtempSync(join(tmpdir(), 'bunwa-test-sessions-'));
}

// Internal SQLite files (audit, sending limits, templates) default to ./data.
// Without this the suite appends hundreds of fake session_started/
// session_deleted rows to the deployment's real audit.db and the dashboard's
// audit page is unreadable after a test run.
if (!process.env.BUNWA_STORAGE_DIR) {
  process.env.BUNWA_STORAGE_DIR = mkdtempSync(join(tmpdir(), 'bunwa-test-storage-'));
}

// Agent data too: a test that reads the stt/vision/chat role must not inherit
// whatever this machine has configured in the deployment's agent store.
if (!process.env.BUNWA_AGENT_DB_PATH) {
  process.env.BUNWA_AGENT_DB_PATH = join(mkdtempSync(join(tmpdir(), 'bunwa-test-agent-')), 'bunwa-agent.sqlite');
}

// Keyless access is opt-in in production (common/auth-policy.ts). The route
// tests exercise handlers without credentials, so the suite opts in here; tests
// that assert the closed default delete the variable themselves.
if (process.env.BUNWA_ALLOW_NO_AUTH === undefined) {
  process.env.BUNWA_ALLOW_NO_AUTH = 'true';
}
