import * as fs from 'fs';
import * as path from 'path';

/**
 * WhatsApp session stores are plaintext by design: Baileys' creds.json and
 * Chrome's LocalAuth profile have to be readable by the engine that owns them.
 * There is no portable way to encrypt those files while both libraries are
 * running, so the least-privilege boundary is the filesystem owner.
 *
 * Apply owner-only permissions to the existing tree and set a restrictive
 * umask at boot, so newly-created session files are not world-readable.
 */
export function hardenSessionPermissions(root = path.join(process.cwd(), '.sessions')): void {
  if (process.platform === 'win32') return;
  let entries: string[];
  try {
    entries = fs.readdirSync(root);
  } catch {
    return;
  }

  const walk = (target: string): void => {
    try {
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink()) return;
      if (stat.isDirectory()) {
        fs.chmodSync(target, 0o700);
        for (const entry of fs.readdirSync(target)) walk(path.join(target, entry));
      } else {
        fs.chmodSync(target, 0o600);
      }
    } catch {
      // A file can disappear while the engine rotates it; next boot will
      // tighten it again. Never fail startup for a permission sweep.
    }
  };

  fs.chmodSync(root, 0o700);
  for (const entry of entries) walk(path.join(root, entry));
}
