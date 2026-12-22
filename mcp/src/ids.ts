/**
 * Conservative Firestore id validation for URL path segments.
 *
 * Rejects path separators, `.`/`..`, `?`, `#` and other unsafe characters while
 * still allowing email-shaped ids used by `authorized_emails/{email}`.
 */
export const FIRESTORE_ID_PATTERN = /^(?!.*\.\.)(?!\.$)[A-Za-z0-9._@+-]+$/;

export function assertFirestoreId(value: string, label = 'Firestore document id'): string {
  if (!FIRESTORE_ID_PATTERN.test(value)) {
    throw new Error(
      `Invalid ${label}: must be a safe Firestore id without slashes, "..", "?" or "#".`
    );
  }
  return value;
}

/** Validates every segment and encodes it for use in a Firestore REST URL or resource name. */
export function encodeFirestorePath(path: string): string {
  return path
    .split('/')
    .map((segment) => encodeURIComponent(assertFirestoreId(segment, 'Firestore path segment')))
    .join('/');
}
