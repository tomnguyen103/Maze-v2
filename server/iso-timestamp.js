/** @param {unknown} value */
export function isoTimestamp(value) {
  return value instanceof Date ? value.toISOString() : String(value);
}

/** @param {unknown} value */
export function nullableIsoTimestamp(value) {
  if (value === null || value === undefined) {
    return null;
  }
  return isoTimestamp(value);
}
