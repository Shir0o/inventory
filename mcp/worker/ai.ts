import { authorizeFirebaseRequest, type FirebaseAuthEnv } from './firebase-auth.ts';
import { redactEmails } from '../src/audit.ts';

const ALLOWED_MODELS = new Set(['gemini-3-flash-preview', 'gemini-3.1-pro-preview']);
const MAX_PROMPT_CHARS = 120_000;

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

export interface AiProxyEnv extends FirebaseAuthEnv {
  GEMINI_API_KEY?: string;
}

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS },
  });
}

/**
 * Authenticated Gemini proxy. The browser sends a Firebase ID token and its
 * sanitized prompt; the Gemini key never leaves the Worker.
 */
export async function handleAiProxy(request: Request, env: AiProxyEnv): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }
  const identity = await authorizeFirebaseRequest(request, env);
  if (!identity) return json({ error: 'Unauthorized' }, 401);
  if (!env.GEMINI_API_KEY) return json({ error: 'AI proxy is not configured' }, 503);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  const prompt = typeof body.prompt === 'string' ? body.prompt : '';
  if (!prompt.trim() || prompt.length > MAX_PROMPT_CHARS) {
    return json({ error: 'Invalid prompt' }, 400);
  }
  const model = typeof body.model === 'string' && body.model ? body.model : 'gemini-3-flash-preview';
  if (!ALLOWED_MODELS.has(model)) return json({ error: 'Unsupported model' }, 400);
  const responseMimeType =
    body.responseMimeType === 'application/json' || body.responseMimeType === 'text/plain'
      ? body.responseMimeType
      : undefined;
  const responseSchema =
    body.responseSchema && typeof body.responseSchema === 'object' && !Array.isArray(body.responseSchema)
      ? (body.responseSchema as Record<string, unknown>)
      : undefined;

  const generationConfig: Record<string, unknown> = {};
  if (responseMimeType) generationConfig.responseMimeType = responseMimeType;
  if (responseSchema) generationConfig.responseSchema = responseSchema;

  const geminiResponse = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': env.GEMINI_API_KEY,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: redactEmails(prompt) }] }],
        ...(Object.keys(generationConfig).length ? { generationConfig } : {}),
      }),
    }
  );

  if (!geminiResponse.ok) {
    return json({ error: `Gemini request failed (${geminiResponse.status})` }, 502);
  }
  const data = (await geminiResponse.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = (data.candidates?.[0]?.content?.parts ?? [])
    .map((part) => part.text ?? '')
    .join('');
  return json({ text });
}
