const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

export function redactEmails(value: string): string {
  return value.replace(EMAIL_PATTERN, '[redacted-email]');
}
