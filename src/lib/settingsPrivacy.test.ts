import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { hasPrivateSystemSettings, settingsForUser, splitSettings } from './settingsPrivacy';

const people = [
  { id: 'p1', name: 'Workspace Admin', email: 'admin@example.com', role: 'Admin' as const },
];

test('splitSettings moves people and org tax metadata out of member-readable settings/system', () => {
  const legacy = {
    hallName: 'Hall',
    reorder: { Bible: 20 },
    pack: { Bible: 10 },
    supplyUsage: { bathrooms: 2 },
    people,
    taxId: 'TX-123',
    address: '1 Main St',
  };

  const { system, private: privateSettings } = splitSettings(legacy);

  assert.deepEqual(system, {
    hallName: 'Hall',
    reorder: { Bible: 20 },
    pack: { Bible: 10 },
    supplyUsage: { bathrooms: 2 },
  });
  assert.deepEqual(privateSettings, {
    people,
    taxId: 'TX-123',
    address: '1 Main St',
  });
});

test('settingsForUser only merges private settings for admins', () => {
  const system = { hallName: 'Hall' };
  const privateSettings = { people, taxId: 'TX-123', address: '1 Main St' };

  assert.deepEqual(settingsForUser(system, privateSettings, true), {
    hallName: 'Hall',
    people,
    taxId: 'TX-123',
    address: '1 Main St',
  });

  const memberSettings = settingsForUser(system, privateSettings, false);
  assert.deepEqual(memberSettings, { hallName: 'Hall' });
  assert.equal('people' in memberSettings, false);
  assert.equal('taxId' in memberSettings, false);
  assert.equal('address' in memberSettings, false);
});

test('settingsForUser strips legacy private fields from system settings for members', () => {
  const legacy = { hallName: 'Hall', people, taxId: 'TX-123', address: '1 Main St' };
  assert.deepEqual(settingsForUser(legacy, {}, false), { hallName: 'Hall' });
});

test('admin private values win over legacy system values', () => {
  const merged = settingsForUser(
    { hallName: 'Hall', people: [{ id: 'legacy' }] },
    { people: [{ id: 'current' }] },
    true
  );
  assert.deepEqual(merged.people, [{ id: 'current' }]);
});

test('hasPrivateSystemSettings detects legacy sensitive fields', () => {
  assert.equal(hasPrivateSystemSettings({ hallName: 'Hall' }), false);
  assert.equal(hasPrivateSystemSettings({ hallName: 'Hall', people: [] }), true);
  assert.equal(hasPrivateSystemSettings({ taxId: 'TX-123' }), true);
  assert.equal(hasPrivateSystemSettings({ address: '1 Main St' }), true);
});

test('firestore rules keep sensitive settings in the admin-only private document', async () => {
  const rules = await readFile(new URL('../../firestore.rules', import.meta.url), 'utf8');
  const validator = (name: string) => {
    const start = rules.indexOf(`function ${name}(data)`);
    const end = rules.indexOf('\n    }', start);
    assert.notEqual(start, -1, `${name} missing from firestore.rules`);
    return rules.slice(start, end);
  };

  const systemValidator = validator('isValidSystemSettings');
  for (const field of ['people', 'taxId', 'address']) {
    assert.equal(systemValidator.includes(`'${field}'`), false, `${field} must not be allowed in settings/system`);
  }
  assert.match(systemValidator, /'supplyUsage'/);

  const privateValidator = validator('isValidPrivateSettings');
  for (const field of ['people', 'taxId', 'address']) {
    assert.match(privateValidator, new RegExp(`'${field}'`));
  }

  assert.match(
    rules,
    /match \/settings\/system \{\s*allow read: if isAdmin\(\) \|\| \(isMember\(\) && \(resource == null \|\| !hasSensitiveSystemSettingsFields\(resource\.data\)\)\);/
  );
  assert.match(
    rules,
    /match \/settings\/private \{\s*allow read: if isAdmin\(\);\s*allow create, update: if isAdmin\(\) && isValidPrivateSettings\(incoming\(\)\);/
  );
});
