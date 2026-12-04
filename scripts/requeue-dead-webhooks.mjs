#!/usr/bin/env node
// Requeues failed or dead webhook deliveries with retained payloads.
//
// Dry-run is the default and writes nothing. Pass --apply to reset matching
// rows back to status='failed', attempts=0, last_error=NULL so the retry loop
// processes them again. Processed rows and null-payload rows stay untouched.
//
// Exit codes: 0 ok, 1 missing --event-id target, 2 usage/config/database error.
//
// Usage: node scripts/requeue-dead-webhooks.mjs (--event-id <id> | --all-dead) [--provider stripe|clerk] [--limit 100] [--apply]

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import {
  createQueryAdapter,
  normalizeDatabaseConnectionString
} from "../server/database.js";
import { createWebhookInboxStore } from "../server/webhook-inbox.js";

const VALID_PROVIDERS = new Set(["stripe", "clerk"]);
const USAGE =
  "Usage: node scripts/requeue-dead-webhooks.mjs (--event-id <id> | --all-dead) [--provider stripe|clerk] [--limit 1..1000] [--apply]";

/**
 * Parses CLI flags for dead-webhook requeue.
 *
 * @param {string[]} argv
 * @returns {{
 *   eventId: string | undefined,
 *   allDead: boolean,
 *   provider: "stripe" | "clerk" | undefined,
 *   limit: number,
 *   apply: boolean
 * }}
 */
export function parseRequeueArgs(argv) {
  /** @type {string | undefined} */
  let eventId;
  let allDead = false;
  /** @type {"stripe" | "clerk" | undefined} */
  let provider;
  let limit = 100;
  let hasLimit = false;
  let apply = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--all-dead") {
      allDead = true;
      continue;
    }
    if (arg === "--apply") {
      apply = true;
      continue;
    }
    if (arg === "--event-id") {
      if (eventId !== undefined) {
        throw new Error("--event-id cannot be passed more than once.");
      }
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("--event-id requires a non-empty event id.");
      }
      eventId = value;
      index += 1;
      continue;
    }
    if (arg === "--provider") {
      if (provider !== undefined) {
        throw new Error("--provider cannot be passed more than once.");
      }
      const value = argv[index + 1];
      if (!value || !VALID_PROVIDERS.has(value)) {
        throw new Error("--provider must be 'stripe' or 'clerk'.");
      }
      provider = /** @type {"stripe" | "clerk"} */ (value);
      index += 1;
      continue;
    }
    if (arg === "--limit") {
      if (hasLimit) {
        throw new Error("--limit cannot be passed more than once.");
      }
      const value = argv[index + 1];
      const parsed = value && /^\d+$/.test(value) ? Number(value) : NaN;
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1000) {
        throw new Error("--limit must be an integer between 1 and 1000.");
      }
      limit = parsed;
      hasLimit = true;
      index += 1;
      continue;
    }
    throw new Error(`Unknown or unexpected argument: ${arg}. ${USAGE}`);
  }

  if (eventId !== undefined && allDead) {
    throw new Error(`--event-id and --all-dead are mutually exclusive. ${USAGE}`);
  }
  if (eventId === undefined && !allDead) {
    throw new Error(`One of --event-id or --all-dead is required. ${USAGE}`);
  }

  return { eventId, allDead, provider, limit, apply };
}

/**
 * Selects or requeues eligible dead/failed webhook deliveries.
 *
 * @param {{
 *   store: Pick<ReturnType<typeof createWebhookInboxStore>, "selectRequeueCandidates" | "requeue">,
 *   eventId?: string,
 *   allDead?: boolean,
 *   provider?: "stripe" | "clerk",
 *   limit?: number,
 *   apply?: boolean,
 *   log?: (line: string) => void,
 *   errorLog?: (line: string) => void
 * }} options
 */
export async function requeueDeadWebhooks({
  store,
  eventId,
  allDead = false,
  provider,
  limit = 100,
  apply = false,
  log = console.log,
  errorLog = console.error
}) {
  const query = { eventId, provider, limit };
  const rows = apply
    ? await store.requeue(query)
    : await store.selectRequeueCandidates(query);

  if (rows.length === 0) {
    if (eventId !== undefined) {
      errorLog(
        `FAIL no eligible webhook delivery found for event_id=${eventId}.`
      );
      return { exitCode: 1, rows: [] };
    }
    if (allDead) {
      log("PASS no dead webhook deliveries eligible for requeue.");
    }
    return { exitCode: 0, rows: [] };
  }

  const verb = apply ? "requeued" : "dry-run";
  for (const row of rows) {
    log(
      `  ${row.provider} ${row.event_id} ${row.event_type} status=${row.status} attempts=${row.attempts} ${verb}`
    );
  }
  const noun = rows.length === 1 ? "delivery" : "deliveries";
  log(
    apply
      ? `APPLY requeued ${rows.length} webhook ${noun}.`
      : `DRY-RUN ${rows.length} webhook ${noun} eligible. Run with --apply to requeue.`
  );
  return { exitCode: 0, rows };
}

async function main() {
  /** @type {ReturnType<typeof parseRequeueArgs>} */
  let options;
  try {
    options = parseRequeueArgs(process.argv.slice(2));
  } catch (error) {
    console.error(
      "ERROR invalid arguments.",
      error instanceof Error ? error.message : "Unknown error"
    );
    process.exitCode = 2;
    return;
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("DATABASE_URL is required to requeue dead webhooks.");
    process.exitCode = 2;
    return;
  }

  /** @type {Pool | null} */
  let pool = null;
  try {
    // Constructed inside the handler: normalizeDatabaseConnectionString throws
    // on a malformed URL, which outside `try` would bypass exit code 2.
    pool = new Pool({
      connectionString: normalizeDatabaseConnectionString(connectionString),
      max: 1,
      connectionTimeoutMillis: 10000,
      query_timeout: 60000
    });
    const store = createWebhookInboxStore(createQueryAdapter(pool));
    const outcome = await requeueDeadWebhooks({ store, ...options });
    if (outcome.exitCode !== 0) {
      process.exitCode = outcome.exitCode;
    }
  } catch (error) {
    console.error(
      "ERROR dead webhook deliveries could not be requeued.",
      error instanceof Error ? error.message : "Unknown error"
    );
    process.exitCode = 2;
  } finally {
    await pool?.end();
  }
}

const invokedPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : "";
if (import.meta.url === invokedPath) {
  await main();
}
