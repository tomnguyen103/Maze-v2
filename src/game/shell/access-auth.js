import { LIFETIME_PRICE_ONCE } from "../../../shared/lifetime-product.js";
import { applyAccessSettings, loadAccessSettings } from "../../player/access-settings.js";
import { saveActiveRunLocator } from "../active-run-locator.js";
import { clearPendingGuestDemo, markGuestDemoComplete, requiresDemoAccount } from "../demo-access.js";
import { loadQuestProgress } from "../quest-progress.js";
import { isAdmittedRunResume } from "../run-access.js";
import { hasRunReplayOwnerMismatch, loadRunRecords } from "../storage.js";
import { elements, renderer } from "./elements.js";
import { bestEscape, rulesetIdentityFromLocator } from "./helpers.js";
import {
  announce,
  clearPlaySeed,
  clearResultCard,
  closeDialogs,
  lazyShellView,
  openDialog,
  showEvent
} from "./hud.js";
import {
  clearActiveRunRecoveryForIdentityChange,
  loadClassExpeditionPlay,
  prepareOfflineContinuity,
  renderOfflineContinuityFromDevice,
  syncTrailCompass
} from "./offline.js";
import { playerController } from "./player.js";
import { loadQuestContinuityController } from "./quest-sync-bridge.js";
import { startSharedRun, togglePause } from "./run-loop.js";
import { readRequired, shellState } from "./state.js";

/**
 * @type {{
 *   initializeRunEntry: (skipLifetimeReturn?: boolean) => Promise<void>,
 *   renderRunRecords: () => Promise<boolean>
 * }}
 */
const accessAuthHooks = {
  initializeRunEntry: async () => {},
  renderRunRecords: async () => false
};

/** @param {typeof accessAuthHooks} hooks */
function setAccessAuthHooks(hooks) {
  Object.assign(accessAuthHooks, hooks);
}

/**
 * Serializes cloud settings user switches against save and auth transitions.
 *
 * @param {NonNullable<typeof shellState.loadedAccessSettingsContinuity>} continuity
 * @param {string} userId
 * @param {number} [authEpoch]
 */
function selectAccessSettingsUser(continuity, userId, authEpoch) {
  shellState.syncedAccessSettingsUserId = userId;
  const selectPromise = continuity
    .selectUser(userId)
    .then((record) => {
      if (authEpoch === shellState.accessSettingsAuthEpoch) {
        shellState.loadedAccessSettingsOpener?.replaceSavedSettings(record.settings);
      }
    })
    .finally(() => {
      if (shellState.accessSettingsSelectPromise === selectPromise) {
        shellState.accessSettingsSelectPromise = null;
      }
    });
  shellState.accessSettingsSelectPromise = selectPromise;
  return selectPromise;
}

/** @param {import("../../player/access-settings-view.js").AccessSettings} settings */
function renderAccessSettings(settings) {
  applyAccessSettings(settings);
  renderer.render(shellState.run);
  syncTrailCompass();
}

const createLoadedAccessSettingsContinuity = (
  /** @type {typeof import("../../player/access-settings-continuity.js")} */ {
    createAccessSettingsContinuity
  }
) =>
  createAccessSettingsContinuity({
    client: {
      getAccessSettings: () => playerController.getCloudAccessSettings(),
      saveAccessSettings: (settings, expectedRevision) =>
        playerController.saveCloudAccessSettings(settings, expectedRevision)
    },
    onApply: renderAccessSettings,
    onStatus: (message) => {
      if (message) {
        announce(message);
      }
    }
  });

const loadAccessSettingsContinuity = lazyShellView(
  () =>
    import("../../player/access-settings-continuity.js").then(
      createLoadedAccessSettingsContinuity
    ),
  () =>
    // @ts-expect-error Vite treats the query as a distinct retry chunk.
    import("../../player/access-settings-continuity.js?retry=1").then(
      createLoadedAccessSettingsContinuity
    ),
  "Explorer Access Settings sync"
);

const loadAccessSettingsOpener = lazyShellView(
  () => import("./access-settings-opener.js"),
  // @ts-expect-error Vite treats the query as a distinct retry chunk.
  () => import("./access-settings-opener.js?retry=1"),
  "Explorer Access Settings"
);

const createLoadedLifetimeView = (
  /** @type {typeof import("../../player/lifetime-view.js")} */ { createLifetimeView }
) => createLifetimeView({ onUnlock: openLifetimeCheckout });

const loadLifetimeView = lazyShellView(
  () => import("../../player/lifetime-view.js").then(createLoadedLifetimeView),
  // @ts-expect-error Vite treats the query as a distinct retry chunk.
  () => import("../../player/lifetime-view.js?retry=1").then(createLoadedLifetimeView),
  "Lifetime Membership"
);

/**
 * The view loads on first need. `close` and `setStatus` never import: a view
 * that never loaded has no dialog state to change.
 */
const lifetimeView = {
  /** @returns {Promise<boolean>} false when the import fails, so no Run starts */
  confirmLastFreeRun: () =>
    withLifetimeView(
      (view) => view.confirmLastFreeRun(),
      false,
      "; no Run was used"
    ),
  /**
   * @param {string} [message]
   * @param {"idle" | "success" | "error"} [state]
   * @returns {Promise<boolean>} false when the import fails
   */
  showMembership: (message, state) =>
    withLifetimeView((view) => {
      view.showMembership(message, state);
      return true;
    }, false),
  close: () => shellState.loadedLifetimeView?.close(),
  /**
   * @param {string} message
   * @param {"idle" | "loading" | "success" | "error"} [state]
   */
  setStatus: (message, state) => shellState.loadedLifetimeView?.setStatus(message, state)
};

/** @param {{ runId: string, seed: string, levelId: string, labyrinthNumber: number } & Record<string, unknown>} locator */
async function authorizeRunLocator(locator) {
  const resumingAdmittedRun = isAdmittedRunResume(
    shellState.activeRunLocator,
    locator
  );
  shellState.activeRunLocator = saveActiveRunLocator(
    /** @type {Parameters<typeof saveActiveRunLocator>[0]} */ ({
      ...locator,
      pending: !resumingAdmittedRun
    })
  );
  return canStartAnotherLabyrinth(locator, resumingAdmittedRun);
}

async function canOpenStartChoice() {
  if (
    !shellState.demoAccessPending ||
    !requiresDemoAccount(playerController.hasAuthenticatedUser())
  ) {
    shellState.demoAccessPending = false;
    return true;
  }
  const signedIn =
    playerController.hasAuthenticatedUser() ||
    await playerController.isAuthenticated();
  if (signedIn) {
    clearPendingGuestDemo();
    shellState.demoAccessPending = false;
    return true;
  }
  showDemoAccountGate();
  return false;
}

/** @returns {false} */
function reportRunAccessCheckFailed() {
  announce("Run access could not be checked. Try again.");
  showEvent("Run access could not be checked. Your Run was not consumed.");
  return false;
}

/**
 * @param {{ runId: string, seed: string, levelId: string, labyrinthNumber: number, questId?: string }} locator
 * @param {boolean} [resumingAdmittedRun]
 */
async function canStartAnotherLabyrinth(locator, resumingAdmittedRun = false) {
  const classPlayLoading = loadClassExpeditionPlay();
  if (classPlayLoading) {
    // Class Runs are Classroom-sponsored and never offline: every start and
    // resume rechecks Membership and assignment through the Grant request.
    const classPlay = await classPlayLoading;
    if (!classPlay) {
      announce("Run access could not be checked. Try again.");
      return false;
    }
    const verdict = await classPlay.authorize(locator);
    if (verdict !== null) {
      return verdict === true;
    }
    // Stale flag: no live Class Expedition — Personal admission continues.
  }
  let config;
  try {
    config = await playerController.getRunAccessConfig();
  } catch {
    const signedIn =
      playerController.hasAuthenticatedUser() ||
      await playerController.isAuthenticated();
    if (!signedIn) {
      return canOpenStartChoice();
    }
    return reportRunAccessCheckFailed();
  }
  const signedIn =
    playerController.hasAuthenticatedUser() ||
    await playerController.isAuthenticated();
  if (shellState.demoAccessPending && !signedIn && requiresDemoAccount(false)) {
    showDemoAccountGate();
    return false;
  }
  if (!signedIn) {
    if (!config.guestDemoEnforcementEnabled) {
      return canOpenStartChoice();
    }
    try {
      const access = await playerController.authorizeGuestRun(locator);
      if (access.allowed) {
        shellState.demoAccessPending = false;
        return true;
      }
      markGuestDemoComplete();
      shellState.demoAccessPending = true;
      showDemoAccountGate();
      return false;
    } catch {
      // A temporary server failure must not strand a child at the entrance.
      // The local gate remains the fail-open floor until the server recovers.
      return canOpenStartChoice();
    }
  }
  if (!config.enforcementEnabled) {
    return canOpenStartChoice();
  }
  if (shellState.demoAccessPending) {
    clearPendingGuestDemo();
    shellState.demoAccessPending = false;
  }
  try {
    const accessBeforeStart = await playerController.getRunAccess();
    if (
      !resumingAdmittedRun &&
      accessBeforeStart.state === "free" &&
      accessBeforeStart.freeRunsRemaining === 1 &&
      !(await lifetimeView.confirmLastFreeRun())
    ) {
      return false;
    }
    const access = await playerController.authorizeRun(locator);
    shellState.latestRunAccess = {
      freeRunsRemaining: Number(access.freeRunsRemaining ?? 0),
      state: String(access.state ?? "")
    };
    if (shellState.latestRunAccess.state === "free" && shellState.latestRunAccess.freeRunsRemaining <= 1) {
      // The last free Run confirms through the Lifetime view: import it while idle.
      (window.requestIdleCallback ?? setTimeout)(() =>
        import("../../player/lifetime-view.js").catch(() => {})
      );
    }
    if (access.allowed) {
      markGuestDemoComplete();
      void prepareOfflineContinuity(locator).catch(() => {});
      return true;
    }
    showRunAccessGate(access);
    return false;
  } catch {
    return reportRunAccessCheckFailed();
  }
}

/** @param {{ state: string, freeRunsRemaining: number }} access */
function showRunAccessGate(access) {
  if (access.state !== "membership-blocked") {
    closeDialogs(
      elements.levelDialog,
      elements.recordsDialog,
      elements.resultDialog
    );
    void lifetimeView.showMembership();
    announce(
      `No free Runs remain. Lifetime Membership is ${LIFETIME_PRICE_ONCE}. ${access.freeRunsRemaining} free Runs remaining.`
    );
    return;
  }
  elements.resultKicker.textContent = "Explorer access";
  elements.resultTitle.textContent = "Lifetime access needs attention.";
  elements.resultSummary.textContent =
    "This account's purchase was refunded or disputed. Your current Labyrinth is saved; ask a parent or guardian to contact support.";
  elements.resultAccessNote.hidden = true;
  clearResultCard();
  elements.replay.dataset.resultAction = "dismiss-access";
  elements.replay.textContent = "Close";
  elements.freshRun.hidden = true;
  closeDialogs(elements.levelDialog);
  openDialog(elements.resultDialog);
  announce("Lifetime access needs attention before a new Run can start.");
}

/**
 * @template T
 * @param {(view: NonNullable<typeof shellState.loadedLifetimeView>) => T | Promise<T>} use
 * @param {T} fallback
 * @param {string} [note] text after "Try again" when a Run is at stake
 * @returns {Promise<T>}
 */
async function withLifetimeView(use, fallback, note) {
  const view = await loadLifetimeView(note);
  if (!view) {
    return fallback;
  }
  shellState.loadedLifetimeView = view;
  return use(view);
}

async function openLifetimeCheckout() {
  if (shellState.pendingLifetimeSessionId) {
    await confirmLifetimeSession(shellState.pendingLifetimeSessionId);
    shellState.pendingLifetimeSessionId = "";
    removeCheckoutParameters(new URL(window.location.href));
    await resumeAfterUnlock();
    return;
  }
  const checkout = await playerController.createLifetimeCheckout();
  if (checkout.state === "lifetime_active") {
    lifetimeView.setStatus(
      "Lifetime access is already active. Resuming your saved Run.",
      "success"
    );
    await resumeAfterUnlock();
    return;
  }
  const checkoutUrl = String(checkout.checkoutUrl ?? "");
  let destination;
  try {
    destination = new URL(checkoutUrl);
  } catch {
    throw new Error("Checkout URL was invalid.");
  }
  if (
    destination.protocol !== "https:" ||
    destination.hostname !== "checkout.stripe.com"
  ) {
    throw new Error("Checkout URL was invalid.");
  }
  window.location.assign(destination.href);
}

async function resumeAfterUnlock() {
  shellState.lifetimeUnlockResumed = shellState.activeRunLocator !== null;
  lifetimeView.close();
  if (!shellState.lifetimeUnlockResumed) {
    return;
  }
  let started = false;
  try {
    started = await resumePendingRun();
  } finally {
    if (!started) {
      shellState.lifetimeUnlockResumed = false;
      // A refusal opens its own dialog. Otherwise reopen this one, so the
      // Explorer can try again or choose "Not now".
      if (!document.querySelector("dialog[open]")) {
        void lifetimeView.showMembership(
          "Your saved Run did not start. Try again.",
          "error"
        );
      }
    }
  }
}

async function resolveLifetimeReturn() {
  const url = new URL(window.location.href);
  const checkout = url.searchParams.get("checkout");
  if (!checkout) {
    // The owner pilot link: it reaches checkout while enforcement is off.
    if (url.searchParams.get("membership") !== "open") {
      return true;
    }
    url.searchParams.delete("membership");
    removeCheckoutParameters(url);
    enterRunOnLifetimeClose(lifetimeView.showMembership());
    return false;
  }
  const sessionId = url.searchParams.get("session_id");
  if (checkout === "canceled") {
    removeCheckoutParameters(url);
    enterRunOnLifetimeClose(
      lifetimeView.showMembership(
        "Checkout canceled. Nothing was charged. Your Run is still saved."
      )
    );
    return false;
  }
  if (
    checkout !== "success" ||
    !sessionId ||
    !/^cs_[A-Za-z0-9_]{6,255}$/.test(sessionId)
  ) {
    removeCheckoutParameters(url);
    enterRunOnLifetimeClose(
      lifetimeView.showMembership(
        "Checkout could not be confirmed. Your Run is still saved.",
        "error"
      )
    );
    return false;
  }
  try {
    shellState.pendingLifetimeSessionId = sessionId;
    await confirmLifetimeSession(sessionId);
    shellState.pendingLifetimeSessionId = "";
    removeCheckoutParameters(url);
    shellState.lifetimeReturnConfirmed = shellState.activeRunLocator !== null;
    return true;
  } catch {
    enterRunOnLifetimeClose(
      lifetimeView.showMembership(
        "Payment confirmation is taking longer than expected. Try again; your saved Run is safe.",
        "error"
      )
    );
    return false;
  }
}

/**
 * "Not now" on a Lifetime return falls through to the normal Run entry. A
 * close that already resumed the saved Run (Unlock with access active) starts
 * nothing more. The listener stays while a resume runs, so a failed resume
 * that reopens the dialog keeps "Not now" working. The close removes the
 * Checkout parameters and the pending Checkout Session, so neither the Run
 * entry nor a later Unlock retries a failed confirm.
 */
/** @param {Promise<boolean>} opened resolves false when the dialog could not load */
function enterRunOnLifetimeClose(opened) {
  const offerFirstLight = shellState.firstLightEntryPending;
  const enter = (/** @type {boolean} */ keepSession) => {
    // The close event is queued, so a dialog that reopened since then wins.
    if (shellState.lifetimeUnlockResumed || elements.lifetimeDialog.open) {
      return;
    }
    elements.lifetimeDialog.removeEventListener("close", enterOnClose);
    // A view that never loaded was not dismissed, so the next Unlock may retry the confirm.
    if (!keepSession) {
      shellState.pendingLifetimeSessionId = "";
      removeCheckoutParameters(new URL(window.location.href));
    }
    shellState.firstLightEntryPending = offerFirstLight;
    void accessAuthHooks.initializeRunEntry(keepSession);
  };
  const enterOnClose = () => enter(false);
  elements.lifetimeDialog.addEventListener("close", enterOnClose);
  // No dialog will open, so no close event will enter the Run.
  void opened.then((shown) => {
    if (!shown) {
      enter(true);
    }
  });
}

/** @param {string} sessionId */
async function confirmLifetimeSession(sessionId) {
  if (!(await playerController.isAuthenticated())) {
    throw new Error("Sign in is required.");
  }
  const confirmation =
    await playerController.confirmLifetimeCheckout(sessionId);
  if (
    confirmation.lifetime !== true ||
    confirmation.state !== "lifetime_active"
  ) {
    throw new Error("Payment was not verified.");
  }
}

/** @param {URL} url */
function removeCheckoutParameters(url) {
  url.searchParams.delete("checkout");
  url.searchParams.delete("session_id");
  window.history.replaceState(
    {},
    "",
    `${url.pathname}${url.search}${url.hash}`
  );
}

async function resumePendingRun() {
  if (!shellState.activeRunLocator) {
    shellState.lifetimeReturnConfirmed = false;
    return false;
  }
  shellState.lifetimeReturnConfirmed = true;
  try {
    return await startSharedRun(
      shellState.activeRunLocator.seed,
      shellState.activeRunLocator.levelId,
      shellState.activeRunLocator.labyrinthNumber,
      false,
      shellState.activeRunLocator.runId,
      rulesetIdentityFromLocator(shellState.activeRunLocator)
    );
  } finally {
    // A Campfire resume or a failed start returns before startRun reads the flag.
    shellState.lifetimeReturnConfirmed = false;
  }
}

function showDemoAccountGate() {
  // A gate without an end card on screen belongs to no finished Run, so a late sign-in restores no art.
  if (!elements.resultDialog.open) {
    shellState.runResultState = null;
  }
  elements.resultKicker.textContent = "Demo complete";
  elements.resultTitle.textContent = "Create an account for three free Runs.";
  elements.resultSummary.textContent =
    "You completed your Guest Run. Create an account to start three more Runs and continue your Quest.";
  clearResultCard();
  elements.replay.dataset.resultAction = "create-account";
  elements.replay.textContent = "Create account for three Runs";
  elements.freshRun.hidden = true;
  closeDialogs(elements.levelDialog, elements.recordsDialog);
  openDialog(elements.resultDialog);
  announce("Your Guest Run is complete. Create an account for three free Runs.");
}

async function requestDemoAccount() {
  const restoreDemoGate = elements.resultDialog.open;
  if (restoreDemoGate) {
    elements.resultDialog.close();
  }
  if (await playerController.openAccountCreation()) {
    return;
  }
  elements.resultSummary.textContent =
    "Account creation is unavailable right now. Try again later to continue your Quest.";
  clearResultCard();
  if (restoreDemoGate && !elements.resultDialog.open) {
    elements.resultDialog.showModal();
  }
  announce("Account creation is unavailable right now.");
  showEvent("Account creation is unavailable right now.");
}

/** @param {boolean} signedIn */
function syncDemoAccountAction(signedIn) {
  if (shellState.activeDaily) {
    return;
  }
  if (!signedIn) {
    shellState.demoAccessPending = shellState.demoAccessPending || requiresDemoAccount(false);
    return;
  }
  if (elements.replay.dataset.resultAction !== "create-account") {
    return;
  }
  shellState.demoAccessPending = false;
  if (shellState.runResultState) {
    elements.resultDialog.dataset.resultState = shellState.runResultState;
  }
  const questComplete = shellState.questProgress.complete;
  elements.resultSummary.textContent = questComplete
    ? "Your account is ready. Begin a new Quest whenever you are ready."
    : "Your account is ready. Continue your Quest.";
  elements.replay.dataset.resultAction = questComplete ? "new-quest" : "continue";
  elements.replay.textContent = questComplete ? "New Quest" : "Continue Quest";
  elements.freshRun.hidden = questComplete;
}

/** @param {boolean} signedIn */
function handleAuthenticationChange(signedIn) {
  syncDemoAccountAction(signedIn);
  if (!signedIn) {
    clearPlaySeed();
  }
  if (elements.dailyDialog.open) {
    shellState.loadedDailyShell?.renderDailyBoardNote();
  }
  const userId = signedIn ? playerController.getAuthenticatedUserId() : null;
  if (!signedIn || userId !== shellState.previousAuthUserId) {
    shellState.deferredCloudQuest = null;
    shellState.questSyncAuthEpoch += 1;
    shellState.pendingQuestSyncEvent = null;
  }
  shellState.previousAuthUserId = userId;
  if (playerController.auth() && hasRunReplayOwnerMismatch(userId)) {
    void clearActiveRunRecoveryForIdentityChange().catch(() => {});
  }
  shellState.runRecords = loadRunRecords(undefined, userId);
  shellState.bestEscapeRecord = bestEscape(shellState.runRecords);
  if (elements.recordsDialog.open) {
    void accessAuthHooks.renderRunRecords();
  }
  const authEpoch = ++shellState.accessSettingsAuthEpoch;
  if (signedIn || shellState.loadedAccessSettingsContinuity) {
    void loadAccessSettingsContinuity().then((continuity) => {
      if (!continuity || authEpoch !== shellState.accessSettingsAuthEpoch) {
        return;
      }
      shellState.loadedAccessSettingsContinuity = continuity;
      return selectAccessSettingsUser(continuity, userId ?? "", authEpoch);
    });
  } else {
    shellState.syncedAccessSettingsUserId = "";
    const local = loadAccessSettings();
    renderAccessSettings(local);
    shellState.loadedAccessSettingsOpener?.replaceSavedSettings(local);
  }
  void loadQuestContinuityController().then((controller) => {
    if (!controller) {
      return false;
    }
    controller.setAuthenticated(userId);
    return userId ? controller.retry(loadQuestProgress()) : false;
  });
  void renderOfflineContinuityFromDevice();
}

function initAccessAuthListeners() {
  elements.settingsButton.addEventListener("click", async () => {
    const opener = await loadAccessSettingsOpener();
    shellState.loadedAccessSettingsOpener = opener ?? shellState.loadedAccessSettingsOpener;
    await opener?.openAccessSettings(
      {
        getRun: () => readRequired("run"),
        togglePause,
        announce,
        onApply: renderAccessSettings,
        onSave: async (
          /** @type {import("../../player/access-settings-view.js").AccessSettings} */ settings
        ) => {
          const continuity = await loadAccessSettingsContinuity();
          if (!continuity) {
            return {
              close: false,
              message: "Settings sync is unavailable. Try again."
            };
          }
          shellState.loadedAccessSettingsContinuity = continuity;
          while (shellState.accessSettingsSelectPromise) {
            await shellState.accessSettingsSelectPromise;
          }
          const userId = playerController.auth()
            ? playerController.getAuthenticatedUserId() ?? ""
            : "";
          if (userId && shellState.syncedAccessSettingsUserId !== userId) {
            await selectAccessSettingsUser(continuity, userId);
          }
          while (shellState.accessSettingsSelectPromise) {
            await shellState.accessSettingsSelectPromise;
          }
          return continuity.save(settings);
        }
      },
      elements.settingsButton
    );
  });
}

export {
  authorizeRunLocator,
  canOpenStartChoice,
  canStartAnotherLabyrinth,
  confirmLifetimeSession,
  enterRunOnLifetimeClose,
  handleAuthenticationChange,
  initAccessAuthListeners,
  lifetimeView,
  loadAccessSettingsContinuity,
  openLifetimeCheckout,
  removeCheckoutParameters,
  renderAccessSettings,
  reportRunAccessCheckFailed,
  requestDemoAccount,
  resolveLifetimeReturn,
  resumeAfterUnlock,
  resumePendingRun,
  selectAccessSettingsUser,
  setAccessAuthHooks,
  showDemoAccountGate,
  showRunAccessGate,
  syncDemoAccountAction,
  withLifetimeView
};
