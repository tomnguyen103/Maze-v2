/**
 * A 503 from this API always means "a dependency this route needs is not
 * usable", never "this request is wrong". Two things produce one: a transient
 * outage, and a dependency that was never configured for this deployment.
 * Neither is fixed by the caller changing the request, so the advisory below
 * is a re-check interval rather than a promise of recovery — a client that
 * retries blind, with no interval at all, is the thing being avoided.
 *
 * Kept deliberately short: the routes that emit 503 are guarding a database or
 * an object store, not a long batch job.
 */
export const SERVICE_UNAVAILABLE_RETRY_SECONDS = 30;

/**
 * Sets `retry-after` when the status invites a retry. Called from each route
 * module's `sendJson` so the advisory cannot drift per route.
 *
 * Rate limiting sets its own, budget-derived `retry-after` on 429
 * (`server/rate-limit-request.js`); this helper never touches that path.
 *
 * @param {import("node:http").ServerResponse} response
 * @param {number} status
 */
export function setRetryAfter(response, status) {
  if (status === 503) {
    response.setHeader(
      "retry-after",
      String(SERVICE_UNAVAILABLE_RETRY_SECONDS)
    );
  }
}

class HttpInputError extends Error {
  /** @param {string} message @param {number} [status=400] */
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** @param {import("node:http").ServerResponse} response */
export function noStore(response) {
  response.setHeader("cache-control", "no-store");
}

/**
 * @param {import("node:http").ServerResponse} response
 * @param {number} status
 * @param {unknown} body
 */
export function sendJson(response, status, body) {
  response.statusCode = status;
  setRetryAfter(response, status);
  response.setHeader("content-type", "application/json; charset=utf-8");
  noStore(response);
  response.end(JSON.stringify(body));
}

/**
 * @param {import("node:http").ServerResponse} response
 * @param {string} allow
 * @param {string} error
 */
export function methodNotAllowed(response, allow, error) {
  response.setHeader("allow", allow);
  sendJson(response, 405, { error });
}

/**
 * @param {Set<string>} paths
 * @param {string} message
 */
export function createUnavailableHandler(paths, message) {
  /**
   * @param {import("node:http").IncomingMessage} request
   * @param {import("node:http").ServerResponse} response
   * @param {(() => void) | undefined} [next]
   */
  return async function unavailableHandler(
    request,
    response,
    next = undefined
  ) {
    const pathname = new URL(request.url ?? "", "http://local").pathname;
    if (!paths.has(pathname)) {
      next?.();
      return;
    }
    sendJson(response, 503, { error: message });
  };
}

/**
 * @param {import("node:http").IncomingMessage} request
 * @param {{
 *   maxBytes?: number,
 *   checkContentLength?: boolean,
 *   tooLargeMessage?: string,
 *   tooLargeStatus?: number,
 *   ErrorClass?: new (message: string, status?: number) => Error
 * }} [options]
 */
export async function readRawBody(
  request,
  {
    maxBytes = 65536,
    checkContentLength = false,
    tooLargeMessage = "Request body is too large.",
    tooLargeStatus = 400,
    ErrorClass = HttpInputError
  } = {}
) {
  if (checkContentLength) {
    const contentLength = Number(request.headers["content-length"] ?? 0);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new ErrorClass(tooLargeMessage, tooLargeStatus);
    }
  }
  /** @type {Buffer[]} */
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > maxBytes) {
      throw new ErrorClass(tooLargeMessage, tooLargeStatus);
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

/**
 * @param {import("node:http").IncomingMessage} request
 * @param {{
 *   maxBytes?: number,
 *   allowEmpty?: boolean,
 *   requireObject?: boolean,
 *   checkContentLength?: boolean,
 *   tooLargeMessage?: string,
 *   tooLargeStatus?: number,
 *   invalidJsonMessage?: string,
 *   notObjectMessage?: string,
 *   ErrorClass?: new (message: string, status?: number) => Error
 * }} [options]
 */
export async function readJsonBody(
  request,
  {
    maxBytes = 65536,
    allowEmpty = false,
    requireObject = false,
    checkContentLength = false,
    tooLargeMessage = "Request body is too large.",
    tooLargeStatus = 400,
    invalidJsonMessage = "Request body must be valid JSON.",
    notObjectMessage = "Request body must be an object.",
    ErrorClass = HttpInputError
  } = {}
) {
  const raw = await readRawBody(request, {
    maxBytes,
    checkContentLength,
    tooLargeMessage,
    tooLargeStatus,
    ErrorClass
  });
  const text = raw.toString("utf8");
  if (text.length === 0 && allowEmpty) {
    return {};
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ErrorClass(invalidJsonMessage);
  }
  if (
    requireObject &&
    (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
  ) {
    throw new ErrorClass(notObjectMessage);
  }
  return parsed;
}

/**
 * @param {unknown} value
 * @param {string} [message]
 * @param {new (message: string) => Error} [ErrorClass]
 * @returns {Record<string, unknown>}
 */
export function requireObjectRecord(
  value,
  message = "Request body must be a JSON object.",
  ErrorClass = HttpInputError
) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ErrorClass(message);
  }
  return /** @type {Record<string, unknown>} */ (value);
}

/**
 * @param {Record<string, unknown>} value
 * @param {readonly string[]} keys
 */
export function hasOnlyKeys(value, keys) {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
