// Cloudflare Worker entry: OAuth 2.1 authorization server + MCP resource server.
//
// The consent screen is a shared access-password gate. The password lives in a
// Worker secret (`wrangler secret put MCP_ACCESS_PASSWORD`) and is never stored
// anywhere else; the Worker compares digests instead of the raw strings.
//
// Headless MCP clients (Antigravity, Claude Code) may alternatively present a
// static `Authorization: Bearer <MCP_AUTH_TOKEN>` token when the `MCP_AUTH_TOKEN`
// Worker secret is configured.
import OAuthProvider, { type OAuthHelpers } from '@cloudflare/workers-oauth-provider';
import { handleMcp } from './mcp.ts';
import { handleConsent } from './consent.ts';
import { handleAiProxy } from './ai.ts';
import { constantTimeMatches, resolveMemberCredential } from './members.ts';
import { PUBLIC_URL } from './config.ts';

export interface Env {
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  FIREBASE_PROJECT_ID: string;
  FIREBASE_DATABASE_ID: string;
  /** Fixed OAuth subject used only by the deprecated shared-password fallback. */
  MCP_MEMBER_ID: string;
  /** Service-account JSON, set with `wrangler secret put`. */
  FIREBASE_SERVICE_ACCOUNT: string;
  /** Optional per-user credentials: JSON array of { token, uid | email, name }. */
  MCP_MEMBER_TOKENS?: string;
  /** Deprecated consent-screen password fallback, set with `wrangler secret put`. */
  MCP_ACCESS_PASSWORD: string;
  /** Optional static Bearer token for headless CLI / IDE MCP clients. */
  MCP_AUTH_TOKEN?: string;
  /** Gemini API key for the /ai/generate proxy, set with `wrangler secret put`. */
  GEMINI_API_KEY?: string;
}

const MCP_RESOURCE = `${PUBLIC_URL}/mcp`;

const defaultHandler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/ai/generate') return handleAiProxy(request, env);
    if (pathname === '/authorize') return handleConsent(request, env, ctx);
    if (pathname === '/healthz') return new Response('ok', { headers: { 'content-type': 'text/plain' } });
    if (pathname === '/') return landing();
    return new Response('Not found', { status: 404 });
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
    return handleMcp(request, env, identity);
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
    if (member) {
      return {
        props: { member: member.member, name: member.name, uid: member.uid, role: member.role },
        audience: MCP_RESOURCE,
      };
    }
    if (!(await constantTimeMatches(token, env.MCP_AUTH_TOKEN))) return null;
    const memberId = env.MCP_MEMBER_ID || 'lit-ledger-team';
    return {
      props: { member: memberId, name: memberId, uid: null, role: 'admin' },
      audience: MCP_RESOURCE,
    };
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
  <p>Connect it from Claude with the URL <code>/mcp</code>. You will be asked for the access
     password, and every stock change is written to the audit log.</p>
</main></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}
