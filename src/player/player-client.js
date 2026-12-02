import { rememberRunAccessConfig } from "../game/access-config-cache.js";

export class PlayerApiError extends Error {
  /** @param {string} message @param {number} status @param {Record<string, unknown>} [body] */
  constructor(message, status, body = {}) {
    super(message);
    this.name = "PlayerApiError";
    this.status = status;
    this.body = body;
  }
}

/**
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   getToken?: () => Promise<string | null>,
 *   getClassroomId?: () => string | null,
 *   timeoutMs?: number
 * }} [dependencies]
 */
export function createPlayerApiClient({
  fetchImpl = fetch,
  getToken = async () => null,
  getClassroomId = () => null,
  timeoutMs = 8000
} = {}) {
  /**
   * @param {string} path
   * @param {RequestInit} [options]
   * @param {boolean} [authenticated]
   * @param {boolean} [classroomScoped]
   */
  async function request(
    path,
    options = {},
    authenticated = true,
    classroomScoped = false
  ) {
    const controller = new AbortController();
    /** @type {(reason?: unknown) => void} */
    let rejectTimeout = () => {};
    const timeoutPromise = new Promise((_, reject) => {
      rejectTimeout = reject;
    });
    const timeout = setTimeout(() => {
      controller.abort();
      rejectTimeout(new DOMException("Player request timed out.", "AbortError"));
    }, timeoutMs);
    try {
      return await Promise.race([performRequest(), timeoutPromise]);
    } finally {
      clearTimeout(timeout);
    }

    async function performRequest() {
      const token = authenticated ? await getToken() : null;
      const headers = new Headers(options.headers);
      headers.set("accept", "application/json");
      if (options.body) {
        headers.set("content-type", "application/json");
      }
      if (token) {
        headers.set("authorization", `Bearer ${token}`);
      }
      const classroomId = classroomScoped ? getClassroomId() : null;
      if (classroomId) {
        headers.set("x-echo-maze-classroom-id", classroomId);
      }
      const response = await fetchImpl(path, {
        ...options,
        credentials: "same-origin",
        headers,
        signal: controller.signal
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new PlayerApiError(
          typeof body.error === "string"
            ? body.error
            : "Player services are unavailable. Guest play still works.",
          response.status,
          body
        );
      }
      return body;
    }
  }

  /**
   * @param {string} method
   * @param {string} path
   * @param {unknown} [body]
   * @param {boolean} [authenticated]
   * @param {boolean} [classroomScoped]
   */
  const send = (method, path, body, authenticated = true, classroomScoped = false) =>
    request(
      path,
      {
        method,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      },
      authenticated,
      classroomScoped
    );
  const enc = encodeURIComponent;
  /** @param {string} classroomId @param {string} [suffix] @param {string | null} [expeditionId] */
  const classroomPath = (classroomId, suffix = "", expeditionId = null) =>
    `/api/classrooms/${enc(classroomId)}${expeditionId ? `/expeditions/${enc(expeditionId)}` : ""}${suffix}`;

  return {
    listClassrooms: () => request("/api/classrooms"),
    /** @param {string} name */
    createClassroom: (name) => send("POST", "/api/classrooms", { name }),
    /** @param {string} classroomId */
    getClassroomProgress: (classroomId) =>
      request(classroomPath(classroomId, "/progress")),
    /** @param {string} classroomId */
    async getClassroomDomain(classroomId) {
      return classroomDomainFrom(await request(classroomPath(classroomId, "/domain")));
    },
    /** @param {string} classroomId @param {string} domain */
    async registerClassroomDomain(classroomId, domain) {
      const registered = classroomDomainFrom(
        await send("PUT", classroomPath(classroomId, "/domain"), { domain })
      );
      if (!registered.domain) {
        throw new PlayerApiError(
          "Classroom service returned an invalid domain.",
          502
        );
      }
      return { domain: registered.domain };
    },
    /** @param {string} classroomId @param {string} email */
    inviteClassroomStudent: (classroomId, email) =>
      send("POST", classroomPath(classroomId, "/invitations"), { email }),
    /** @param {string} classroomId */
    listClassExpeditions: (classroomId) =>
      request(classroomPath(classroomId, "/expeditions")),
    /**
     * @param {string} classroomId
     * @param {{
     *   atlasRegion: number,
     *   levelId: string,
     *   learningDeckId: string,
     *   learningDeckRevision: string,
     *   completionDate?: string | null
     * }} input
     */
    createClassExpedition: (classroomId, input) =>
      send("POST", classroomPath(classroomId, "/expeditions"), input),
    /**
     * @param {string} classroomId
     * @param {string} expeditionId
     * @param {{ runId: string, labyrinthNumber: number }} input
     */
    issueClassRunGrant: (classroomId, expeditionId, input) =>
      send("POST", classroomPath(classroomId, "/grants", expeditionId), input),
    /**
     * @param {string} classroomId
     * @param {string} expeditionId
     * @param {{
     *   runId: string,
     *   labyrinthNumber: number,
     *   outcome: "escaped" | "defeated"
     * }} input
     */
    recordClassRunOutcome: (classroomId, expeditionId, input) =>
      send("POST", classroomPath(classroomId, "/grants/outcome", expeditionId), input),
    /** @param {string} classroomId @param {string} expeditionId */
    listClassExpeditionGrants: (classroomId, expeditionId) =>
      request(classroomPath(classroomId, "/grants", expeditionId)),
    /** @param {string} classroomId @param {string} expeditionId */
    getClassExpeditionProgress: (classroomId, expeditionId) =>
      request(classroomPath(classroomId, "/progress", expeditionId)),
    /** @param {string} classroomId @param {string} expeditionId */
    getClassExpeditionConstellation: (classroomId, expeditionId) =>
      request(classroomPath(classroomId, "/constellation", expeditionId)),
    /** @param {string} classroomId @param {string} expeditionId */
    getClassExpeditionCapacity: (classroomId, expeditionId) =>
      request(classroomPath(classroomId, "/capacity", expeditionId)),
    /** @param {string} classroomId @param {string} expeditionId @param {"base" | "extension"} kind */
    purchaseClassExpeditionLicense: (classroomId, expeditionId, kind) =>
      send("POST", classroomPath(classroomId, "/license", expeditionId), { kind }),
    /** @param {string} classroomId @param {string} expeditionId @param {"open" | "closed"} status */
    setClassExpeditionStatus: (classroomId, expeditionId, status) =>
      send("POST", classroomPath(classroomId, "/status", expeditionId), { status }),
    listAdminUsers: () => request("/api/admin/users"),
    /** @param {string} userId */
    exportAdminUser: (userId) => request(`/api/admin/users/${enc(userId)}/export`),
    /** @param {string} userId @param {string} role */
    updateAdminRole: (userId, role) =>
      send("POST", `/api/admin/users/${enc(userId)}/role`, { role }),
    listAdminQuestions: () => request("/api/admin/questions"),
    /** @param {string} questionId @param {unknown} draft */
    saveAdminQuestion: (questionId, draft) =>
      send("PUT", `/api/admin/questions/${enc(questionId)}`, draft),
    /** @param {string} questionId @param {number} version */
    publishAdminQuestion: (questionId, version) =>
      send("POST", `/api/admin/questions/${enc(questionId)}/publish`, { version }),
    /** @param {string} questionId */
    deleteAdminQuestion: (questionId) =>
      send("DELETE", `/api/admin/questions/${enc(questionId)}`),
    /** @param {string} userId */
    getAdminMembership: (userId) =>
      request(`/api/admin/memberships/${enc(userId)}`),
    /** @param {string} userId */
    issueAdminRefund: (userId) =>
      send("POST", `/api/admin/memberships/${enc(userId)}/refund`),
    /** @param {number | null} [before] */
    listAdminAudit: (before = null) =>
      request(`/api/admin/audit${before === null ? "" : `?before=${before}`}`),
    getAdminMetrics: () => request("/api/admin/metrics"),
    listDeadWebhooks: () => request("/api/admin/webhooks/dead"),
    async getRunAccessConfig() {
      return rememberRunAccessConfig(await request("/api/access/config", {}, false));
    },
    getRunAccess: () => request("/api/access"),
    getProfile: () => request("/api/profile"),
    getAccessSettings: () => request("/api/me/settings"),
    /** @param {Record<string, unknown>} settings @param {number} expectedRevision */
    saveAccessSettings: (settings, expectedRevision) =>
      send("PUT", "/api/me/settings", { settings, expectedRevision }),
    getQuestProgress: () => request("/api/quest-progress", {}, true, true),
    /**
     * @param {{ username: FormDataEntryValue | string, explorerPalette: FormDataEntryValue | string, playgroundPalette: FormDataEntryValue | string }} profile
     */
    saveProfile: (profile) => send("PUT", "/api/profile", profile),
    /** @param {{ atlasRegionId: string, rulesetRevision: string }} partition */
    getLeaderboard: (partition) =>
      request(
        `/api/leaderboard?${new URLSearchParams({
          region: partition.atlasRegionId,
          rules: partition.rulesetRevision
        })}`
      ),
    getVerifiedDailyLeaderboard: () => request("/api/daily/leaderboard", {}, false),
    getDailyConstellation: () => request("/api/daily/constellation", {}, false),
    getLearningJournal: () => request("/api/learning-journal", {}, true, true),
    /** @param {unknown} journal @param {number} clearGeneration */
    saveLearningJournal: (journal, clearGeneration) =>
      send("PUT", "/api/learning-journal", { journal, clearGeneration }, true, true),
    clearLearningJournal: () =>
      send("DELETE", "/api/learning-journal", undefined, true, true),
    /** @param {string} questId */
    getFossils: (questId) =>
      request(`/api/echo-fossils?questId=${enc(questId)}`),
    /** @param {unknown} collection */
    saveFossils: (collection) => send("PUT", "/api/echo-fossils", { collection }),
    /** @param {{ runId: string, seed: string, levelId: string, labyrinthNumber: number }} run */
    authorizeRun: (run) => send("POST", "/api/access/runs", run),
    /**
     * @param {{ runId: string, seed: string, levelId: string, labyrinthNumber: number, rulesetRevision: string, questId: string }} run
     * @param {string} deviceInstallationNonce
     */
    issueOfflineReceipt: (run, deviceInstallationNonce) =>
      send("POST", "/api/offline/receipt", { ...run, deviceInstallationNonce }),
    /** @param {Record<string, unknown>} submission */
    submitOfflineRun: (submission) =>
      send("POST", "/api/offline/submission", submission, true, false),
    /** @param {{ runId: string, seed: string, levelId: string, labyrinthNumber: number }} run */
    authorizeGuestRun: (run) =>
      send("POST", "/api/access/guest-runs", run, false),
    /** @param {Record<string, unknown>} progress @param {number} expectedRevision */
    saveQuestProgress: (progress, expectedRevision) =>
      send("PUT", "/api/quest-progress", { progress, expectedRevision }, true, true),
    createLifetimeCheckout: () => send("POST", "/api/lifetime-checkout"),
    /** @param {string} sessionId */
    confirmLifetimeCheckout: (sessionId) =>
      send("POST", "/api/lifetime-confirm", { sessionId }),
    /** @param {Record<string, unknown>} run */
    submitScore: (run) => send("POST", "/api/scores", run, true, true),
    /** @param {Record<string, unknown>} submission */
    submitVerifiedDaily: (submission) =>
      send("POST", "/api/daily/scores", submission)
  };
}

/** @param {unknown} payload */
function classroomDomainFrom(payload) {
  const body = payload && typeof payload === "object"
    ? /** @type {Record<string, unknown>} */ (payload)
    : {};
  const verifiedDomain =
    body.verifiedDomain && typeof body.verifiedDomain === "object"
      ? /** @type {Record<string, unknown>} */ (body.verifiedDomain)
      : {};
  return {
    domain:
      typeof verifiedDomain.domain === "string"
        ? verifiedDomain.domain
        : null
  };
}

/**
 * @param {{
 *   seed: string,
 *   moves: number,
 *   elapsedMs: number,
 *   score: number,
 *   atlasRegionId?: string,
 *   rulesetRevision?: string
 * }} run
 * @param {string} levelId
 * @param {number} labyrinthNumber
 */
export function createRunIdempotencyKey(run, levelId, labyrinthNumber) {
  const elapsedMs = Math.max(0, Math.round(Number(run.elapsedMs) || 0));
  const source = [
    run.seed,
    levelId,
    labyrinthNumber,
    run.moves,
    elapsedMs,
    run.score,
    ...(run.atlasRegionId && run.rulesetRevision
      ? [run.atlasRegionId, run.rulesetRevision]
      : [])
  ].join("|");
  let hash = 2166136261;
  for (const character of source) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return `run_${Math.abs(hash).toString(36).padStart(8, "0")}_${run.moves}_${elapsedMs}`
    .toLowerCase()
    .slice(0, 128);
}
