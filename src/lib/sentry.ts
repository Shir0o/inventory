// Sentry error and performance monitoring, kept inside Sentry's free plan.
// - Runs only in production builds with VITE_SENTRY_DSN set, so local dev
//   never uses quota or raises alerts.
// - No session replay (AGENTS.md §6, CIPA); emails and IPs are stripped.
import * as Sentry from '@sentry/react';
import { hasTelemetryConsent } from './privacy';

// Background Google traffic (auth, Firestore long-poll) makes slow, noisy
// spans that tell us nothing about the app.
const NOISY_HOSTS = /(^|\.)google\.com$|(^|\.)googleapis\.com$/;

export function isNoisyRequest(url: string): boolean {
  try {
    return NOISY_HOSTS.test(new URL(url, 'http://localhost').hostname);
  } catch {
    return false;
  }
}

export const MAX_EVENTS_PER_SESSION = 20;

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const USER_PATH_PATTERN = /\busers\/[^/\s?#"'`<>()\[\]{},;:]+/g;
const SENSITIVE_HEADERS = new Set([
  'cookie',
  'authorization',
  'x-api-key',
  'x-forwarded-for',
  'forwarded',
  'cf-connecting-ip',
  'true-client-ip',
  'x-real-ip',
]);
const URL_KEYS = new Set(['url', 'from', 'to', 'referer', 'referrer']);

function redactEmails(value: string): string {
  return value.replace(EMAIL_PATTERN, '[redacted-email]');
}

function redactUserPaths(value: string): string {
  return value.replace(USER_PATH_PATTERN, 'users/[uid]');
}

function redactText(value: string): string {
  return redactUserPaths(redactEmails(value));
}

function stripQueryAndHash(value: string): string {
  return value.replace(/[?#].*$/, '');
}

function scrubUrlLike(value: string): string {
  const scrubbed = redactText(value);
  if (/^(?:https?:)?\/\//i.test(scrubbed) || scrubbed.startsWith('/')) {
    return stripQueryAndHash(scrubbed);
  }
  return scrubbed;
}

function scrubValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return redactText(value);
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return undefined;
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, seen));
  const result: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    result[key] = scrubValue(nested, seen);
  }
  return result;
}

function scrubHeaders(headers: Record<string, string> | undefined): void {
  if (!headers) return;
  for (const key of Object.keys(headers)) {
    if (SENSITIVE_HEADERS.has(key.toLowerCase())) delete headers[key];
  }
}

function scrubRequest(request: Sentry.ErrorEvent['request']): void {
  if (!request) return;
  if (request.url) request.url = stripQueryAndHash(redactText(request.url));
  delete request.cookies;
  scrubHeaders(request.headers);
  const env = (request as { env?: Record<string, string> }).env;
  if (env) {
    delete env.REMOTE_ADDR;
    delete env['HTTP_X_FORWARDED_FOR'];
  }
  if (request.data !== undefined) {
    request.data = scrubValue(request.data);
  }
}

export function createBeforeSend(maxEvents = MAX_EVENTS_PER_SESSION) {
  let sentCount = 0;
  return (event: Sentry.ErrorEvent): Sentry.ErrorEvent | null => {
    if (sentCount >= maxEvents) return null;
    sentCount += 1;
    delete event.user;
    scrubRequest(event.request);
    if (event.message) event.message = redactText(event.message);
    if (event.exception?.values) {
      for (const exception of event.exception.values) {
        if (exception.value) exception.value = redactText(exception.value);
      }
    }
    if (event.extra) {
      event.extra = scrubValue(event.extra) as typeof event.extra;
    }
    return event;
  };
}

type TransactionEvent = Parameters<NonNullable<Sentry.BrowserOptions['beforeSendTransaction']>>[0];

export function createBeforeSendTransaction() {
  return (event: TransactionEvent): TransactionEvent | null => {
    if (typeof event.transaction === 'string') {
      event.transaction = scrubUrlLike(event.transaction);
    }
    scrubRequest(event.request);
    if (event.spans) {
      for (const span of event.spans) {
        if (typeof span.description === 'string') {
          span.description = scrubUrlLike(span.description);
        }
        if (typeof span.op === 'string') {
          span.op = scrubUrlLike(span.op);
        }
        if (typeof span.origin === 'string') {
          span.origin = scrubUrlLike(span.origin) as typeof span.origin;
        }
        if (span.data) {
          span.data = scrubValue(span.data) as typeof span.data;
        }
      }
    }
    if (event.tags) {
      event.tags = scrubValue(event.tags) as typeof event.tags;
    }
    if (event.extra) {
      event.extra = scrubValue(event.extra) as typeof event.extra;
    }
    if (event.contexts) {
      event.contexts = scrubValue(event.contexts) as typeof event.contexts;
    }
    if (event.user) {
      delete event.user.email;
      delete event.user.username;
      delete event.user.ip_address;
    }
    return event;
  };
}

export function createBeforeBreadcrumb() {
  return (breadcrumb: Sentry.Breadcrumb): Sentry.Breadcrumb | null => {
    if (breadcrumb.category === 'console') return null;
    if (breadcrumb.category?.startsWith('ui.')) return null;
    if (breadcrumb.message) breadcrumb.message = scrubUrlLike(breadcrumb.message);
    if (breadcrumb.data) {
      const data: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(breadcrumb.data)) {
        if (typeof value === 'string') {
          data[key] = URL_KEYS.has(key.toLowerCase())
            ? stripQueryAndHash(redactText(value))
            : scrubUrlLike(value);
        } else {
          data[key] = scrubValue(value);
        }
      }
      breadcrumb.data = data;
    }
    return breadcrumb;
  };
}

let sentryInitialized = false;

export function initSentry(): void {
  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (!import.meta.env.PROD || !dsn || !hasTelemetryConsent() || sentryInitialized) return;
  sentryInitialized = true;

  Sentry.init({
    dsn,
    environment: 'production',
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
    },
    integrations: [
      Sentry.browserTracingIntegration({
        shouldCreateSpanForRequest: (url) => !isNoisyRequest(url),
      }),
    ],
    // 20% of page loads; a small team stays far below the 5M span free quota.
    tracesSampleRate: 0.2,
    beforeSend: createBeforeSend(),
    beforeSendTransaction: createBeforeSendTransaction(),
    beforeBreadcrumb: createBeforeBreadcrumb(),
  });
}

export async function closeSentry(): Promise<void> {
  if (!sentryInitialized) return;
  sentryInitialized = false;
  await Sentry.close(0);
}
