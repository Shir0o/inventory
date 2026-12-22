const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

export function redactEmails(value: string): string {
  return value.replace(EMAIL_PATTERN, '[redacted-email]');
}

export function redactEmailsDeep(value: unknown): unknown {
  if (typeof value === 'string') return redactEmails(value);
  if (Array.isArray(value)) return value.map(redactEmailsDeep);
  if (value && typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return value;
    const redacted: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
      redacted[key] = redactEmailsDeep(nested);
    }
    return redacted;
  }
  return value;
}

const STRUCTURED_PII_FIELD =
  /("(?:email|useremail|displayname|username|phone|phonenumber|address|contact|notes?|recipient)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi;

export function sanitizePromptForAi(prompt: string): string {
  return redactEmails(prompt).replace(STRUCTURED_PII_FIELD, '$1"[redacted]"');
}
