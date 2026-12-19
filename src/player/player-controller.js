import {
  createPlayerApiClient,
  createRunIdempotencyKey
} from "./player-client.js";
import {
  applyPlayerPalettes,
  DEFAULT_PLAYER_PROFILE
} from "./palettes.js";
import {
  INITIAL_PLAYER_STATE,
  reducePlayerState
} from "./player-state.js";
import {
  SUCCESSOR_BY_REVISION,
  SUCCESSOR_REVISIONS
} from "../game/engine-gen2/successor-revisions.js";
import { createClerkBrowser } from "./clerk-browser.js";
import { loadSelectedClassroom } from "../classroom/classroom-selection.js";
import { hasUnverifiedOfflineResult } from "../game/offline-local-scrub.js";
import { GUEST_REPLAY_OWNER_ID } from "../game/storage.js";
import { resolveStorage } from "../game/storage-safe.js";
import { formatTime } from "../game/shell/helpers.js";

/**
 * @typedef {{
 *   username: string,
 *   explorerPalette: string,
 *   playgroundPalette: string
 * }} PlayerProfile
 * @typedef {{
 *   clerkBrowser: ReturnType<typeof createClerkBrowser>,
 *   client: ReturnType<typeof createPlayerApiClient>
 * }} PlayerDependencies
 */

/**
 * @param {{
 *   onPaletteChange?: () => void,
 *   onAuthenticationChange?: (signedIn: boolean) => void,
 *   onIdentityEnd?: () => void | Promise<unknown>,
 *   onJournalChange?: (journal: ReturnType<typeof import("../learning/lantern-journal.js").createLanternJournal>) => void,
 *   onJournalStatusChange?: (message: string) => void,
 *   getScorePartition?: () => {
 *     atlasRegionId: string,
 *     rulesetRevision: string,
 *     regionLabel: string,
 *     rulesetLabel: string
 *   }
 * }} [options]
 */
export function createPlayerController({
  onPaletteChange = () => {},
  onAuthenticationChange = () => {},
  onIdentityEnd = () => {},
  onJournalChange = () => {},
  onJournalStatusChange = () => {},
  getScorePartition = () => ({
    atlasRegionId: "foundation",
    rulesetRevision: "classic-v1",
    regionLabel: "Foundation",
    rulesetLabel: "Classic Rules"
  })
} = {}) {
  const injectedDependencies = readE2ePlayerDependencies();
  const elements = {
    auth: requiredElement("player-auth-button", HTMLButtonElement),
    close: requiredElement("player-close", HTMLButtonElement),
    dialog: requiredElement("player-dialog", HTMLDialogElement),
    form: requiredElement("player-form", HTMLFormElement),
    formStatus: requiredElement("player-form-status", HTMLElement),
    globalMax: requiredElement("global-max-score", HTMLElement),
    intro: requiredElement("player-dialog-intro", HTMLElement),
    name: requiredElement("player-name", HTMLElement),
    open: requiredElement("player-button", HTMLButtonElement),
    save: requiredElement("player-save", HTMLButtonElement),
    score: requiredElement("player-score", HTMLElement),
    scoreboardClose: requiredElement("scoreboard-close", HTMLButtonElement),
    scoreboardDialog: requiredElement("scoreboard-dialog", HTMLDialogElement),
    scoreboardList: requiredElement("scoreboard-list", HTMLOListElement),
    scoreboardOpen: requiredElement("scoreboard-button", HTMLButtonElement),
    scoreboardPartition: requiredElement(
      "scoreboard-partition",
      HTMLSelectElement
    ),
    scoreboardPartitionLabel: requiredElement(
      "scoreboard-partition-label",
      HTMLElement
    ),
    scoreboardStatus: requiredElement("scoreboard-status", HTMLElement),
    signOut: requiredElement("player-sign-out", HTMLButtonElement),
    username: requiredElement("player-username", HTMLInputElement)
  };
  let authenticationReported = false;
  let reportedUserId = "";
  let leaderboardRefreshId = 0;
  let profileSaveGeneration = 0;
  let identityGeneration = 0;

  /** @param {string} userId @param {number} generation */
  function ownsProfile(userId, generation) {
    return generation === identityGeneration && userId === playerState.userId && userId === clerkBrowser.user?.id;
  }
  const clerkBrowser =
    injectedDependencies?.clerkBrowser ??
    createClerkBrowser({
      onChange: () =>
        runAuthSync(async () => {
          clerkAvailable = true;
          await syncAuthenticatedPlayer();
          reportAuthenticationChange();
        })
    });
  let clerkAvailable = false;
  /** @type {Promise<void>} */
  let authSyncChain = Promise.resolve();
  /** @type {Parameters<typeof reducePlayerState>[0]} */
  let playerState = { ...INITIAL_PLAYER_STATE };
  let score = 0;
  const client =
    injectedDependencies?.client ??
    createPlayerApiClient({
      getToken: clerkBrowser.getToken,
      getClassroomId: () => {
        const storage = resolveStorage(
          /** @type {Storage | undefined} */ (undefined)
        );
        return storage
          ? loadSelectedClassroom(storage, clerkBrowser.user?.id)
          : null;
      }
    });
  // The Lantern Journal continuity module is the largest non-boot module the
  // game chunk used to carry, so it loads on demand. Every call is queued on
  // the same load promise, which keeps the caller's ordering — `selectUser("")`
  // at boot still runs before any later `selectUser(userId)`.
  /** @type {Promise<ReturnType<typeof import("../learning/journal-continuity.js").createJournalContinuity>> | null} */
  let journalContinuityPromise = null;
  let journalContinuityRetry = false;
  let journalContinuityFailedTwice = false;

  setPalettes(DEFAULT_PLAYER_PROFILE);
  bindEvents();
  renderAuth();
  void refreshLeaderboard();
  // The status callback already reports a failed load, so the fire-and-forget
  // callers swallow the rejection rather than surfacing it twice as an
  // unhandled promise.
  void withJournalContinuity((continuity) => continuity.selectUser("")).catch(
    () => {}
  );
  void initializeClerk();

  return {
    async getRunAccessConfig() {
      return client.getRunAccessConfig();
    },
    async getRunAccess() {
      return client.getRunAccess();
    },
    async getVerifiedDailyLeaderboard() {
      return client.getVerifiedDailyLeaderboard();
    },
    async getDailyConstellation() {
      return client.getDailyConstellation();
    },
    async getCloudQuestProgress() {
      await ensureClerkAvailable();
      return client.getQuestProgress();
    },
    async getCloudAccessSettings() {
      await ensureClerkAvailable();
      return client.getAccessSettings();
    },
    /** @param {Record<string, unknown>} settings @param {number} expectedRevision */
    async saveCloudAccessSettings(settings, expectedRevision) {
      await ensureClerkAvailable();
      return client.saveAccessSettings(settings, expectedRevision);
    },
    /** @param {Record<string, unknown>} progress @param {number} expectedRevision */
    async saveCloudQuestProgress(progress, expectedRevision) {
      await ensureClerkAvailable();
      return client.saveQuestProgress(progress, expectedRevision);
    },
    async createLifetimeCheckout() {
      await ensureClerkAvailable();
      return client.createLifetimeCheckout();
    },
    /** @param {string} sessionId */
    async confirmLifetimeCheckout(sessionId) {
      await ensureClerkAvailable();
      return client.confirmLifetimeCheckout(sessionId);
    },
    hasAuthenticatedUser() {
      return Boolean(clerkBrowser.user);
    },
    getAuthenticatedUserId() {
      return clerkBrowser.user?.id ?? null;
    },
    auth() {
      return clerkAvailable;
    },
    getApiClient() {
      return client;
    },
    /**
     * @param {{ id: string, topicId: string, learningObjectiveId: string, difficultyBand: string }} question
     * @param {"correct" | "wrong" | "hint" | "skip"} outcome
     */
    recordLearningOutcome(question, outcome) {
      void withJournalContinuity((continuity) =>
        continuity.record(question, outcome)
      ).catch(() => {});
    },
    clearLanternJournal() {
      void withJournalContinuity((continuity) => continuity.clear()).catch(
        () => {}
      );
    },
    async retryLanternJournalSync() {
      await withJournalContinuity((continuity) => continuity.retry()).catch(
        () => {}
      );
    },
    async isAuthenticated() {
      await ensureClerkAvailable();
      return Boolean(clerkBrowser.user);
    },
    async openAccountCreation() {
      if (clerkBrowser.user) {
        return true;
      }
      return clerkBrowser.openSignUp();
    },
    /** @param {{ runId: string, seed: string, levelId: string, labyrinthNumber: number, rulesetRevision?: string, questId?: string }} run */
    async authorizeRun(run) {
      await ensureClerkAvailable();
      return client.authorizeRun(run);
    },
    /**
     * @param {{ runId: string, seed: string, levelId: string, labyrinthNumber: number, rulesetRevision: string, questId: string }} run
     * @param {string} deviceInstallationNonce
     */
    async issueOfflineReceipt(run, deviceInstallationNonce) {
      return client.issueOfflineReceipt(run, deviceInstallationNonce);
    },
    /**
     * @param {{
     *   idempotencyKey: string,
     *   receipt: import("../../shared/offline-receipt.js").OfflineReceipt,
     *   deviceInstallationHash: string,
     *   contentPackHash: string,
     *   terminalAt: string,
     *   actionLog: import("../game/run-action-log-v2.js").RunActionLogV2
     * }} submission
     * @returns {Promise<{ status: "accepted" | "rejected" | "expired" | "invalid", duplicate?: boolean }>}
     */
    async submitOfflineRun(submission) {
      await ensureClerkAvailable();
      if (!clerkBrowser.user) {
        throw new Error("Sign in again to reconcile this Offline Run.");
      }
      return /** @type {Promise<{ status: "accepted" | "rejected" | "expired" | "invalid", duplicate?: boolean }>} */ (
        client.submitOfflineRun(submission)
      );
    },
    /** @param {{ runId: string, seed: string, levelId: string, labyrinthNumber: number }} run */
    async authorizeGuestRun(run) {
      return client.authorizeGuestRun(run);
    },
    /** @param {number} nextScore */
    updateScore(nextScore) {
      score = nextScore;
      elements.score.textContent = String(score);
    },
    /**
     * @param {{
     *   runId?: string,
     *   seed: string,
     *   moves: number,
     *   elapsedMs: number,
     *   score: number,
     *   wardensDefeated?: number,
     *   echoesCollected?: number,
     *   atlasRegionId: string,
     *   rulesetRevision: string,
     *   replayOwnerId?: string | null,
     *   actionLog?: import("../game/run-action-log-v2.js").RunActionLogV2 | null
     * }} run
     * @param {string} levelId
     * @param {number} labyrinthNumber
     */
    async submitEscapedRun(run, levelId, labyrinthNumber) {
      await ensureClerkAvailable();
      if (!clerkBrowser.user || !playerState.profile) {
        return null;
      }
      if (
        !run.runId ||
        !run.actionLog ||
        run.replayOwnerId === GUEST_REPLAY_OWNER_ID ||
        (typeof run.replayOwnerId === "string" &&
          run.replayOwnerId !== clerkBrowser.user.id)
      ) {
        return null;
      }
      const owner = clerkBrowser.user.id;
      const generation = identityGeneration;
      if (!ownsProfile(owner, generation)) return null;
      try {
        await client.submitScore({
          idempotencyKey: createRunIdempotencyKey(
            run,
            levelId,
            labyrinthNumber
          ),
          runId: run.runId,
          levelId,
          labyrinthNumber,
          seed: run.seed,
          atlasRegionId: run.atlasRegionId,
          rulesetRevision: run.rulesetRevision,
          replayOwnerId: clerkBrowser.user.id,
          actionLog: run.actionLog
        });
        if (!ownsProfile(owner, generation)) return null;
        await refreshLeaderboard();
        return ownsProfile(owner, generation) ? { submitted: true } : null;
      } catch (error) {
        if (!ownsProfile(owner, generation)) return null;
        const notice = scoreRefusalNotice(error);
        setFormStatus(notice.message, "error");
        return {
          submitted: false,
          code: notice.code,
          message: notice.message
        };
      }
    },
    /** @param {Record<string, unknown>} submission */
    async submitVerifiedDaily(submission) {
      const previousOwner = clerkBrowser.user?.id;
      const unresolved = !clerkAvailable && !authenticationReported;
      const lookup = await ensureClerkAvailable();
      const owner = clerkBrowser.user?.id;
      if (!owner || owner !== playerState.userId ||
          (owner !== previousOwner && (previousOwner || !unresolved))) {
        return { state: "signed-out" };
      }
      // ensureClerkAvailable already loads a missing profile inside the auth queue.
      const generation = identityGeneration;
      try {
        if (lookup?.failure) throw lookup.failure;
        if (!playerState.profile) {
          return { state: playerState.profileRequired ? "profile-required" : "network-failure" };
        }
        const result = await client.submitVerifiedDaily(submission);
        if (!ownsProfile(owner, generation)) return { state: "signed-out" };
        return { state: "verified", ...result };
      } catch (error) {
        if (!ownsProfile(owner, generation)) return { state: "signed-out" };
        const status =
          error &&
          typeof error === "object" &&
          "status" in error &&
          typeof error.status === "number"
            ? error.status
            : 0;
        return {
          state: status === 401
            ? "signed-out"
            : status === 400 || status === 409
              ? "rejected"
              : status === 0
                ? "network-failure"
                : "unavailable",
          message: errorMessage(error)
        };
      }
    }
  };

  function bindEvents() {
    elements.open.addEventListener("click", openPlayerDialog);
    elements.close.addEventListener("click", () => elements.dialog.close());
    elements.dialog.addEventListener("close", () => {
      setPalettes(playerState.profile ?? DEFAULT_PLAYER_PROFILE);
    });
    elements.dialog.addEventListener("cancel", (event) => {
      if (playerState.profileRequired) {
        event.preventDefault();
      }
    });
    elements.auth.addEventListener("click", () => {
      if (clerkBrowser.user) {
        void clerkBrowser.openUserProfile();
      } else {
        void clerkBrowser.openSignIn();
      }
    });
    elements.signOut.addEventListener("click", async () => {
      if (
        hasUnverifiedOfflineResult() &&
        typeof globalThis.confirm === "function" &&
        !globalThis.confirm(
          "This device has an Offline Run that has not been verified. Signing out will erase it. Continue?"
        )
      ) {
        return;
      }
      try {
        await clerkBrowser.signOut();
      } catch (error) {
        setFormStatus(errorMessage(error), "error");
        return;
      }
      await runAuthSync(async () => {
        await syncAuthenticatedPlayer();
        reportAuthenticationChange();
      });
      if (elements.dialog.open && !playerState.profileRequired) {
        elements.dialog.close();
      }
    });
    elements.form.addEventListener("submit", saveProfile);
    elements.form.addEventListener("change", previewPalettes);
    elements.scoreboardOpen.addEventListener("click", () => {
      if (!elements.scoreboardDialog.open) {
        elements.scoreboardDialog.showModal();
      }
      void refreshLeaderboard();
    });
    elements.scoreboardPartition.addEventListener("change", () => {
      void refreshLeaderboard(false);
    });
    elements.scoreboardClose.addEventListener("click", () =>
      elements.scoreboardDialog.close()
    );
  }

  /**
   * Serializes Clerk availability checks and profile/identity sync so concurrent
   * Run admissions or score submits never interleave auth or `#player-dialog`.
   *
   * @template T
   * @param {() => Promise<T>} task
   * @returns {Promise<T>}
   */
  function runAuthSync(task) {
    const next = authSyncChain.then(task, task);
    authSyncChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  function ensureClerkAvailable() {
    return runAuthSync(async () => {
      const available = await clerkBrowser.initialize();
      const expectedUserId = clerkBrowser.user?.id ?? "";
      if (
        available &&
        (!clerkAvailable ||
          playerState.userId !== expectedUserId ||
          (expectedUserId && !playerState.profile))
      ) {
        clerkAvailable = true;
        const lookup = await syncAuthenticatedPlayer();
        reportAuthenticationChange();
        return lookup;
      }
    });
  }

  function initializeClerk() {
    return runAuthSync(async () => {
      clerkAvailable = await clerkBrowser.initialize();
      if (!clerkAvailable) {
        elements.auth.disabled = true;
        elements.auth.textContent = "Sign-in unavailable";
        elements.intro.textContent =
          "Guest play is ready while account services are unavailable.";
        return;
      }
      await syncAuthenticatedPlayer();
      reportAuthenticationChange();
    });
  }

  /**
   * @template T
   * @param {(continuity: ReturnType<typeof import("../learning/journal-continuity.js").createJournalContinuity>) => T} use
   * @returns {Promise<T>}
   */
  function withJournalContinuity(use) {
    if (!journalContinuityPromise) {
      const retrying = journalContinuityRetry;
      const continuityModule = retrying
        // @ts-expect-error Vite treats the query as a distinct retry chunk.
        ? import("../learning/journal-continuity.js?retry=1")
        : import("../learning/journal-continuity.js");
      journalContinuityRetry = true;
      journalContinuityPromise = continuityModule
        .then(({ createJournalContinuity }) =>
          createJournalContinuity({
            client,
            onChange: (
              /** @type {ReturnType<typeof import("../learning/lantern-journal.js").createLanternJournal>} */ journal
            ) => {
              onJournalChange(journal);
            },
            onStatus: onJournalStatusChange
          })
        )
        .catch((error) => {
          // Cleared so the next call re-imports; the second failure is what
          // turns the Journal's own retry control into an honest dead end
          // rather than an invisible one.
          journalContinuityPromise = null;
          journalContinuityFailedTwice ||= retrying;
          onJournalStatusChange(
            journalContinuityFailedTwice
              ? "Lantern Journal sync is unavailable. Reload to try again."
              : "Lantern Journal sync is unavailable. Try again."
          );
          throw error;
        });
    }
    return journalContinuityPromise.then(use);
  }

  async function syncAuthenticatedPlayer() {
    const userId = clerkBrowser.user?.id ?? "";
    if (
      userId === playerState.userId &&
      (!userId || playerState.profile !== null)
    ) {
      renderAuth();
      return;
    }
    if (userId !== playerState.userId) {
      identityGeneration += 1;
      elements.save.disabled = false;
      setFormStatus("");
      if (playerState.userId) {
        setPalettes(DEFAULT_PLAYER_PROFILE);
        fillProfileForm(DEFAULT_PLAYER_PROFILE);
        await onIdentityEnd();
      }
      playerState = reducePlayerState(playerState, {
        type: "auth-changed",
        userId
      });
      await withJournalContinuity((continuity) =>
        continuity.selectUser(userId)
      ).catch(() => {});
    }
    if (!userId) {
      setPalettes(DEFAULT_PLAYER_PROFILE);
      renderAuth();
      return;
    }
    renderAuth(true);
    const profileWasRequired = playerState.profileRequired;
    const generation = identityGeneration;
    const startGen = profileSaveGeneration;
    const current = () => ownsProfile(userId, generation) && profileSaveGeneration === startGen;
    if (!current()) return;
    try {
      const result = await client.getProfile();
      if (!current()) {
        return;
      }
      playerState = reducePlayerState(playerState, {
        type: "profile-loaded",
        profile: result.profile
      });
      if (playerState.profile) {
        setPalettes(playerState.profile);
        fillProfileForm(playerState.profile);
      } else if (!profileWasRequired) {
        fillProfileForm(DEFAULT_PLAYER_PROFILE);
        openPlayerDialog();
      }
    } catch (error) {
      if (current()) {
        setFormStatus(errorMessage(error), "error");
        return { failure: error };
      }
    } finally {
      if (current() && playerState.loading) {
        playerState = { ...playerState, loading: false };
      }
      renderAuth();
    }
  }

  function openPlayerDialog() {
    fillProfileForm(playerState.profile ?? DEFAULT_PLAYER_PROFILE);
    setFormStatus("");
    if (!elements.dialog.open) {
      elements.dialog.showModal();
    }
    if (playerState.profileRequired) {
      requestAnimationFrame(() => elements.username.focus());
    }
  }

  /** @param {SubmitEvent} event */
  async function saveProfile(event) {
    event.preventDefault();
    if (!clerkBrowser.user) {
      setFormStatus(
        "Sign in before saving an Explorer profile.",
        "error"
      );
      return;
    }
    const userId = clerkBrowser.user.id;
    const generation = identityGeneration;
    if (!ownsProfile(userId, generation) || elements.save.disabled) return;
    const form = new FormData(elements.form);
    const profileWasRequired = playerState.profileRequired;
    elements.save.disabled = true;
    setFormStatus("Saving…", "loading");
    try {
      const result = await client.saveProfile({
        username: String(form.get("username") ?? ""),
        explorerPalette: String(form.get("explorerPalette") ?? ""),
        playgroundPalette: String(form.get("playgroundPalette") ?? "")
      });
      if (!result.profile) {
        throw new Error("Player service returned an empty profile.");
      }
      if (!ownsProfile(userId, generation)) return;
      profileSaveGeneration += 1;
      playerState = reducePlayerState(playerState, {
        type: "profile-saved",
        profile: result.profile
      });
      setPalettes(result.profile);
      renderAuth();
      setFormStatus("Profile saved.", "success");
      elements.close.disabled = false;
      if (profileWasRequired && elements.dialog.open) {
        elements.dialog.close();
      }
    } catch (error) {
      if (ownsProfile(userId, generation)) setFormStatus(errorMessage(error), "error");
    } finally {
      // A new identity generation owns its own Save button state.
      if (identityGeneration === generation) elements.save.disabled = false;
    }
  }

  function previewPalettes() {
    const form = new FormData(elements.form);
    setPalettes({
      explorerPalette: String(form.get("explorerPalette")),
      playgroundPalette: String(form.get("playgroundPalette"))
    });
  }

  /** @param {{ explorerPalette?: string, playgroundPalette?: string }} nextProfile */
  function setPalettes(nextProfile) {
    applyPlayerPalettes(nextProfile);
    onPaletteChange();
  }

  /** @param {PlayerProfile} nextProfile */
  function fillProfileForm(nextProfile) {
    elements.username.value = nextProfile.username;
    for (const input of elements.form.querySelectorAll("input[type='radio']")) {
      if (input instanceof HTMLInputElement) {
        input.checked =
          input.value ===
          nextProfile[
            input.name === "explorerPalette"
              ? "explorerPalette"
              : "playgroundPalette"
          ];
      }
    }
  }

  /** @param {boolean} [loading] */
  function renderAuth(loading = false) {
    const signedIn = Boolean(clerkBrowser.user);
    const classroomLink = document.getElementById("classroom-link");
    if (classroomLink instanceof HTMLAnchorElement) {
      classroomLink.hidden = !signedIn;
    }
    elements.name.textContent = loading
      ? "Loading…"
      : playerState.profile?.username ?? (signedIn ? "New Explorer" : "Guest");
    elements.auth.hidden = signedIn;
    elements.auth.disabled = !clerkAvailable;
    elements.auth.textContent = "Sign in";
    elements.signOut.hidden = !signedIn;
    elements.form.hidden = !signedIn;
    elements.close.disabled = playerState.profileRequired;
    elements.intro.textContent = signedIn
      ? playerState.profileRequired
        ? "Choose a unique username before joining the Global Scoreboard."
        : "Your username and colors follow you on this browser."
      : "Sign in to save a username, colors, and escaped-run scores.";
  }

  function reportAuthenticationChange() {
    const userId = clerkBrowser.user?.id ?? "";
    if (authenticationReported && userId === reportedUserId) {
      return;
    }
    authenticationReported = true;
    reportedUserId = userId;
    onAuthenticationChange(Boolean(userId));
  }

  /**
   * @param {string} message
   * @param {"idle" | "loading" | "success" | "error"} [state]
   */
  function setFormStatus(message, state = "idle") {
    elements.formStatus.textContent = message;
    elements.formStatus.dataset.state = state;
  }

  /** @param {boolean} [resetPartition] */
  async function refreshLeaderboard(resetPartition = true) {
    const refreshId = ++leaderboardRefreshId;
    const current = getScorePartition();
    if (resetPartition || elements.scoreboardPartition.options.length === 0) {
      // Each generation lists its own Classic Rules revision.
      const classicRevision = SUCCESSOR_REVISIONS.includes(current.rulesetRevision)
        ? SUCCESSOR_BY_REVISION["classic-v1"]
        : "classic-v1";
      const revisions = [
        {
          revision: current.rulesetRevision,
          label: current.rulesetLabel
        },
        ...(current.rulesetRevision === classicRevision
          ? []
          : [{ revision: classicRevision, label: "Classic Rules" }])
      ];
      elements.scoreboardPartition.replaceChildren(
        ...revisions.map(({ revision, label }) => {
          const option = document.createElement("option");
          option.value = revision;
          option.textContent = `${current.regionLabel} · ${label}`;
          return option;
        })
      );
    }
    const rulesetRevision =
      elements.scoreboardPartition.value || current.rulesetRevision;
    const selectedLabel =
      [...elements.scoreboardPartition.options].find(
        (option) => option.value === rulesetRevision
      )?.textContent ??
      `${current.regionLabel} · ${current.rulesetLabel}`;
    elements.scoreboardPartitionLabel.textContent =
      `Showing ${selectedLabel}.`;
    elements.scoreboardStatus.textContent = "Loading scores…";
    try {
      const result = await client.getLeaderboard({
        atlasRegionId: current.atlasRegionId,
        rulesetRevision
      });
      if (refreshId !== leaderboardRefreshId) {
        return;
      }
      elements.globalMax.textContent = String(result.globalMaxScore ?? 0);
      renderLeaderboard(result.entries ?? []);
    } catch (error) {
      if (refreshId !== leaderboardRefreshId) {
        return;
      }
      elements.globalMax.textContent = "—";
      elements.scoreboardList.replaceChildren();
      elements.scoreboardStatus.textContent = errorMessage(error);
    }
  }

  /** @param {Record<string, unknown>[]} entries */
  function renderLeaderboard(entries) {
    elements.scoreboardList.replaceChildren(
      ...entries.map((entry, index) => {
        const item = document.createElement("li");
        const position = document.createElement("span");
        const identity = document.createElement("span");
        const scoreValue = document.createElement("strong");
        const details = document.createElement("small");
        position.className = "scoreboard-list__rank";
        position.textContent = `#${entry.rank ?? index + 1}`;
        identity.className = "scoreboard-list__identity";
        identity.textContent = String(entry.username ?? "Explorer");
        scoreValue.textContent = String(entry.score ?? 0);
        details.textContent =
          `Labyrinth ${entry.labyrinthNumber ?? 1} · ${entry.moves ?? 0} moves · ${formatTime(Number(entry.elapsedMs ?? 0))}`;
        item.append(position, identity, scoreValue, details);
        return item;
      })
    );
    elements.scoreboardStatus.textContent =
      entries.length === 0
        ? "No escaped runs yet. The first Gate is waiting."
        : `${entries.length} ${entries.length === 1 ? "Explorer" : "Explorers"} ranked.`;
  }
}

/** @returns {PlayerDependencies | null} */
function readE2ePlayerDependencies() {
  if (import.meta.env.VITE_ENABLE_E2E_PLAYER_DEPENDENCIES !== "true") {
    return null;
  }
  const dependencies = Reflect.get(
    globalThis,
    "__echoMazePlayerDependencies"
  );
  if (!dependencies || typeof dependencies !== "object") {
    return null;
  }
  return /** @type {PlayerDependencies} */ (dependencies);
}

/** @param {unknown} error */
function scoreRefusalNotice(error) {
  const body =
    error &&
    typeof error === "object" &&
    "body" in error &&
    error.body &&
    typeof error.body === "object"
      ? /** @type {Record<string, unknown>} */ (error.body)
      : null;
  const code = typeof body?.code === "string" ? body.code : "";
  if (code === "client-outdated") {
    return {
      code,
      message: "Reload this page to update the game client and submit your score."
    };
  }
  if (code === "run-grant-missing") {
    return {
      code,
      message: "Score submission requires a valid Run Grant. Start a fresh Run."
    };
  }
  return { code, message: errorMessage(error) };
}

/** @param {unknown} error */
function errorMessage(error) {
  return error instanceof Error
    ? error.message
    : "Player services are unavailable. Guest play still works.";
}

/**
 * @template {typeof HTMLElement} T
 * @param {string} id
 * @param {T} type
 * @returns {InstanceType<T>}
 */
function requiredElement(id, type) {
  const element = document.getElementById(id);
  if (!(element instanceof type)) {
    throw new Error(`Expected #${id} to be a ${type.name}.`);
  }
  return /** @type {InstanceType<T>} */ (element);
}
