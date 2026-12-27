/**
 * Drops undefined values, which Firestore refuses. Anything that is not a plain
 * object or a list (server timestamps, Timestamps, Dates) goes through as it is:
 * taken apart, it would be saved as an ordinary map.
 */
export function cleanUndefined(obj: any): any {
  if (obj === null || obj === undefined) return null;
  if (Array.isArray(obj)) return obj.map(cleanUndefined);
  if (typeof obj !== 'object') return obj;
  const prototype = Object.getPrototypeOf(obj);
  if (prototype !== Object.prototype && prototype !== null) return obj;
  return Object.fromEntries(
    Object.entries(obj)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, cleanUndefined(value)]),
  );
}
