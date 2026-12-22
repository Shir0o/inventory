// Consent screen = per-member access-token gate.
//
// GET  /authorize renders the form bound to this browser by the provider's
//      consent handle (cookie + one-time handle, no CSRF token of our own).
// POST /authorize verifies the member token, checks the member's Firestore
//      role, then issues the authorization code for that member's identity.
import type { AuthRequest, ConsentTransaction } from '@cloudflare/workers-oauth-provider';
import type { Env } from './index.ts';
import { renderConsentPage } from './consent-page.ts';
import { resolveMemberCredential } from './members.ts';

export async function handleConsent(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
  const helpers = env.OAUTH_PROVIDER;

  if (request.method === 'GET') {
    const authRequest = await helpers.parseAuthRequest(request);
    const consent = await helpers.beginConsent(authRequest);
    return form(authRequest, consent, null);
  }
  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, POST' } });
  }

  const body = await request.formData();
  const credential = String(body.get('credential') ?? body.get('password') ?? '');
  const handle = String(body.get('handle') ?? '');
  const authRequest = await helpers.parseAuthRequest(request);
  const member = await resolveMemberCredential(env, credential);

  if (!member) {
    // Consume nothing: the old handle stays bound to this browser, but we mint a
    // fresh one so a stolen page cannot be replayed.
    const consent = await helpers.beginConsent(authRequest);
    return form(authRequest, consent, 'That access token was not accepted.', 401);
  }

  const approved = await helpers.approveConsent(request, handle, { scope: authRequest.scope });
  const { redirectTo } = await helpers.completeAuthorization({
    request: approved.request,
    userId: member.member,
    metadata: { source: member.source },
    scope: approved.request.scope,
    props: { member: member.member, name: member.name, uid: member.uid, role: member.role },
  });

  const headers = new Headers(approved.headers);
  headers.set('location', redirectTo);
  return new Response(null, { status: 302, headers });
}

function form(authRequest: AuthRequest, consent: ConsentTransaction, error: string | null, status = 200): Response {
  const client = hostnameOf(authRequest.redirectUri);
  const headers = new Headers(consent.headers);
  headers.set('content-type', 'text/html; charset=utf-8');
  return new Response(renderConsentPage(client, consent.handle, error), { status, headers });
}

function hostnameOf(uri: string): string {
  try {
    return new URL(uri).hostname;
  } catch {
    return 'the requesting app';
  }
}
