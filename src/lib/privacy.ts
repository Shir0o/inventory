// Privacy consent choice for optional telemetry (Sentry) and AI features.
// Stored in localStorage so the choice survives reloads; no choice means off.
export type PrivacyConsent = 'granted' | 'denied';

export const PRIVACY_CONSENT_KEY = 'lit_ledger_privacy_consent_v1';
export const PRIVACY_POLICY_URL = '/privacy.html';

type ConsentStorage = Pick<Storage, 'getItem' | 'setItem'>;

function consentStorage(): ConsentStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function getPrivacyConsent(): PrivacyConsent | null {
  try {
    const value = consentStorage()?.getItem(PRIVACY_CONSENT_KEY);
    return value === 'granted' || value === 'denied' ? value : null;
  } catch {
    return null;
  }
}

export function setPrivacyConsent(consent: PrivacyConsent): void {
  try {
    consentStorage()?.setItem(PRIVACY_CONSENT_KEY, consent);
  } catch {
    // Storage can be unavailable (private mode); treat as denied for this load.
  }
}

export function hasPrivacyConsent(): boolean {
  return getPrivacyConsent() === 'granted';
}

export function hasTelemetryConsent(): boolean {
  return hasPrivacyConsent();
}

export function hasAiConsent(): boolean {
  return hasPrivacyConsent();
}
