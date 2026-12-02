import { URL } from "node:url";
import {
  InputError,
  validateCloudQuestWrite
} from "./quest-progress-validation.js";
import {
  methodNotAllowed,
  readJsonBody,
  sendJson
} from "./http-retry.js";
import { answerDeletedUser } from "./deleted-user-guard.js";
import { safeErrorName } from "./safe-error-log.js";
import {
  ClassroomAccessDeniedError,
  ClassroomContextError,
  classroomIdFromRequest
} from "./classroom-context.js";

export const QUEST_PROGRESS_PATHS = new Set(["/api/quest-progress"]);
const MAX_BODY_BYTES = 1024 * 1024;

/**
 * @param {{
 *   store: {
 *     get: (userId: string, classroomId?: string | null) => Promise<unknown>,
 *     save: (userId: string, expectedRevision: number, progress: NonNullable<ReturnType<typeof import("../src/game/quest-progress.js").normalizeQuestProgress>>, classroomId?: string | null) => Promise<{ record: unknown, conflict: boolean, duplicate: boolean }>
 *   },
 *   getUserId: (request: import("node:http").IncomingMessage) => string | null | Promise<string | null>,
 *   recordAudit?: import("./audit.js").RecordAudit
 * }} dependencies
 */
export function createQuestProgressHandler({
  store,
  getUserId,
  recordAudit = async () => {}
}) {
  /**
   * @param {import("node:http").IncomingMessage} request
   * @param {import("node:http").ServerResponse} response
   * @param {(() => void) | undefined} [next]
   */
  return async function questProgressHandler(request, response, next) {
    const pathname = new URL(request.url ?? "", "http://local").pathname;
    if (!QUEST_PROGRESS_PATHS.has(pathname)) {
      next?.();
      return;
    }
    try {
      const userId = await getUserId(request);
      if (!userId) {
        sendJson(response, 401, { error: "Sign in to continue." });
        return;
      }
      const classroomId = classroomIdFromRequest(request);
      if (request.method === "GET") {
        sendJson(response, 200, {
          record: await store.get(userId, classroomId)
        });
        return;
      }
      if (request.method !== "PUT") {
        methodNotAllowed(
          response,
          "GET, PUT",
          "Use GET or PUT for Cloud Quest Progress."
        );
        return;
      }
      const { expectedRevision, progress } = validateCloudQuestWrite(
        await readJsonBody(request, {
          maxBytes: MAX_BODY_BYTES,
          tooLargeMessage: "Quest Progress request body is too large.",
          ErrorClass: InputError
        })
      );
      const result = await store.save(
        userId,
        expectedRevision,
        progress,
        classroomId
      );
      if (result.conflict) {
        sendJson(response, 409, {
          error: "Cloud Quest Progress changed on another device.",
          record: result.record
        });
        return;
      }
      await recordAudit(request, {
        actorId: userId,
        action: "quest_progress.save",
        resource: {
          type: "cloud_quest_progress",
          id: classroomId ? `${userId}:${classroomId}` : userId
        },
        before: { expectedRevision },
        after: {
          duplicate: result.duplicate,
          labyrinthNumber: progress.labyrinthNumber,
          learningDeckId: progress.learningDeckId,
          learningDeckRevision: progress.learningDeckRevision,
          levelId: progress.levelId,
          questId: progress.questId
        }
      });
      sendJson(
        response,
        expectedRevision === 0 && !result.duplicate ? 201 : 200,
        {
          record: result.record,
          duplicate: result.duplicate
        }
      );
    } catch (error) {
      if (error instanceof InputError) {
        sendJson(response, 400, { error: error.message });
        return;
      }
      if (error instanceof ClassroomContextError) {
        sendJson(response, 400, { error: error.message });
        return;
      }
      if (error instanceof ClassroomAccessDeniedError) {
        sendJson(response, 403, { error: error.message });
        return;
      }
      if (answerDeletedUser(error, response)) {
        return;
      }
      console.error("[quest-progress] API request failed", {
        name: safeErrorName(error)
      });
      sendJson(response, 500, {
        error: "Cloud Quest Progress is unavailable. Local play still works."
      });
    }
  };
}
