// Cloudflare Worker entry: OAuth 2.1 authorization server + MCP resource server.
//
// The consent screen asks for a member's personal access token from the
// `MCP_MEMBER_TOKENS` Worker secret. Only per-member credentials are accepted;
// deprecated shared-password and static-token fallbacks have been retired.
import OAuthProvider, { OAuthError, type OAuthHelpers } from '@cloudflare/workers-oauth-provider';
import { handleMcp } from './mcp.ts';
import { handleConsent } from './consent.ts';
import { handleAiProxy } from './ai.ts';
import { resolveMemberAccess, resolveMemberCredential } from './members.ts';
import { PUBLIC_URL } from './config.ts';

export interface Env {
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  FIREBASE_PROJECT_ID: string;
  FIREBASE_DATABASE_ID: string;
  /** Service-account JSON, set with `wrangler secret put`. */
  FIREBASE_SERVICE_ACCOUNT: string;
  /** Per-user credentials: JSON array of { token, uid | email, name }. */
  MCP_MEMBER_TOKENS?: string;
  /** Gemini API key for the /ai/generate proxy, set with `wrangler secret put`. */
  GEMINI_API_KEY?: string;
}

const MCP_RESOURCE = `${PUBLIC_URL}/mcp`;

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'cache-control': 'no-store',
};

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(name, value);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

const defaultHandler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/ai/generate') return withSecurityHeaders(await handleAiProxy(request, env));
    if (pathname === '/authorize') return withSecurityHeaders(await handleConsent(request, env, ctx));
    if (pathname === '/healthz') {
      return withSecurityHeaders(new Response('ok', { headers: { 'content-type': 'text/plain' } }));
    }
    if (pathname === '/') return withSecurityHeaders(landing());
    return withSecurityHeaders(new Response('Not found', { status: 404 }));
  },
};

const apiHandler = {
  async fetch(
    request: Request,
    env: Env,
    _ctx: ExecutionContext,
    props?: unknown
  ): Promise<Response> {
    const identity = props as
      | { member?: string; name?: string; uid?: string | null; role?: string }
      | undefined;
    return withSecurityHeaders(await handleMcp(request, env, identity));
  },
};

export default new OAuthProvider<Env>({
  apiRoute: '/mcp',
  apiHandler,
  defaultHandler,
  authorizeEndpoint: '/authorize',
  tokenEndpoint: '/token',
  clientRegistrationEndpoint: '/register',
  resourceMetadata: { resource: MCP_RESOURCE, resource_name: 'Lit-Ledger inventory' },
  scopesSupported: ['inventory'],
  accessTokenTTL: 60 * 60,
  refreshTokenTTL: 30 * 24 * 60 * 60,
  // Registered clients can be revoked by deleting their KV entry; the default
  // TTL also stops abandoned registrations accumulating forever.
  clientRegistrationTTL: 90 * 24 * 60 * 60,
  resolveExternalToken: async ({ token, env }) => {
    const member = await resolveMemberCredential(env, token);
    if (!member) return null;
    return {
      props: { member: member.member, name: member.name, uid: member.uid, role: member.role },
      audience: MCP_RESOURCE,
    };
  },
  tokenExchangeCallback: async ({ grantType, props, env }) => {
    if (grantType !== 'refresh_token') return;
    const identity = props as
      | { member?: string; name?: string; uid?: string | null; email?: string | null; role?: string }
      | undefined;
    const member = identity?.member;
    const memberIsEmail = typeof member === 'string' && member.includes('@');
    const fresh = await resolveMemberAccess(env, {
      uid: typeof identity?.uid === 'string' ? identity.uid : typeof member === 'string' && !memberIsEmail ? member : null,
      email: typeof identity?.email === 'string' ? identity.email : memberIsEmail ? member : null,
      name: typeof identity?.name === 'string' ? identity.name : undefined,
    });
    if (!fresh) {
      throw new OAuthError('invalid_grant', { description: 'Member access has been revoked' });
    }
    return { newProps: { ...props, role: fresh.role, name: fresh.name } };
  },
});

function landing(): Response {
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lit-Ledger inventory · MCP</title>
<style>
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:#0f1115; color:#e8eaf0;
         font:15px/1.6 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width:34rem; padding:2.5rem; }
  h1 { font-size:1.35rem; letter-spacing:-0.01em; margin:0 0 .75rem; }
  p { color:#9aa2b1; margin:0 0 .75rem; }
  code { background:#1a1d24; padding:.1rem .35rem; border-radius:4px; font-size:.85em; }
</style>
</head>
<body><main>
  <h1>Lit-Ledger inventory · MCP server</h1>
  <p>This endpoint exposes the Lit-Ledger inventory to Claude over the Model Context Protocol.</p>
  <p>Connect it from Claude with the URL <code>/mcp</code>. You will be asked for your personal access
     token, and every stock change is written to the audit log.</p>
</main></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}
