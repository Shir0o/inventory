import { authorizeFirebaseRequest, type FirebaseAuthEnv } from './firebase-auth.ts';
import { sanitizePromptForAi } from '../src/audit.ts';

const ALLOWED_MODELS = new Set(['gemini-3-flash-preview', 'gemini-3.1-pro-preview']);
const MAX_PROMPT_CHARS = 120_000;
const DEFAULT_ALLOWED_ORIGINS = [
  'https://inventory-website-ca94e.web.app',
  'https://inventory-website-ca94e.firebaseapp.com',
];

export interface AiProxyEnv extends FirebaseAuthEnv {
  GEMINI_API_KEY?: string;
  APP_ORIGINS?: string;
}

function allowedOrigins(env: AiProxyEnv): Set<string> {
  const configured = (env.APP_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter((origin) => /^https?:\/\//i.test(origin));
  return new Set(configured.length > 0 ? configured : DEFAULT_ALLOWED_ORIGINS);
}

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    ...(origin ? { 'access-control-allow-origin': origin } : {}),
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-allow-methods': 'POST, OPTIONS',
    vary: 'Origin',
  };
}

function json(
  payload: unknown,
  status: number,
  cors: Record<string, string>
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...cors },
  });
}

/**
 * Authenticated Gemini proxy. The browser sends a Firebase ID token and its
 * sanitized prompt; the Gemini key never leaves the Worker.
 */
export async function handleAiProxy(request: Request, env: AiProxyEnv): Promise<Response> {
  const requestOrigin = request.headers.get('origin')?.replace(/\/$/, '') ?? null;
  let allowedOrigin: string | null = null;
  if (requestOrigin) {
    if (!allowedOrigins(env).has(requestOrigin)) {
      return new Response(JSON.stringify({ error: 'Origin not allowed' }), {
        status: 403,
        headers: { 'content-type': 'application/json', vary: 'Origin' },
      });
    }
    allowedOrigin = requestOrigin;
  }
  const cors = corsHeaders(allowedOrigin);
  const respond = (payload: unknown, status = 200) => json(payload, status, cors);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors });
  }
  if (request.method !== 'POST') {
    return respond({ error: 'Method not allowed' }, 405);
  }
  const identity = await authorizeFirebaseRequest(request, env);
  if (!identity) return respond({ error: 'Unauthorized' }, 401);
  if (!env.GEMINI_API_KEY) return respond({ error: 'AI proxy is not configured' }, 503);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return respond({ error: 'Invalid JSON body' }, 400);
  }

  const prompt = typeof body.prompt === 'string' ? body.prompt : '';
  if (!prompt.trim() || prompt.length > MAX_PROMPT_CHARS) {
    return respond({ error: 'Invalid prompt' }, 400);
  }
  const model = typeof body.model === 'string' && body.model ? body.model : 'gemini-3-flash-preview';
  if (!ALLOWED_MODELS.has(model)) return respond({ error: 'Unsupported model' }, 400);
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
        contents: [{ role: 'user', parts: [{ text: sanitizePromptForAi(prompt) }] }],
        ...(Object.keys(generationConfig).length ? { generationConfig } : {}),
      }),
    }
  );

  if (!geminiResponse.ok) {
    return respond({ error: `Gemini request failed (${geminiResponse.status})` }, 502);
  }
  const data = (await geminiResponse.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = (data.candidates?.[0]?.content?.parts ?? [])
    .map((part) => part.text ?? '')
    .join('');
  return respond({ text });
}
