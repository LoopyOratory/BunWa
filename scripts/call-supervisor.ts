#!/usr/bin/env bun
/**
 * Restart a call-agent process when its live socket or bridge exits.
 *
 * The Gemini Live socket expires (1008) and the Fish bridge can lose its
 * engine connection; keeping either alive with a shell `while true` is easy to
 * forget and hides repeated crashes. This supervisor adds exponential backoff
 * and refuses to spin forever on a broken configuration.
 *
 *   bun run scripts/call-supervisor.ts -- bun run scripts/call-live.ts
 *   bun run scripts/call-supervisor.ts -- bun run scripts/fish-bridge.ts
 */
import { spawn } from 'child_process';

const raw = process.argv.slice(2);
const separator = raw.indexOf('--');
const command = separator >= 0 ? raw.slice(separator + 1) : raw;
if (!command.length) {
  console.error('Usage: bun run scripts/call-supervisor.ts -- <command> [...args]');
  process.exit(2);
}

const maxRestarts = Number(process.env.BUNWA_CALL_SUPERVISOR_MAX_RESTARTS || '20');
const maxDelayMs = Number(process.env.BUNWA_CALL_SUPERVISOR_MAX_DELAY_MS || '30000');
let stopping = false;
let restarts = 0;

function stop(signal: NodeJS.Signals): void {
  stopping = true;
  console.log(`[call-supervisor] ${signal} received; stopping child`);
}

process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main(): Promise<void> {
  while (!stopping) {
    const startedAt = Date.now();
    console.log(`[call-supervisor] starting: ${command.join(' ')}`);
    const child = spawn(command[0], command.slice(1), {
      stdio: 'inherit',
      env: process.env,
    });
    const code = await new Promise<number>((resolve) => {
      child.once('error', () => resolve(1));
      child.once('exit', (exitCode, signal) => {
        resolve(exitCode ?? (signal ? 1 : 0));
      });
    });
    if (stopping) break;

    // A process that lived for a minute was healthy; reset the backoff.
    if (Date.now() - startedAt > 60_000) restarts = 0;
    restarts += 1;
    if (restarts > maxRestarts) {
      console.error(`[call-supervisor] giving up after ${restarts - 1} restarts (exit ${code})`);
      process.exit(1);
    }
    const delay = Math.min(maxDelayMs, 1_000 * 2 ** Math.min(restarts - 1, 5));
    console.error(`[call-supervisor] child exited ${code}; restart ${restarts}/${maxRestarts} in ${delay}ms`);
    await sleep(delay);
  }
}

void main();
