/**
 * Speech-to-text for inbound WhatsApp voice notes (chat runtime).
 *
 * Configured like every other model role: `stt` with an OpenAI-compatible
 * provider — POST {baseUrl}/audio/transcriptions with the audio file. Env
 * fallbacks (BUNWA_STT_BASE_URL / _API_KEY / _MODEL) keep a single-provider
 * install working without touching the dashboard.
 *
 * When the primary provider fails (a rate-limited key answers 429, whisper is
 * down), transcription falls back to Gemini chat completions with inline WAV
 * audio, using GEMINI_API_KEY or the vision role's stored key. The audio is
 * converted to 16 kHz mono WAV with ffmpeg first — the same binary sendVoice
 * already depends on — because Gemini's inline path is unreliable with ogg.
 */

import { agentService } from './agent.service';

const STT_TIMEOUT_MS = 60_000;
const GEMINI_STT_MODEL = process.env.BUNWA_STT_GEMINI_MODEL || 'gemini-2.5-flash';

export interface TranscriptionInput {
  bytes: Buffer;
  mimetype: string;
  /** ISO language hint, optional. */
  language?: string;
}

/** Injectable seams so tests never touch the network or ffmpeg. */
export interface TranscribeDeps {
  fetchImpl?: typeof fetch;
  /** Defaults to spawning ffmpeg; tests replace it. */
  toWav?: (bytes: Buffer) => Promise<Buffer>;
  /** Per-agent STT override (agent.settings.media.stt); missing fields inherit the role. */
  stt?: { baseUrl?: string | null; model?: string | null; apiKey?: string | null };
}

async function getGeminiApiKey(): Promise<string> {
  const fromEnv = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  const vision = await agentService.getModelRoleSettingsSecrets('vision').catch(() => null);
  return vision?.apiKey?.trim() || '';
}

async function ffmpegToWav(bytes: Buffer): Promise<Buffer> {
  const proc = Bun.spawn(
    ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-ar', '16000', '-ac', '1', '-f', 'wav', 'pipe:1'],
    { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
  );
  proc.stdin.write(bytes);
  await proc.stdin.end();
  const [out, err] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
  ]);
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(`ffmpeg failed (${code}): ${err.slice(0, 200)}`);
  }
  return Buffer.from(out);
}

async function transcribeViaGemini(
  input: TranscriptionInput,
  apiKey: string,
  deps: TranscribeDeps,
): Promise<string | null> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const toWav = deps.toWav ?? ffmpegToWav;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STT_TIMEOUT_MS);
  try {
    const wav = await toWav(input.bytes);
    // Native generateContent, not the OpenAI-compatible endpoint: the latter
    // answers 503 or hangs for `input_audio`, while `inline_data` on the native
    // endpoint transcribes the same WAV reliably.
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_STT_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const requestBody = JSON.stringify({
      contents: [
        {
          parts: [
            { text: 'Transcribe this audio verbatim. Reply with the transcription only.' },
            { inline_data: { mime_type: 'audio/wav', data: wav.toString('base64') } },
          ],
        },
      ],
      generationConfig: { maxOutputTokens: 1024 },
    });
    // 503/429 from Gemini are routine spikes, not permanent failures; one retry
    // after a short pause keeps a voice note from being lost to a spike.
    let response: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
        signal: controller.signal,
      });
      if (response.ok || (response.status !== 503 && response.status !== 429)) break;
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 700));
    }
    if (!response || !response.ok) {
      console.warn(`stt: ${GEMINI_STT_MODEL} fallback -> HTTP ${response?.status ?? 'no response'}`);
      return null;
    }
    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const content = (data.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text?.trim() ?? '')
      .filter(Boolean)
      .join('\n')
      .trim();
    return content || null;
  } catch (error) {
    console.warn(`stt: gemini fallback failed: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}


/** Env key for a role provisioned without a stored secret. */
function providerEnvKey(baseUrl: string): string {
  const url = (baseUrl || '').toLowerCase();
  if (url.includes('opencode.ai')) return process.env.OPENCODE_GO_API_KEY?.trim() || '';
  if (url.includes('openai.com')) return process.env.OPENAI_API_KEY?.trim() || '';
  return '';
}

/**
 * Audio-capable chat models (OpenCode Go's MiMo and Gemini) take the clip as an
 * `input_audio` part on /chat/completions and expose no /audio/transcriptions
 * endpoint. Reasoning models can leave `content` null and put the transcript in
 * `reasoning`, so both are read.
 */
async function transcribeViaChatAudio(
  baseUrl: string,
  model: string,
  apiKey: string,
  input: TranscriptionInput,
  deps: TranscribeDeps,
): Promise<string | null> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const toWav = deps.toWav ?? ffmpegToWav;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STT_TIMEOUT_MS);
  try {
    const wav = await toWav(input.bytes);
    const response = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...(baseUrl.includes('opencode.ai') ? { 'x-opencode-session': 'bunwa-stt' } : {}),
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        temperature: 0,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Transcribe this audio verbatim. Output only the transcription, no commentary.' },
              { type: 'input_audio', input_audio: { data: wav.toString('base64'), format: 'wav' } },
            ],
          },
        ],
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      console.warn(`stt: ${model} audio-chat -> HTTP ${response.status}`);
      return null;
    }
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null; reasoning?: string | null; reasoning_content?: string | null } }>;
    };
    const message = data.choices?.[0]?.message;
    const text = (message?.content || message?.reasoning || message?.reasoning_content || '').trim();
    return text || null;
  } catch (error) {
    console.warn(`stt: ${model} audio-chat failed: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function transcribeAudio(input: TranscriptionInput, deps: TranscribeDeps = {}): Promise<string | null> {
  // An agent key may pass its own STT (base URL / model / key); anything missing
  // falls back to the platform `stt` role, then env defaults.
  const settings = await agentService
    .getModelRoleSettingsSecrets('stt')
    .catch(() => null);
  const baseUrl = (deps.stt?.baseUrl || settings?.baseUrl || process.env.BUNWA_STT_BASE_URL || '').trim();
  const apiKey = (deps.stt?.apiKey || settings?.apiKey || process.env.BUNWA_STT_API_KEY || '').trim();
  const model = (deps.stt?.model || settings?.model || process.env.BUNWA_STT_MODEL || '').trim();

  const envApiKey = providerEnvKey(baseUrl);
  const effectiveApiKey = apiKey || envApiKey;
  if (baseUrl && effectiveApiKey && model) {
    if (baseUrl.includes('opencode.ai')) {
      // OpenCode Go exposes chat models only; audio goes through chat/completions.
      const transcript = await transcribeViaChatAudio(baseUrl, model, effectiveApiKey, input, deps);
      if (transcript) return transcript;
    } else {
    const url = `${baseUrl.replace(/\/$/, '')}/audio/transcriptions`;
    const form = new FormData();
    const extension = input.mimetype.includes('ogg')
      ? 'ogg'
      : input.mimetype.includes('mp4') || input.mimetype.includes('m4a')
        ? 'm4a'
        : input.mimetype.includes('webm')
          ? 'webm'
          : 'mp3';
    form.append('file', new Blob([new Uint8Array(input.bytes)], { type: input.mimetype }), `voice-note.${extension}`);
    form.append('model', model);
    if (input.language) form.append('language', input.language);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), STT_TIMEOUT_MS);
    try {
      const fetchImpl = deps.fetchImpl ?? fetch;
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal: controller.signal,
      });
      if (response.ok) {
        const data = (await response.json()) as { text?: string };
        const text = data.text?.trim();
        if (text) return text;
      } else {
        console.warn(`stt: ${model} -> HTTP ${response.status}`);
      }
    } catch (error) {
      console.warn(`stt: transcription failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      clearTimeout(timer);
    }
    }
  }

  // Primary missing or failed — the fallback still gives the customer an answer.
  const geminiKey = await getGeminiApiKey();
  if (!geminiKey) return null;
  return transcribeViaGemini(input, geminiKey, deps);
}
