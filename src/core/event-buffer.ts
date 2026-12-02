export interface BufferedEvent {
  event: string;
  session: string;
  payload: unknown;
  timestamp: number;
}

/**
 * A small in-memory ring buffer for the Event monitor. It keeps a rolling
 * window (30 minutes by default) so opening the page shows recent traffic
 * instead of an empty table. Nothing is persisted: a restart starts empty.
 */
export class EventBuffer {
  private entries: BufferedEvent[] = [];

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 5000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  push(event: string, session: string, payload: unknown): void {
    const timestamp = this.now();
    this.entries.push({ event, session, payload, timestamp });
    this.trim(timestamp);
  }

  list(session = '*', sinceMs = this.ttlMs): BufferedEvent[] {
    const cutoff = this.now() - sinceMs;
    return this.entries.filter(
      (entry) => entry.timestamp >= cutoff && (session === '*' || entry.session === session),
    );
  }

  get size(): number {
    return this.entries.length;
  }

  private trim(now: number): void {
    const cutoff = now - this.ttlMs;
    let first = 0;
    while (first < this.entries.length && this.entries[first].timestamp < cutoff) first += 1;
    if (first > 0) this.entries.splice(0, first);
    if (this.entries.length > this.maxEntries) {
      this.entries.splice(0, this.entries.length - this.maxEntries);
    }
  }
}
