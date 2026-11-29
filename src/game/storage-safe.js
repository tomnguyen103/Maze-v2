/**
 * Safely resolves an optional storage handle without reading `globalThis.localStorage`
 * in parameter defaults, so restricted-storage getters never throw at call sites.
 *
 * @template {{ getItem: Function, setItem?: Function, removeItem?: Function }} T
 * @param {T | null | undefined} storage
 * @returns {T | Storage | null | undefined}
 */
export function resolveStorage(storage) {
  if (storage !== undefined) {
    return storage;
  }
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Classifies a storage write failure as quota exhaustion or generic storage refusal.
 *
 * @param {unknown} error
 * @returns {"quota" | "storage"}
 */
export function storageFailureReason(error) {
  if (
    error &&
    typeof error === "object" &&
    (("name" in error &&
      (error.name === "QuotaExceededError" ||
        error.name === "NS_ERROR_DOM_QUOTA_REACHED")) ||
      ("code" in error && (error.code === 22 || error.code === 1014)))
  ) {
    return "quota";
  }
  return "storage";
}
