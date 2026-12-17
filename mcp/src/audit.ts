const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

export function redactEmails(value: string): string {
  return value.replace(EMAIL_PATTERN, '[redacted-email]');
}

const STRUCTURED_PII_FIELD =
  /("(?:email|useremail|displayname|username|phone|phonenumber|address|contact|notes?|recipient)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi;

export function sanitizePromptForAi(prompt: string): string {
  return redactEmails(prompt).replace(STRUCTURED_PII_FIELD, '$1"[redacted]"');
}
