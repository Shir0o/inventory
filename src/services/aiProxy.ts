import { auth } from '../firebase';
import { sanitizeTextForAi } from '../lib/aiSanitizer';
import { hasAiConsent } from '../lib/privacy';

// All Gemini traffic goes through the authenticated Worker proxy; no API key is
// ever embedded in the client bundle.
const DEFAULT_AI_PROXY_URL = 'https://lit-ledger-mcp.yilongwang05.workers.dev/ai/generate';

export class AiConsentRequiredError extends Error {
  constructor() {
    super('AI features require accepting optional features in the privacy banner or Settings.');
    this.name = 'AiConsentRequiredError';
  }
}

export interface AiGenerationRequest {
  model: string;
  prompt: string;
  responseMimeType?: 'application/json' | 'text/plain';
  responseSchema?: Record<string, unknown>;
}

export function aiProxyUrl(): string {
  return import.meta.env.VITE_AI_PROXY_URL || DEFAULT_AI_PROXY_URL;
}

export async function generateAiContent(request: AiGenerationRequest): Promise<string> {
  if (!hasAiConsent()) throw new AiConsentRequiredError();
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in to use AI features.');

  const idToken = await user.getIdToken();
  const response = await fetch(aiProxyUrl(), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      model: request.model,
      prompt: sanitizeTextForAi(request.prompt),
      ...(request.responseMimeType ? { responseMimeType: request.responseMimeType } : {}),
      ...(request.responseSchema ? { responseSchema: request.responseSchema } : {}),
    }),
  });

  if (!response.ok) {
    let detail = '';
    try {
      const body = (await response.json()) as { error?: string };
      if (body?.error) detail = `: ${body.error}`;
    } catch {
      // Ignore unreadable error bodies.
    }
    throw new Error(`AI request failed (${response.status})${detail}`);
  }

  const body = (await response.json()) as { text?: unknown };
  return typeof body.text === 'string' ? body.text : '';
}
