import React, { useState } from 'react';
import { initSentry, closeSentry } from '../lib/sentry';
import { PRIVACY_POLICY_URL, getPrivacyConsent, setPrivacyConsent } from '../lib/privacy';

/**
 * First-run notice at collection. Optional telemetry (Sentry) and AI features
 * stay off until the user makes an explicit choice.
 */
export const PrivacyConsentBanner: React.FC = () => {
  const [choice, setChoice] = useState(getPrivacyConsent());

  if (choice !== null) return null;

  const decide = (consent: 'granted' | 'denied') => {
    setPrivacyConsent(consent);
    setChoice(consent);
    if (consent === 'granted') initSentry();
    else void closeSentry();
  };

  return (
    <div
      role="region"
      aria-live="polite"
      aria-label="Privacy and optional features consent"
      className="flex-none border-t border-[#dcdee3] bg-[#f6f7f9] px-4 py-3 sm:px-6 lg:px-8"
    >
      <div className="mx-auto flex max-w-6xl flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <p className="text-[12.5px] sm:text-[13px] leading-relaxed text-[#191c20]">
          Optional error diagnostics (Sentry) and AI features are off until you choose. See our{' '}
          <a
            href={PRIVACY_POLICY_URL}
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-[#1f5f8b] underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1f5f8b]"
          >
            Privacy Policy &amp; Notice at Collection
          </a>
          . Declining does not affect the core inventory ledger.
        </p>
        <div className="flex flex-wrap items-center gap-2 sm:flex-none sm:justify-end">
          <button
            type="button"
            onClick={() => decide('denied')}
            className="min-h-[44px] sm:min-h-[38px] px-3.5 py-2 rounded-md border border-[#c9cbd2] bg-white text-[12.5px] font-semibold text-[#44474e] hover:bg-[#eef0f3] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1f5f8b]"
          >
            Decline optional features
          </button>
          <button
            type="button"
            onClick={() => decide('granted')}
            className="min-h-[44px] sm:min-h-[38px] px-3.5 py-2 rounded-md bg-[#1f5f8b] text-[12.5px] font-semibold text-white hover:bg-[#17496c] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1f5f8b]"
          >
            Accept optional features
          </button>
        </div>
      </div>
    </div>
  );
};
