const SAFE_SUBPATH = /^[A-Za-z0-9][A-Za-z0-9/_-]{0,120}$/;

/**
 * A rewritten sub-path is attacker-controlled. `..` normalizes away in
 * `new URL()`, producing a pathname no namespace recognises, which reaches a
 * `next?.()` that does not exist in a serverless function and hangs until the
 * platform timeout. Only a plain segment shape is allowed through.
 *
 * @param {string | null} value
 */
export function safeSubpath(value) {
  if (value === null || value === "") {
    return "";
  }
  return SAFE_SUBPATH.test(value) && !value.includes("..") ? value : null;
}
