// Per-user MCP credentials. `MCP_MEMBER_TOKENS` is a JSON secret mapping each
// member's personal token to a Firebase uid or email; the Worker checks the
// token in constant time and verifies the user's Firestore role before issuing
// an OAuth authorization or accepting an external bearer token.
import { RestStore, type ServiceAccount } from '../src/rest-store.ts';

export interface MemberEnv {
  FIREBASE_SERVICE_ACCOUNT: string;
  FIREBASE_PROJECT_ID: string;
  FIREBASE_DATABASE_ID: string;
  MCP_MEMBER_ID?: string;
  MCP_MEMBER_TOKENS?: string;
  MCP_ACCESS_PASSWORD?: string;
}

export interface McpMember {
  member: string;
  name: string;
  uid: string | null;
  email: string | null;
  role: string;
  source: string;
}

interface MemberTokenEntry {
  token: string;
  uid?: string;
  email?: string;
  name?: string;
}

export async function constantTimeMatches(provided: string, expected: string | undefined): Promise<boolean> {
  if (!expected || !provided) return false;
  const encoder = new TextEncoder();
  const [left, right] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  const a = new Uint8Array(left);
  const b = new Uint8Array(right);
  let diff = 0;
  for (let index = 0; index < a.length; index++) diff |= a[index] ^ b[index];
  return diff === 0;
}

function parseMemberTokens(raw: string | undefined): MemberTokenEntry[] {
  if (!raw?.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    const candidates: Array<Record<string, unknown>> = Array.isArray(parsed)
      ? (parsed as Array<Record<string, unknown>>)
      : parsed && typeof parsed === 'object'
        ? Object.entries(parsed as Record<string, unknown>).map(([token, value]) =>
            typeof value === 'string'
              ? { token, email: value }
              : { token, ...(value && typeof value === 'object' ? (value as Record<string, unknown>) : {}) }
          )
        : [];
    return candidates
      .filter((entry) => typeof entry.token === 'string' && entry.token.length > 0)
      .map((entry) => ({
        token: String(entry.token),
        uid: typeof entry.uid === 'string' ? entry.uid : undefined,
        email: typeof entry.email === 'string' ? entry.email : undefined,
        name: typeof entry.name === 'string' ? entry.name : undefined,
      }));
  } catch {
    return [];
  }
}

async function findMemberProfile(
  env: MemberEnv,
  entry: MemberTokenEntry
): Promise<{ uid: string; email: string | null; name: string | null; role: unknown } | null> {
  let serviceAccount: ServiceAccount;
  try {
    serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT) as ServiceAccount;
  } catch {
    return null;
  }
  const projectId = env.FIREBASE_PROJECT_ID || serviceAccount.project_id;
  const store = new RestStore({
    projectId,
    databaseId: env.FIREBASE_DATABASE_ID,
    serviceAccount: { ...serviceAccount, project_id: serviceAccount.project_id || projectId },
  });

  let doc = entry.uid ? await store.getDoc(`users/${entry.uid}`) : null;
  if (!doc && entry.email) {
    const users = await store.listCollection('users');
    const wanted = entry.email.toLowerCase();
    doc = users.find((candidate) => String(candidate.data.email ?? '').toLowerCase() === wanted) ?? null;
  }
  if (!doc) return null;
  const email = typeof doc.data.email === 'string' ? doc.data.email : entry.email ?? null;
  const role = doc.data.role;
  if (role === 'user') {
    if (!email) return null;
    const authorized = await store.getDoc(`authorized_emails/${email.toLowerCase()}`);
    if (!authorized) return null;
  }
  return {
    uid: doc.id,
    email,
    name:
      (typeof doc.data.displayName === 'string' && doc.data.displayName) ||
      entry.name ||
      null,
    role,
  };
}

export async function resolveMemberCredential(
  env: MemberEnv,
  credential: string
): Promise<McpMember | null> {
  for (const entry of parseMemberTokens(env.MCP_MEMBER_TOKENS)) {
    if (!(await constantTimeMatches(credential, entry.token))) continue;
    const profile = await findMemberProfile(env, entry);
    if (!profile) return null;
    if (profile.role !== 'admin' && profile.role !== 'user') return null;
    return {
      member: profile.uid,
      name: profile.name || entry.name || 'MCP member',
      uid: profile.uid,
      email: profile.email,
      role: String(profile.role),
      source: 'member-token',
    };
  }

  // Deprecated fallback for deployments that have not provisioned member tokens yet.
  if (env.MCP_ACCESS_PASSWORD && (await constantTimeMatches(credential, env.MCP_ACCESS_PASSWORD))) {
    const id = env.MCP_MEMBER_ID || 'lit-ledger-team';
    return { member: id, name: id, uid: null, email: null, role: 'admin', source: 'access-password' };
  }
  return null;
}
