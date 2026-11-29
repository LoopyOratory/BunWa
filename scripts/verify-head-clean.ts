#!/usr/bin/env bun
/**
 * Run the suite from a clean export of a commit with a stubbed `agentService`.
 *
 * The api-level tests inside the suite call BunWa's own handlers, which reach
 * chat-runtime.ts / stt.ts and read the agent store. On a machine with real
 * agent data that store answers with the owner's models and keys, so the
 * chat-runtime and stt suites pass locally while the same commit fails in CI.
 * This patch is test-only: it never runs the agent SQL at all.
 */
import { mkdtempSync, rmSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const extra = process.argv.slice(2);
const root = mkdtempSync(join(tmpdir(), 'bunwa-head-'));
try {
  // 1. export the commit under test (default: HEAD) without touching the worktree
  const ref = process.env.BUNWA_VERIFY_REF || 'HEAD';
  const archive = Bun.spawnSync(['git', 'archive', ref], { stdout: 'pipe' });
  if (archive.exitCode !== 0) throw new Error(`git archive failed: ${archive.stderr.toString()}`);
  const tar = Bun.spawnSync(['tar', '-x', '-C', root], { stdin: archive.stdout });
  if (tar.exitCode !== 0) throw new Error(`tar failed: ${tar.stderr.toString()}`);

  // 2. borrow the installed dependency tree
  const sourceModules = join(process.cwd(), 'node_modules');
  if (!existsSync(sourceModules)) throw new Error('node_modules missing — run bun install first');
  symlinkSync(sourceModules, join(root, 'node_modules'));

  // 3. stub the agent store preload so no test reads or writes real agent data
  const preload = join(root, 'src/__tests__/zz-verify-stub-agent-service.ts');
  await Bun.write(
    preload,
    `import { mock } from 'bun:test';
const reply = async () => ({ choices: [{ message: { content: 'OK' } }] });
globalThis.fetch = (async () => new Response(JSON.stringify(await reply()), {
  status: 200, headers: { 'content-type': 'application/json' },
})) as typeof fetch;
mock.module('../core/agent/agent.sql', () => ({
  createAgentStore: async () => { throw new Error('agent store is stubbed in the clean-verify run'); },
}));
mock.module('../core/agent/agent.service', () => {
  const empty = async () => ({ id: 'default', provider: 'openai-compatible', baseUrl: '', hasApiKey: false,
    model: '', fallbackProvider: 'openai-compatible', fallbackBaseUrl: '', hasFallbackApiKey: false,
    fallbackModel: '', updatedAt: '' });
  const agentService = new Proxy({}, { get: (target, prop) => (prop === 'then' ? undefined : empty) });
  const agentServiceInternal = agentService;
  return { agentService, agentServiceInternal, AgentService: class {}, setAgentStoreForTests: () => {} };
});
`,
  );
  const bunfigPath = join(root, 'bunfig.toml');
  const bunfig = await Bun.file(bunfigPath).text();
  await Bun.write(bunfigPath, bunfig.replace(
    'preload = ["./src/__tests__/setup.ts"]',
    'preload = ["./src/__tests__/setup.ts", "./src/__tests__/zz-verify-stub-agent-service.ts"]',
  ));

  // 4. run the CI command
  const run = Bun.spawnSync([process.execPath, 'run', 'test', ...extra], { cwd: root, stdout: 'inherit', stderr: 'inherit' });
  process.exit(run.exitCode ?? 1);
} finally {
  rmSync(root, { recursive: true, force: true });
}
