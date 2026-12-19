import { vi } from "vitest";
import { createClassExpeditionPlay } from "../../src/classroom/class-expedition-play.js";
import { saveSelectedClassroom } from "../../src/classroom/classroom-selection.js";
import { saveClassExpeditionSelection } from "../../src/classroom/class-expedition-selection.js";

export const USER = "user_student_play_1";
export const SELECTION = {
  classroomId: "org_class_play_1",
  expeditionId: "exped_play_1",
  atlasRegion: 2,
  levelId: "trail-scout",
  learningDeckId: "mixed-trail",
  learningDeckRevision:
    "deck:mixed-trail:v1:d0647e88de6cbe1dea606b07e468ab92"
};

export function fakeStorage() {
  /** @type {Map<string, string>} */
  const map = new Map();
  return {
    /** @param {string} key */
    getItem: (key) => map.get(key) ?? null,
    /** @param {string} key @param {string} value */
    setItem: (key, value) => void map.set(key, String(value)),
    /** @param {string} key */
    removeItem: (key) => void map.delete(key)
  };
}

/** @param {number} status */
export function apiError(status, message = "denied") {
  const error = new Error(message);
  // Mirrors PlayerApiError's status field without importing browser wiring.
  Object.assign(error, { status });
  return error;
}

/** @param {Record<string, unknown>} [clientOverrides] */
export function play(clientOverrides = {}) {
  const storage = fakeStorage();
  saveSelectedClassroom(SELECTION.classroomId, storage, USER);
  saveClassExpeditionSelection(storage, USER, SELECTION);
  const client = {
    issueClassRunGrant: vi.fn(async () => ({
      grant: { runId: "class_run_p0001", status: "issued", duplicate: false }
    })),
    recordClassRunOutcome: vi.fn(async () => ({ recorded: true })),
    ...clientOverrides
  };
  const announce = vi.fn();
  const onFailClose = vi.fn(async () => {});
  const module = createClassExpeditionPlay({
    client,
    getUserId: () => USER,
    storage,
    announce,
    onFailClose
  });
  return { module, client, announce, onFailClose, storage };
}
