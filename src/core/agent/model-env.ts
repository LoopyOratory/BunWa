/**
 * The environment variable a provider reads when the stored api key is blank.
 * Mirrors the dashboard's "leave the key blank to use the env var" behaviour.
 *
 * Shared by the chat runtime (which calls the model) and the setup readiness
 * check (which reports whether there is anything to call), so the two can
 * never disagree about what "configured" means.
 */
export function providerEnvApiKey(baseUrl: string | null | undefined): string {
  const url = (baseUrl ?? '').toLowerCase();
  if (url.includes('opencode.ai')) return process.env.OPENCODE_GO_API_KEY?.trim() || '';
  if (url.includes('openai.com')) return process.env.OPENAI_API_KEY?.trim() || '';
  if (url.includes('generativelanguage') || url.includes('googleapis.com')) {
    return process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || '';
  }
  if (url.includes('anthropic.com')) return process.env.ANTHROPIC_API_KEY?.trim() || '';
  return '';
}

/** True when a model role has a model, an endpoint and some way to authenticate. */
export function modelRoleIsCallable(role: {
  baseUrl?: string | null;
  model?: string | null;
  hasApiKey?: boolean;
} | null | undefined): boolean {
  if (!role?.baseUrl || !role.model) return false;
  return Boolean(role.hasApiKey) || Boolean(providerEnvApiKey(role.baseUrl));
}
