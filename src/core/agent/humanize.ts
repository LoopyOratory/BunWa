/**
 * Human pacing for agent replies.
 *
 * A fixed, very short hold reads as a bot and is one of the signals WhatsApp
 * uses when it removes a companion. The reply pipeline reads the message,
 * pauses, shows typing for a length-aware time, stops typing, waits a beat,
 * then sends. Every bound is env-tunable so the pace can be slowed without a
 * rebuild; BUNWA_CHAT_HUMANIZE=0 disables the delays.
 */

function envMs(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw >= 0 ? raw : fallback;
}

function between(min: number, max: number, random: () => number): number {
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  return low + random() * (high - low);
}

export interface HumanizeConfig {
  enabled: boolean;
  typingMinMs: number;
  typingMaxMs: number;
  typingMsPerChar: number;
  readMinMs: number;
  readMaxMs: number;
  pauseMinMs: number;
  pauseMaxMs: number;
}

export function humanizeConfig(): HumanizeConfig {
  return {
    enabled: process.env.BUNWA_CHAT_HUMANIZE !== '0',
    typingMinMs: envMs('BUNWA_CHAT_TYPING_MIN_MS', 8_000),
    typingMaxMs: envMs('BUNWA_CHAT_TYPING_MAX_MS', 22_000),
    typingMsPerChar: envMs('BUNWA_CHAT_TYPING_MS_PER_CHAR', 45),
    readMinMs: envMs('BUNWA_CHAT_READ_MIN_MS', 700),
    readMaxMs: envMs('BUNWA_CHAT_READ_MAX_MS', 2_200),
    pauseMinMs: envMs('BUNWA_CHAT_SEND_PAUSE_MIN_MS', 900),
    pauseMaxMs: envMs('BUNWA_CHAT_SEND_PAUSE_MAX_MS', 2_400),
  };
}

/** Time between the read receipt and the typing indicator starting. */
export function readDelayMs(config: HumanizeConfig, random: () => number = Math.random): number {
  if (!config.enabled) return 0;
  return Math.round(between(config.readMinMs, config.readMaxMs, random));
}

/**
 * Typing time for a reply: the longer the reply, the longer the "typing".
 * Baseline jitter keeps identical-length replies from looking scripted.
 */
export function typingMsForReply(
  reply: string,
  config: HumanizeConfig,
  random: () => number = Math.random,
): number {
  if (!config.enabled) return 0;
  const baseline = between(config.typingMinMs, config.typingMaxMs, random);
  const byLength = reply.length * config.typingMsPerChar;
  return Math.round(Math.min(config.typingMaxMs, Math.max(config.typingMinMs, byLength, baseline)));
}

/** Beat between "stop typing" and the message landing. */
export function sendPauseMs(config: HumanizeConfig, random: () => number = Math.random): number {
  if (!config.enabled) return 0;
  return Math.round(between(config.pauseMinMs, config.pauseMaxMs, random));
}
