import 'reflect-metadata';
import { describe, expect, test } from 'bun:test';
import { transcribeAudio } from '../core/agent/stt';

// transcribeAudio logs through console.warn; silence it for test output.
const originalWarn = console.warn;
console.warn = () => {};

const AUDIO = Buffer.from('FAKE-OGG-BYTES');
const WAV = Buffer.concat([AUDIO, Buffer.from('-wav')]);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/**
 * These tests must behave identically whether or not a real `stt` row exists
 * in the store: fetchImpl intercepts every /audio/transcriptions call, so the
 * primary leg is exercised through either the DB row or the env fallbacks.
 */
describe('stt fallback', () => {
  test('a failed primary falls back to Gemini inline audio and returns its transcript', async () => {
    process.env.GEMINI_API_KEY = 'gemini-test-key';
    const calls: Array<{ url: string; body?: string }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url instanceof Request ? url.url : url);
      calls.push({ url: target, body: typeof init?.body === 'string' ? init.body : undefined });
      if (target.includes('/audio/transcriptions')) {
        return jsonResponse({ error: 'rate limited' }, 429);
      }
      if (target.includes(':generateContent')) {
        return jsonResponse({ candidates: [{ content: { parts: [{ text: '  Hello from the fallback  ' }] } }] });
      }
      return jsonResponse({ error: 'unexpected endpoint' }, 500);
    }) as unknown as typeof fetch;

    const transcript = await transcribeAudio(
      { bytes: AUDIO, mimetype: 'audio/ogg; codecs=opus' },
      { fetchImpl, toWav: async () => WAV },
    );

    expect(transcript).toBe('Hello from the fallback');
    const geminiCall = calls.find((c) => c.url.includes('generativelanguage'));
    expect(geminiCall).toBeDefined();
    const body = JSON.parse(geminiCall!.body!);
    expect(geminiCall!.url).toContain('gemini-2.5-flash:generateContent');
    const audioPart = body.contents[0].parts.find((part: any) => part.inline_data);
    expect(audioPart.inline_data.mime_type).toBe('audio/wav');
    expect(audioPart.inline_data.data).toBe(WAV.toString('base64'));
  });

  test('an OpenCode audio chat model is used through chat/completions', async () => {
    const saved = { ...process.env };
    process.env.BUNWA_STT_BASE_URL = 'https://opencode.ai/inference/go/openai/v1';
    process.env.BUNWA_STT_API_KEY = 'oc-test-key';
    process.env.BUNWA_STT_MODEL = 'mimo-v2.6-flash';
    process.env.OPENCODE_GO_API_KEY = 'oc-test-key';
    const calls: Array<{ url: string; headers: Record<string, string>; body?: string }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url instanceof Request ? url.url : url);
      calls.push({ url: target, headers: (init?.headers ?? {}) as Record<string, string>, body: typeof init?.body === 'string' ? init.body : undefined });
      // Reasoning models put the transcript in `reasoning` with content null.
      return jsonResponse({ choices: [{ message: { content: null, reasoning: '  Hello from MiMo  ' } }] });
    }) as unknown as typeof fetch;
    try {
      const transcript = await transcribeAudio(
        { bytes: AUDIO, mimetype: 'audio/ogg; codecs=opus' },
        { fetchImpl, toWav: async () => WAV },
      );
      expect(transcript).toBe('Hello from MiMo');
      const call = calls.find((c) => c.url.includes('/chat/completions'));
      expect(call).toBeDefined();
      expect(call!.url).toContain('opencode.ai');
      expect(call!.headers['x-opencode-session']).toBe('bunwa-stt');
      const body = JSON.parse(call!.body!);
      expect(body.model).toBe('mimo-v2.6-flash');
      const audioPart = body.messages[0].content.find((part: any) => part.type === 'input_audio');
      expect(audioPart.input_audio.format).toBe('wav');
    } finally {
      for (const key of ['BUNWA_STT_BASE_URL', 'BUNWA_STT_API_KEY', 'BUNWA_STT_MODEL', 'OPENCODE_GO_API_KEY'] as const) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }
  });

  test('a working primary result is returned without the fallback', async () => {
    // The primary leg only exists when an stt role (or env) is configured. Without
    // it the test skipped the endpoint it is about and fell into ffmpeg + Gemini,
    // which fails on a machine that has no ffmpeg for fake bytes — green locally,
    // red in CI. Configure a primary explicitly so the test always exercises it.
    const saved = { base: process.env.BUNWA_STT_BASE_URL, key: process.env.BUNWA_STT_API_KEY, model: process.env.BUNWA_STT_MODEL };
    process.env.BUNWA_STT_BASE_URL = 'https://stt.test/v1';
    process.env.BUNWA_STT_API_KEY = 'stt-test-key';
    process.env.BUNWA_STT_MODEL = 'whisper-test';
    const fetchImpl = (async (url: string | URL | Request) => {
      const target = String(url instanceof Request ? url.url : url);
      if (target.includes('/audio/transcriptions')) {
        return jsonResponse({ text: 'primary transcript' });
      }
      throw new Error('fallback should not be reached');
    }) as unknown as typeof fetch;

    try {
      const transcript = await transcribeAudio({ bytes: AUDIO, mimetype: 'audio/ogg' }, { fetchImpl });
      expect(transcript).toBe('primary transcript');
    } finally {
      for (const [name, value] of [
        ['BUNWA_STT_BASE_URL', saved.base],
        ['BUNWA_STT_API_KEY', saved.key],
        ['BUNWA_STT_MODEL', saved.model],
      ] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  test('primary and fallback both failing returns null', async () => {
    process.env.GEMINI_API_KEY = 'gemini-test-key';
    const fetchImpl = (async (url: string | URL | Request) => {
      const target = String(url instanceof Request ? url.url : url);
      if (target.includes('/audio/transcriptions')) return jsonResponse({}, 429);
      return jsonResponse({}, 503);
    }) as unknown as typeof fetch;

    const transcript = await transcribeAudio(
      { bytes: AUDIO, mimetype: 'audio/ogg' },
      { fetchImpl, toWav: async () => WAV },
    );
    expect(transcript).toBeNull();
  });
});

console.warn = originalWarn;
