import { readFile, readdir, stat, statfs } from 'fs/promises';
import { join, resolve } from 'path';
import os from 'os';

const CLK_TCK = 100;
const DISK_CACHE_MS = 60_000;

export interface SessionResourceUsage {
  name: string;
  engine: string;
  status: string;
  /** Browser processes owned by this session; 0 for in-process engines. */
  processes: number;
  rssBytes: number;
  /** Average CPU since the browser processes started, summed across them. */
  cpuPercent: number;
  diskBytes: number;
  /** True when the engine runs inside the Bun process (BUNWEB). */
  inProcess: boolean;
}

export interface ResourceSnapshot {
  generatedAt: string;
  process: {
    pid: number;
    uptimeSeconds: number;
    rssBytes: number;
    heapUsedBytes: number;
    heapTotalBytes: number;
    cpuPercent: number;
  };
  system: {
    cpuCount: number;
    load: { one: number; five: number; fifteen: number };
    memory: { totalBytes: number; usedBytes: number; availableBytes: number };
    swap: { totalBytes: number; usedBytes: number };
    disk: { path: string; totalBytes: number; usedBytes: number; availableBytes: number } | null;
  };
  sessions: SessionResourceUsage[];
}

interface SessionInput {
  name: string;
  status: string;
  config?: { engine?: string };
}

interface ProcStat {
  utime: number;
  stime: number;
  starttime: number;
}

/** /proc/<pid>/stat, split after the comm field which may contain spaces. */
export function parseProcStat(raw: string): ProcStat | null {
  const close = raw.lastIndexOf(')');
  if (close === -1) return null;
  const fields = raw.slice(close + 2).trim().split(/\s+/);
  // fields[0] is state (field 3). utime=14 → 11, stime=15 → 12, starttime=22 → 19.
  const utime = Number(fields[11]);
  const stime = Number(fields[12]);
  const starttime = Number(fields[19]);
  if (!Number.isFinite(utime) || !Number.isFinite(stime) || !Number.isFinite(starttime)) return null;
  return { utime, stime, starttime };
}

export function parseMeminfo(raw: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const line of raw.split('\n')) {
    const match = line.match(/^(\w+):\s+(\d+)\s+kB/);
    if (match) out[match[1]] = Number(match[2]) * 1024;
  }
  return out;
}

async function readSystemUptime(): Promise<number> {
  try {
    const raw = await readFile('/proc/uptime', 'utf8');
    return Number(raw.split(' ')[0]) || 0;
  } catch {
    return os.uptime();
  }
}

async function readProcStat(pid: string): Promise<ProcStat | null> {
  try {
    return parseProcStat(await readFile(`/proc/${pid}/stat`, 'utf8'));
  } catch {
    return null;
  }
}

async function readRssBytes(pid: string): Promise<number> {
  try {
    const status = await readFile(`/proc/${pid}/status`, 'utf8');
    const match = status.match(/^VmRSS:\s+(\d+)\s+kB/m);
    return match ? Number(match[1]) * 1024 : 0;
  } catch {
    return 0;
  }
}

async function directorySize(path: string): Promise<number> {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    let total = 0;
    for (const entry of entries) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) total += await directorySize(full);
      else if (entry.isFile()) {
        try {
          total += (await stat(full)).size;
        } catch {
          // A file may disappear between readdir and stat.
        }
      }
    }
    return total;
  } catch {
    return 0;
  }
}

export class ResourceMonitor {
  private readonly sessionsBase: string;
  private readonly diskCache = new Map<string, { bytes: number; at: number }>();

  constructor(sessionsBase?: string) {
    this.sessionsBase = resolve(
      sessionsBase ?? process.env.BUNWA_LOCAL_STORE_BASE_DIR ?? join(process.cwd(), '.sessions'),
    );
  }

  async snapshot(sessions: SessionInput[]): Promise<ResourceSnapshot> {
    const uptime = await readSystemUptime();
    const [meminfo, chrome, disk, diskBytes] = await Promise.all([
      readFile('/proc/meminfo', 'utf8').catch(() => ''),
      this.collectBrowserUsage(uptime),
      this.systemDisk(),
      Promise.all(sessions.map((session) => this.sessionDiskBytes(session.name))),
    ]);

    const memory = parseMeminfo(meminfo);
    const totalBytes = memory.MemTotal ?? os.totalmem();
    const availableBytes = memory.MemAvailable ?? os.freemem();
    const usedBytes = Math.max(0, totalBytes - availableBytes);
    const swapTotal = memory.SwapTotal ?? 0;
    const swapFree = memory.SwapFree ?? 0;

    const usage = process.memoryUsage();
    const cpu = process.cpuUsage();
    const processUptime = process.uptime();
    const cpuPercent =
      processUptime > 0 ? ((cpu.user + cpu.system) / 1_000_000 / processUptime) * 100 : 0;

    return {
      generatedAt: new Date().toISOString(),
      process: {
        pid: process.pid,
        uptimeSeconds: Math.round(processUptime),
        rssBytes: usage.rss,
        heapUsedBytes: usage.heapUsed,
        heapTotalBytes: usage.heapTotal,
        cpuPercent: Math.round(cpuPercent * 10) / 10,
      },
      system: {
        cpuCount: os.cpus().length,
        load: {
          one: os.loadavg()[0],
          five: os.loadavg()[1],
          fifteen: os.loadavg()[2],
        },
        memory: { totalBytes, usedBytes, availableBytes },
        swap: { totalBytes: swapTotal, usedBytes: Math.max(0, swapTotal - swapFree) },
        disk,
      },
      sessions: sessions.map((session, index) => {
        const engine = String(session.config?.engine ?? '').toUpperCase() || 'BUNWEB';
        const browser = chrome.get(session.name);
        return {
          name: session.name,
          engine,
          status: session.status,
          processes: browser?.processes ?? 0,
          rssBytes: browser?.rssBytes ?? 0,
          cpuPercent: Math.round((browser?.cpuPercent ?? 0) * 10) / 10,
          diskBytes: diskBytes[index],
          inProcess: engine !== 'WEBJS',
        };
      }),
    };
  }

  /** Sum RSS and average CPU for every Chrome process owning a session profile. */
  private async collectBrowserUsage(
    uptime: number,
  ): Promise<Map<string, { processes: number; rssBytes: number; cpuPercent: number }>> {
    const result = new Map<string, { processes: number; rssBytes: number; cpuPercent: number }>();
    const prefix = join(this.sessionsBase, 'webjs', 'session-');
    let pids: string[];
    try {
      pids = (await readdir('/proc')).filter((entry) => /^\d+$/.test(entry));
    } catch {
      return result;
    }

    await Promise.all(
      pids.map(async (pid) => {
        let cmdline: string;
        try {
          cmdline = (await readFile(`/proc/${pid}/cmdline`, 'utf8')).replace(/\0/g, ' ');
        } catch {
          return;
        }
        const match = cmdline.match(/--user-data-dir=(\S+)/);
        if (!match) return;
        const profile = match[1];
        if (!profile.startsWith(prefix)) return;
        const name = profile.slice(prefix.length).split('/')[0];
        if (!name) return;

        const [stat, rss] = await Promise.all([readProcStat(pid), readRssBytes(pid)]);
        const current = result.get(name) ?? { processes: 0, rssBytes: 0, cpuPercent: 0 };
        current.processes += 1;
        current.rssBytes += rss;
        if (stat) {
          const elapsed = uptime - stat.starttime / CLK_TCK;
          if (elapsed > 0) {
            current.cpuPercent += ((stat.utime + stat.stime) / CLK_TCK / elapsed) * 100;
          }
        }
        result.set(name, current);
      }),
    );
    return result;
  }

  private async sessionDiskBytes(name: string): Promise<number> {
    const cached = this.diskCache.get(name);
    if (cached && Date.now() - cached.at < DISK_CACHE_MS) return cached.bytes;
    const sizes = await Promise.all([
      directorySize(join(this.sessionsBase, 'webjs', `session-${name}`)),
      directorySize(join(this.sessionsBase, 'bunweb', name)),
    ]);
    const bytes = sizes.reduce((sum, value) => sum + value, 0);
    this.diskCache.set(name, { bytes, at: Date.now() });
    return bytes;
  }

  private async systemDisk(): Promise<ResourceSnapshot['system']['disk']> {
    try {
      const info = await statfs(this.sessionsBase);
      const blockSize = Number(info.bsize);
      const totalBytes = Number(info.blocks) * blockSize;
      const availableBytes = Number(info.bavail) * blockSize;
      return {
        path: this.sessionsBase,
        totalBytes,
        usedBytes: Math.max(0, totalBytes - Number(info.bfree) * blockSize),
        availableBytes,
      };
    } catch {
      return null;
    }
  }
}
