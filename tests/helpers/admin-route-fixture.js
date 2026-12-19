import { PassThrough } from "node:stream";
import { createAdminHandler } from "../../server/admin-route.js";
import { createPermissionGuard } from "../../server/rbac.js";

/**
 * @param {{ method?: string, url: string, body?: unknown }} options
 */
export function createRequest({ method = "POST", url, body }) {
  const stream = new PassThrough();
  stream.end(body === undefined ? "" : JSON.stringify(body));
  return /** @type {import("node:http").IncomingMessage} */ (
    /** @type {unknown} */ (
      Object.assign(stream, { method, url, headers: {}, socket: {} })
    )
  );
}

export function createResponse() {
  /** @type {{ statusCode: number, body: any, headers: Record<string, string> }} */
  const captured = { statusCode: 0, body: null, headers: {} };
  /** @type {(value: typeof captured) => void} */
  let settle = () => {};
  const finished = new Promise((resolve) => {
    settle = resolve;
  });
  const response = {
    statusCode: 200,
    /** @param {string} name @param {string} value */
    setHeader(name, value) {
      captured.headers[name] = value;
    },
    /** @param {string} [payload] */
    end(payload) {
      captured.statusCode = response.statusCode;
      captured.body = payload ? JSON.parse(payload) : null;
      settle(captured);
    }
  };
  return { response: /** @type {never} */ (response), finished };
}

/**
 * @param {{
 *   actor?: string | null,
 *   role?: import("../../shared/permissions.js").Role,
 *   listAuditEvents?: (options: { beforeId: number | null, limit: number }) => Promise<Record<string, unknown>[]>,
 *   previousRole?: import("../../shared/permissions.js").Role,
 *   setRole?: (change: Record<string, unknown>) => Promise<any>,
 *   exportUser?: (userId: string) => Promise<unknown>,
 *   listDeadWebhooks?: () => Promise<Record<string, unknown>[]>,
 *   mirrorRole?: (userId: string, role: string) => Promise<void>
 * }} [options]
 */
export function createHarness(options = {}) {
  const {
    actor = "admin_1",
    role = "admin",
    previousRole = "player"
  } = options;
  /** @type {Record<string, unknown>[]} */
  const audits = [];
  /** @type {Record<string, unknown>[]} */
  const writes = [];
  /** @type {[string, string][]} */
  const mirrored = [];
  /** @type {string[]} */
  const exported = [];
  /** @type {number[]} */
  const deadListings = [];
  const handler = createAdminHandler({
    store: {
      listAuditEvents: options.listAuditEvents,
      setRole:
        options.setRole ??
        (async (change) => {
          writes.push(change);
          return { previousRole, role: change.role };
        })
    },
    exportUser:
      options.exportUser ??
      (async (userId) => {
        exported.push(userId);
        // Shaped like the real envelope so the route is exercised against what
        // shared/export-schema.json actually describes.
        return {
          schema: "echo-maze-export/3",
          generated_at: "2026-01-01T00:00:00.000Z",
          data: { player_profile: { user_id: userId } }
        };
      }),
    listDeadWebhooks:
      options.listDeadWebhooks ??
      (async () => {
        deadListings.push(deadListings.length + 1);
        // Shaped like the store's rows, snake_case and a Date, so the route is
        // exercised against what `listDead` actually returns.
        return [
          {
            provider: "stripe",
            event_id: "evt_1",
            event_type: "checkout.session.completed",
            attempts: 5,
            last_error: "TypeError",
            received_at: new Date("2026-01-01T00:00:00.000Z")
          }
        ];
      }),
    requirePermission: createPermissionGuard({
      getUserId: () => actor,
      resolver: { roleFor: async () => role }
    }),
    recordAudit: async (_request, event) => {
      audits.push(event);
    },
    mirrorRole:
      options.mirrorRole ??
      (async (userId, nextRole) => {
        mirrored.push([userId, nextRole]);
      })
  });
  return { handler, audits, writes, mirrored, exported, deadListings };
}

/**
 * @param {ReturnType<typeof createHarness>} harness
 * @param {{ method?: string, url: string, body?: unknown }} options
 */
export async function call(harness, options) {
  const { response, finished } = createResponse();
  await harness.handler(createRequest(options), response, undefined);
  return finished;
}
