/**
 * @param {unknown} value
 * @param {string} label
 */
export function requiredString(value, label) {
  if (typeof value !== "string" || !value) {
    throw new Error(`${label} is invalid.`);
  }
  return value;
}

/**
 * @param {unknown} value
 * @param {string} label
 */
export function requiredTimestamp(value, label) {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value <= 0
  ) {
    throw new Error(`${label} timestamp is invalid.`);
  }
  return value;
}
