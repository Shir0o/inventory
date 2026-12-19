// Firebase ID-token verification for the Worker's AI proxy.
// Verifies RS256 signatures against Google's public securetoken JWK set and
// then checks that the user has an admin/user profile in Firestore.
import { RestStore, type ServiceAccount } from '../src/rest-store.ts';

const JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

type SecureTokenJwk = JsonWebKey & { kid?: string };

let keyCache: { keys: SecureTokenJwk[]; expiresAt: number } | null = null;

export interface FirebaseAuthEnv {
  FIREBASE_SERVICE_ACCOUNT: string;
  FIREBASE_PROJECT_ID: string;
  FIREBASE_DATABASE_ID: string;
}

export interface FirebaseIdentity {
  uid: string;
  email: string | null;
  name: string | null;
  role: string;
}

function decodeBase64Url(segment: string): Uint8Array {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function decodeJson<T>(segment: string): T {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(segment))) as T;
}

async function getKeys(forceRefresh = false): Promise<SecureTokenJwk[]> {
  if (!forceRefresh && keyCache && keyCache.expiresAt > Date.now()) return keyCache.keys;
  const response = await fetch(JWK_URL);
  if (!response.ok) throw new Error(`Could not load Google signing keys (${response.status})`);
  const body = (await response.json()) as { keys?: SecureTokenJwk[] };
  const maxAgeMatch = /max-age=(\d+)/i.exec(response.headers.get('cache-control') ?? '');
  const maxAge = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const keys = Array.isArray(body.keys) ? body.keys : [];
  keyCache = { keys, expiresAt: Date.now() + Math.max(60, maxAge) * 1000 };
  return keys;
}

export async function verifyFirebaseIdToken(
  token: string,
  projectId: string
): Promise<{ uid: string; email: string | null; name: string | null } | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = decodeJson<{ alg?: string; kid?: string }>(parts[0]);
    if (header.alg !== 'RS256' || !header.kid) return null;
    const payload = decodeJson<Record<string, unknown>>(parts[1]);
    const now = Math.floor(Date.now() / 1000);
    const sub = typeof payload.sub === 'string' ? payload.sub : '';
    if (!sub) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
    if (typeof payload.iat !== 'number' || payload.iat > now + 60) return null;
    if (payload.aud !== projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;

    let key = (await getKeys()).find((candidate) => candidate.kid === header.kid);
    if (!key) key = (await getKeys(true)).find((candidate) => candidate.kid === header.kid);
    if (!key) return null;

    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      key,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, decodeBase64Url(parts[2]), signed);
    if (!valid) return null;

    return {
      uid: sub,
      email: typeof payload.email === 'string' ? payload.email : null,
      name: typeof payload.name === 'string' ? payload.name : null,
    };
  } catch {
    return null;
  }
}

export async function authorizeFirebaseRequest(
  request: Request,
  env: FirebaseAuthEnv
): Promise<FirebaseIdentity | null> {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '');
  if (!match) return null;
  let serviceAccount: ServiceAccount;
  try {
    serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT) as ServiceAccount;
  } catch {
    return null;
  }
  const projectId = env.FIREBASE_PROJECT_ID || serviceAccount.project_id;
  const verified = await verifyFirebaseIdToken(match[1], projectId);
  if (!verified) return null;

  const store = new RestStore({
    projectId,
    databaseId: env.FIREBASE_DATABASE_ID,
    serviceAccount: { ...serviceAccount, project_id: serviceAccount.project_id || projectId },
  });
  const profile = await store.getDoc(`users/${verified.uid}`);
  const role = profile?.data?.role;
  if (role !== 'admin' && role !== 'user') return null;
  const email =
    typeof profile?.data?.email === 'string' ? profile.data.email : verified.email;
  if (role === 'user') {
    if (!email) return null;
    const authorized = await store.getDoc(`authorized_emails/${email.toLowerCase()}`);
    if (!authorized) return null;
  }
  return {
    uid: verified.uid,
    email,
    name:
      (typeof profile?.data?.displayName === 'string' && profile.data.displayName) ||
      verified.name ||
      'MCP member',
    role,
  };
}
