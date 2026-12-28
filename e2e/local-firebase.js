// Points the built site at the local Firebase emulators without changing it:
// the browser sends Firebase's own host names to this proxy (see
// playwright.config.js), and the proxy hands them to the emulators.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const AUTH = 'http://127.0.0.1:9099';
const FIRESTORE = 'http://127.0.0.1:8080';
const OWNER = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };

/** Playwright global setup: starts the proxy and returns its teardown. */
export default function startProxy() {
  const dir = mkdtempSync(join(tmpdir(), 'local-firebase-'));
  const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')];
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
    '-subj', '/CN=local-firebase', '-keyout', key, '-out', cert], { stdio: 'ignore' });

  const server = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const host = req.headers.host.split(':')[0];
    const [port, path] = host.startsWith('firestore.') ? [8080, req.url] : [9099, `/${host}${req.url}`];
    // A fresh connection each time: a write sent on one that just closed would be
    // sent twice.
    const options = { agent: false, host: '127.0.0.1', port, path, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${port}` } };
    const upstream = http.request(options, (answer) => {
      res.writeHead(answer.statusCode, answer.headers);
      res.flushHeaders();
      answer.pipe(res);
    });
    upstream.on('error', () => res.destroy());
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });
  return new Promise((resolve) => {
    server.listen(9443, '127.0.0.1', () => resolve(() => server.closeAllConnections() ?? server.close()));
  });
}

function assertSafeSegment(name, value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9()_-]+$/.test(value)) {
    throw new Error(`Unsafe ${name}: ${value}`);
  }
}

async function call(url, options) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1') {
    throw new Error(`Refusing non-local request: ${url}`);
  }
  const answer = await fetch(parsed, options);
  if (!answer.ok) throw new Error(`${url}: ${answer.status} ${await answer.text()}`);
  return answer.json();
}

const auth = (path, body, headers = { 'Content-Type': 'application/json' }) =>
  call(`${AUTH}/identitytoolkit.googleapis.com/v1/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });

/** Empties the emulators, so a second try starts like the first. */
export async function reset(projectId, database = '(default)') {
  assertSafeSegment('projectId', projectId);
  assertSafeSegment('database', database);
  await call(`${AUTH}/emulator/v1/projects/${projectId}/accounts`, { method: 'DELETE', headers: OWNER });
  await call(`${FIRESTORE}/emulator/v1/projects/${projectId}/databases/${database}/documents`, { method: 'DELETE', headers: OWNER });
}

/** Creates an account in the auth emulator and returns its id. */
export async function createUser(projectId, { email, password, displayName, verified = false }) {
  assertSafeSegment('projectId', projectId);
  const { localId } = await auth('accounts:signUp?key=local', { email, password, displayName });
  if (verified) await auth(`projects/${projectId}/accounts:update`, { localId, emailVerified: true }, OWNER);
  return localId;
}

const value = (v) =>
  typeof v === 'string' ? { stringValue: v }
    : typeof v === 'boolean' ? { booleanValue: v }
      : Number.isInteger(v) ? { integerValue: String(v) }
        : typeof v === 'number' ? { doubleValue: v }
          : v instanceof Date ? { timestampValue: v.toISOString() }
            : Array.isArray(v) ? { arrayValue: { values: v.map(value) } }
              : v === null ? { nullValue: null }
                : { mapValue: { fields: fields(v) } };
const fields = (data) => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, value(v)]));

/** Writes a document past the security rules, to set up a check. */
export const setDoc = (projectId, path, data, database = '(default)') => {
  assertSafeSegment('projectId', projectId);
  assertSafeSegment('database', database);
  return call(`${FIRESTORE}/v1/projects/${projectId}/databases/${database}/documents/${path}`, {
    method: 'PATCH', headers: OWNER, body: JSON.stringify({ fields: fields(data) }),
  });
};

/** Reads a collection past the security rules. */
export const listDocs = (projectId, path, database = '(default)') => {
  assertSafeSegment('projectId', projectId);
  assertSafeSegment('database', database);
  return call(`${FIRESTORE}/v1/projects/${projectId}/databases/${database}/documents/${path}`, { headers: OWNER });
};

/**
 * Opens the page already signed in. Google's own sign-in window cannot run
 * here, so this hands Firebase the session that it would have returned.
 */
export async function signInAs(page, apiKey, { email, password }) {
  const session = await auth('accounts:signInWithPassword?key=local', { email, password, returnSecureToken: true });
  const user = {
    uid: session.localId,
    email,
    emailVerified: true,
    isAnonymous: false,
    providerData: [],
    stsTokenManager: {
      refreshToken: session.refreshToken,
      accessToken: session.idToken,
      expirationTime: Date.now() + 3_000_000,
    },
    createdAt: String(Date.now()),
    lastLoginAt: String(Date.now()),
    apiKey,
    appName: '[DEFAULT]',
  };
  await page.addInitScript(([key, json]) => {
    if (!sessionStorage.getItem('signed-in')) {
      localStorage.setItem(key, json);
      sessionStorage.setItem('signed-in', 'yes');
    }
  }, [`firebase:authUser:${apiKey}:[DEFAULT]`, JSON.stringify(user)]);
}
