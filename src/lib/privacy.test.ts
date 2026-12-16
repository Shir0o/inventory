import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRIVACY_CONSENT_KEY, getPrivacyConsent, hasAiConsent, hasTelemetryConsent, setPrivacyConsent } from './privacy';

function withStorage(initial: Record<string, string>, run: () => void) {
  const entries = new Map(Object.entries(initial));
  const storage = {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    },
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  try {
    run();
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}

test('absent consent disables telemetry and AI', () => {
  withStorage({}, () => {
    assert.equal(getPrivacyConsent(), null);
    assert.equal(hasTelemetryConsent(), false);
    assert.equal(hasAiConsent(), false);
  });
});

test('granted and denied choices persist under the versioned key', () => {
  withStorage({}, () => {
    setPrivacyConsent('granted');
    assert.equal(getPrivacyConsent(), 'granted');
    assert.equal(hasTelemetryConsent(), true);
    assert.equal(hasAiConsent(), true);

    setPrivacyConsent('denied');
    assert.equal(getPrivacyConsent(), 'denied');
    assert.equal(hasTelemetryConsent(), false);
    assert.equal(hasAiConsent(), false);
  });
});

test('an unrecognized stored value is treated as no choice', () => {
  withStorage({ [PRIVACY_CONSENT_KEY]: 'maybe' }, () => {
    assert.equal(getPrivacyConsent(), null);
    assert.equal(hasTelemetryConsent(), false);
  });
});
