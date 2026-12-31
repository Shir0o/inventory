import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { encodeFirestorePath } from '../src/ids.ts';
import { MemoryBackend } from '../src/memory.ts';
import { RestStore } from '../src/rest-store.ts';
import { createMcpServer, type McpAuditIdentity } from '../src/tools.ts';
import { renderConsentPage } from '../worker/consent-page.ts';
import { resolveMemberCredential } from '../worker/members.ts';

async function connect(backend: MemoryBackend, identity?: McpAuditIdentity): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await createMcpServer(backend, identity).connect(serverTransport);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientTransport);
  return client;
}

type CallResult = { content: { type: string; text: string }[]; isError?: boolean };

async function call(client: Client, name: string, args: Record<string, unknown>): Promise<CallResult> {
  return (await client.callTool({ name, arguments: args })) as CallResult;
}

test('document id schemas reject path traversal attempts', async () => {
  const backend = new MemoryBackend();
  const client = await connect(backend);

  for (const itemId of ['../settings/system', 'inventory/abc', 'abc?x=1', 'abc#frag', '..']) {
    const res = await call(client, 'get_item', { itemId });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /Invalid Firestore document id/);
  }
  for (const eventId of ['../inventory/abc', 'a/b', '..']) {
    const res = await call(client, 'get_event', { eventId });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /Invalid Firestore document id/);
  }
});

test('RestStore validates and encodes every path segment before requesting', async () => {
  const store = new RestStore({
    projectId: 'test-project',
    databaseId: '(default)',
    serviceAccount: {
      project_id: 'test-project',
      client_email: 'test@example.invalid',
      private_key: 'not-a-real-key',
    },
  });

  for (const path of ['../settings/system', 'inventory/..', 'inventory/a?b', 'inventory/a#b', 'inventory/a//b']) {
    await assert.rejects(() => store.getDoc(path), /Invalid Firestore path segment/);
  }
  await assert.rejects(
    () => store.listCollection('events/../materials'),
    /Invalid Firestore path segment/
  );
  assert.equal(
    encodeFirestorePath('authorized_emails/Jane.Doe@example.com'),
    'authorized_emails/Jane.Doe%40example.com'
  );
});

test('a read-only user token cannot list audit logs', async () => {
  const backend = new MemoryBackend();
  const client = await connect(backend, { userId: 'u-reader', userName: 'Reader', role: 'user' });

  const denied = await call(client, 'list_audit_logs', {});
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /read-only/);

  const legacyClient = await connect(backend);
  const legacyDenied = await call(legacyClient, 'list_audit_logs', {});
  assert.equal(legacyDenied.isError, true);
  assert.match(legacyDenied.content[0].text, /read-only/);

  const adminClient = await connect(backend, { userId: 'u-admin', userName: 'Admin', role: 'admin' });
  const allowed = await call(adminClient, 'list_audit_logs', {});
  assert.equal(allowed.isError, undefined, allowed.content[0].text);
});

test('audit log metadata has emails redacted recursively before it is stored', async () => {
  const backend = new MemoryBackend();
  const itemId = await backend.addDoc('inventory', {
    sku: 'B-EN-001',
    title: 'Holy Bible',
    category: 'Bibles',
    stockLevel: 10,
  });
  const client = await connect(backend, { role: 'admin' });

  const result = await call(client, 'update_item', {
    itemId,
    newTitle: 'Holy Bible (jane@example.com)',
    reason: 'Contact bob@example.com',
  });
  assert.equal(result.isError, undefined, result.content[0].text);

  const logs = await backend.listCollection('audit_logs');
  assert.equal(logs.length, 1);
  const metadata = JSON.stringify(logs[0].data.metadata);
  assert.equal(metadata.includes('jane@example.com'), false);
  assert.equal(metadata.includes('bob@example.com'), false);
  assert.match(metadata, /\[redacted-email\]/);
});

test('privacy policy says MCP writes are audited and discloses the local Firestore cache', async () => {
  const html = await readFile(new URL('../../public/privacy.html', import.meta.url), 'utf8');
  assert.equal(html.includes('reads or changes'), false);
  assert.match(html, /Read-only requests are not logged/);
  assert.match(html, /IndexedDB/);
  assert.match(html, /sign(ing)? out/i);
});

test('privacy policy distinguishes hosted per-member MCP attribution from self-hosted shared identity', async () => {
  const html = await readFile(new URL('../../public/privacy.html', import.meta.url), 'utf8');
  assert.match(html, /Hosted MCP connector access/i);
  assert.match(html, /per-member access token/i);
  assert.match(html, /self-hosted/i);
  assert.match(html, /MCP_AUTH_TOKEN/);
  assert.match(html, /stdio/);
  assert.match(html, /shared admin identity/i);
  assert.match(html, /"Lit-Ledger MCP"/);
  assert.match(html, /no per-member user ID/i);
});

test('privacy policy identifies the operator and discloses private admin settings and local storage', async () => {
  const html = await readFile(new URL('../../public/privacy.html', import.meta.url), 'utf8');
  assert.match(html, /Tony Wang/);
  assert.match(html, /yilongwang05@gmail\.com/);
  assert.match(html, /authorized agent/i);
  assert.match(html, /limit the use/i);
  assert.match(html, /taxId/);
  assert.match(html, /address/);
  assert.match(html, /people/);
  assert.match(html, /admin-only/i);
  assert.match(html, /localStorage/);
  assert.match(html, /lit_ledger_privacy_consent_v1/);
  assert.equal(html.includes('shared password'), false);
});

test('privacy policy documents stock notification deduplication and retention', async () => {
  const html = await readFile(new URL('../../public/privacy.html', import.meta.url), 'utf8');
  assert.match(html, /notifications/i);
  assert.match(html, /deduplicat/i);
  assert.match(html, /30[- ]day/i);
});

test('worker rejects deprecated shared MCP password and static bearer credentials', async () => {
  const env = {
    FIREBASE_SERVICE_ACCOUNT: '',
    FIREBASE_PROJECT_ID: 'test-project',
    FIREBASE_DATABASE_ID: '(default)',
    MCP_ACCESS_PASSWORD: 'legacy-shared-password',
    MCP_AUTH_TOKEN: 'legacy-static-token',
    MCP_MEMBER_ID: 'lit-ledger-team',
  };
  assert.equal(await resolveMemberCredential(env as never, 'legacy-shared-password'), null);
  assert.equal(await resolveMemberCredential(env as never, 'legacy-static-token'), null);

  const membersSource = await readFile(new URL('../worker/members.ts', import.meta.url), 'utf8');
  const indexSource = await readFile(new URL('../worker/index.ts', import.meta.url), 'utf8');
  assert.equal(membersSource.includes('MCP_ACCESS_PASSWORD'), false);
  assert.equal(indexSource.includes('MCP_ACCESS_PASSWORD'), false);
  assert.equal(indexSource.includes('MCP_AUTH_TOKEN'), false);
});

test('consent screen links to the privacy policy near the token input', () => {
  const html = renderConsentPage('client.example', 'handle-123', null);
  assert.match(html, /Privacy Policy/);
  assert.match(html, /href="https:\/\/inventory-d0r\.pages\.dev\/privacy\.html"/);
});
