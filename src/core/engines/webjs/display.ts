import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

let displayReady: Promise<void> | null = null;

function displaySocket(display: string): string {
  const number = display.replace(/^.*:/, '').split('.')[0];
  return path.join('/tmp/.X11-unix', `X${number}`);
}

function findXvfb(): string | null {
  const candidates = [
    process.env.XVFB_PATH,
    '/usr/bin/Xvfb',
    '/usr/local/bin/Xvfb',
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // try the next path
    }
  }
  return null;
}

/**
 * WEBJS calls need a headful Chrome, and headful Chrome needs an X server.
 * Start Xvfb from the app itself so a session start does not depend on the
 * container's CMD/entrypoint being preserved by the orchestrator. The entrypoint
 * also starts Xvfb when possible; in that case the socket already exists and
 * this function is a no-op.
 */
export function ensureHeadfulDisplay(): Promise<void> {
  if (displayReady) return displayReady;

  displayReady = (async () => {
    const display = process.env.DISPLAY?.trim() || ':99';
    const socket = displaySocket(display);

    if (fs.existsSync(socket)) {
      process.env.DISPLAY = display;
      return;
    }

    const xvfb = findXvfb();
    if (!xvfb) {
      throw new Error(
        'Headful WEBJS requires Xvfb, but no Xvfb binary was found. ' +
          'Use the bunwa:chrome image or set WEBJS_HEADLESS=1.',
      );
    }

    const child = spawn(
      xvfb,
      [display, '-screen', '0', '1440x900x24', '-nolisten', 'tcp'],
      {
        detached: true,
        stdio: 'ignore',
      },
    );
    child.unref();

    const deadline = Date.now() + 5_000;
    while (!fs.existsSync(socket) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    if (!fs.existsSync(socket)) {
      throw new Error(`Xvfb failed to start on ${display}`);
    }

    process.env.DISPLAY = display;
    process.once('exit', () => {
      try {
        child.kill();
      } catch {
        // best effort
      }
    });
  })().catch((err) => {
    // Allow a later session start to retry after a transient failure.
    displayReady = null;
    throw err;
  });

  return displayReady;
}
