import '../common/env-alias';
// Bun test preload (see bunfig.toml [test] preload). Runs before any test
// file's imports resolve, so env vars set here take effect on module-level
// consts computed from them (e.g. manager.core.ts's getSessionsDir()).
//
// Storage is ALWAYS isolated for the suite, never "only when unset": Bun
// auto-loads .env before this preload, so a developer's local Postgres URL
// and session directory would otherwise be adopted by every test. That is
// not hypothetical — with a .env present the suite overwrote the dev
// session index and dropped two paired sessions from it.
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const root = mkdtempSync(join(tmpdir(), 'bunwa-test-'));

// Any test that resolves SessionManager directly starts with empty in-memory
// state and writes its own view of the index on the first upsert()/delete().
// In a temp directory that harms nothing.
process.env.BUNWA_LOCAL_STORE_BASE_DIR = join(root, 'sessions');

// Internal SQLite files (audit, sending limits, templates): fake session and
// template rows must never land in a real store.
process.env.BUNWA_STORAGE_DIR = join(root, 'data');

// Agent data: a test that reads the stt/vision/chat role must not inherit
// whatever this machine has configured.
process.env.BUNWA_AGENT_DB_PATH = join(root, 'agent', 'bunwa-agent.sqlite');

// Media written by a test must not land in a real files folder.
process.env.WHATSAPP_FILES_FOLDER = join(root, 'files');

// The suite runs on SQLite. A test that exercises Postgres opts in itself
// after this preload (the PGlite conformance suite, the guarded integration
// test), so a .env driver never sends the whole suite to a live database.
process.env.BUNWA_DATABASE_DRIVER = 'sqlite';
delete process.env.BUNWA_DATABASE_URL;
delete process.env.WHATSAPP_SESSIONS_POSTGRESQL_URL;
delete process.env.WHATSAPP_SESSIONS_POSTGRESQL_SCHEMA;

// Keyless access is opt-in in production (common/auth-policy.ts). The route
// tests exercise handlers without credentials, so the suite opts in here; tests
// that assert the closed default delete the variable themselves.
if (process.env.BUNWA_ALLOW_NO_AUTH === undefined) {
  process.env.BUNWA_ALLOW_NO_AUTH = 'true';
}
