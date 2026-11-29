import { clearActiveRunLocator } from "../active-run-locator.js";
import { scrubOfflineState } from "../offline-local-scrub.js";
import { rememberQuestion, saveQuestProgress } from "../quest-progress.js";
import { normalizeRunRuleset } from "../run-ruleset.js";
import { loadRunRecords, scrubRunReplays } from "../storage.js";
import { playAudio } from "./audio.js";
import { canvas, elements } from "./elements.js";
import { bestEscape, rulesetIdentityFromLocator } from "./helpers.js";
import { readRequired, shellState } from "./state.js";

/** @typedef {Parameters<typeof import("../game-session.js").applyAction>[1]} GameAction */
/** @typedef {Parameters<typeof import("./run-loop.js").startRun>[0]} RunLocator */

/**
 * @type {{
 *   playerController: ReturnType<typeof import("../../player/player-controller.js").createPlayerController>,
 *   announce: (message: string) => void,
 *   showEvent: (message: string) => void,
 *   updateInterface: () => void,
 *   transition: (action: GameAction) => void,
 *   syncChallengeDialog: () => void,
 *   loadChallengeQuestion: () => Promise<void>,
 *   startFreshRun: (replaceRunIdentity?: boolean) => Promise<boolean>,
 *   currentLearningDeckOption: () => { label: string },
 *   renderRunRecords: () => Promise<boolean>,
 *   now: () => number
 * }}
 */
const offlineDeps = {
  playerController: /** @type {any} */ (null),
  announce: () => {},
  showEvent: () => {},
  updateInterface: () => {},
  transition: () => {},
  syncChallengeDialog: () => {},
  loadChallengeQuestion: async () => {},
  startFreshRun: async () => false,
  currentLearningDeckOption: () => ({ label: "" }),
  renderRunRecords: async () => false,
  now: () => 0
};

/** @param {typeof offlineDeps} deps */
function bindOfflineDeps(deps) {
  Object.assign(offlineDeps, deps);
}

async function loadActiveRunRecoveryModule() {
  if (!shellState.activeRunRecoveryModulePromise) {
    shellState.activeRunRecoveryModulePromise = import(
      "../active-run-recovery.js"
    ).catch(() => null);
  }
  const module = await shellState.activeRunRecoveryModulePromise;
  if (module && !shellState.activeRunRecoveryController) {
    shellState.activeRunRecoveryController =
      module.createActiveRunRecoveryController();
  }
  return module;
}

function syncTrailCompass() {
  shellState.trailCompassActive =
    document.documentElement.dataset.accessCompass === "trail";
  const modeLabel = document.getElementById("trail-compass-mode");
  if (modeLabel) {
    modeLabel.textContent =
      document.documentElement.dataset.accessQuiet === "on"
        ? "Quiet Expedition"
        : "Trail Compass";
  }
  if (!shellState.trailCompassActive) {
    shellState.trailCompassController?.hide();
    return;
  }
  shellState.trailCompassController?.show();
  shellState.trailCompassPromise ??= import("../trail-compass.js")
    .then((module) => {
      if (!shellState.trailCompassActive) {
        shellState.trailCompassPromise = undefined;
        return null;
      }
      shellState.trailCompassController = module.createTrailCompass({
        getRun: () => readRequired("run"),
        announce: (message) => offlineDeps.announce(message),
        playCue: playAudio
      });
      return shellState.trailCompassController;
    })
    .catch(() => {
      shellState.trailCompassPromise = undefined;
      return null;
    });
}

function loadClassExpeditionPlay() {
  try {
    if (
      localStorage.getItem("echo-maze:cx-on:v1") !== "true"
    ) {
      return null;
    }
  } catch {
    return null;
  }
  shellState.classExpeditionPlayPromise ??= import(
    "../../classroom/class-expedition-play.js"
  )
    .then((module) =>
      module.createClassExpeditionPlay({
        playerController: offlineDeps.playerController,
        announce: (message) => offlineDeps.announce(message),
        onFailClose: async () => {
          // Stop the assigned Run and delete only its local recovery.
          // Personal Run Replays are unrelated memories and stay.
          shellState.activeRunLocator = null;
          clearActiveRunLocator();
          await loadActiveRunRecoveryModule();
          if (shellState.activeRunRecoveryController?.clear().status[0] !== "c") {
            reportActiveRunRecoveryScrubFailed();
          }
        }
      })
    )
    .catch(() => {
      // A failed chunk load must not be cached forever: the next start
      // retries instead of stranding Class Play behind one bad fetch.
      shellState.classExpeditionPlayPromise = undefined;
      return null;
    });
  return shellState.classExpeditionPlayPromise;
}

/**
 * @param {boolean} [force]
 * @param {string} [prefix] The action status to speak in the same call.
 */
function reportActiveRunRecoveryUnavailable(force = false, prefix = "") {
  if (shellState.activeRunRecoveryUnavailableReported && !force) {
    return;
  }
  shellState.activeRunRecoveryUnavailableReported = true;
  const message =
    "Campfire Resume is unavailable for this Run. Current-tab play continues.";
  offlineDeps.announce(`${prefix} ${message}`.trim());
  offlineDeps.showEvent(message);
}

function reportActiveRunRecoveryScrubFailed() {
  const message =
    "This device could not erase the old Quest checkpoint. Clear this site's data before another player uses this device.";
  offlineDeps.announce(message);
  offlineDeps.showEvent(message);
}

/** @param {RunLocator} locator */
async function beginActiveRunRecovery(locator) {
  const module = await loadActiveRunRecoveryModule();
  shellState.activeRunRecoveryUnavailableReported = false;
  if (!module || !shellState.activeRunRecoveryController) {
    reportActiveRunRecoveryUnavailable();
    return;
  }
  const recovery = shellState.activeRunRecoveryController.begin(locator, {
    clearStored: true
  });
  if (recovery.status === "unavailable") {
    reportActiveRunRecoveryUnavailable();
  }
}

/** @param {RunLocator} locator */
async function loadRecoveredRun(locator) {
  const module = await loadActiveRunRecoveryModule();
  if (!module || !shellState.activeRunRecoveryController) {
    reportActiveRunRecoveryUnavailable();
    return null;
  }
  const recovery = shellState.activeRunRecoveryController.load(locator);
  if (recovery.status === "recovered" && recovery.run) {
    shellState.activeRunRecoveryUnavailableReported = false;
    return recovery.run;
  }
  if (
    recovery.status === "invalid" ||
    recovery.status === "unavailable"
  ) {
    reportActiveRunRecoveryUnavailable();
  }
  const nextRecovery = shellState.activeRunRecoveryController.begin(locator, {
    clearStored: true
  });
  if (nextRecovery.status === "unavailable") {
    reportActiveRunRecoveryUnavailable();
  }
  return null;
}

async function openCampfireResume() {
  const module = await loadActiveRunRecoveryModule();
  if (!module) {
    reportActiveRunRecoveryUnavailable();
    return;
  }
  shellState.campfireResumeView ??= module.createCampfireResumeView({
    onContinue: () => {
      shellState.lastTick = offlineDeps.now();
      if (shellState.run.status === "paused") {
        offlineDeps.transition({ type: "pause" });
        canvas.focus({ preventScroll: true });
      } else {
        shellState.hintVisible = Boolean(shellState.run.challenge?.hintRevealed);
        offlineDeps.syncChallengeDialog();
      }
      offlineDeps.announce("Campfire checkpoint continued.");
      offlineDeps.showEvent("Campfire checkpoint continued.");
    },
    onRestart: async () => {
      const cleared = shellState.activeRunRecoveryController?.clear();
      if (cleared?.status === "unavailable") {
        reportActiveRunRecoveryUnavailable();
      }
      await offlineDeps.startFreshRun(true);
      if (shellState.activeRunRecoveryUnavailableReported) {
        reportActiveRunRecoveryUnavailable(true);
      }
    }
  });
  shellState.campfireResumeView.show(shellState.run, {
    levelName: shellState.currentLevel.name,
    learningDeckName: offlineDeps.currentLearningDeckOption().label,
    labyrinthNumber: shellState.currentLabyrinthNumber
  });
}

/**
 * Reads what this device already knows about offline continuity and shows it.
 * Both answers come from local state on purpose: the label has to appear the
 * moment the Run Record does, before any reconnect, and the offer has to
 * survive having no network at all.
 */
function renderOfflineContinuityFromDevice() {
  void loadOfflineContinuityBridge()
    .then((bridge) => bridge.boot())
    .catch(() => {});
}

function loadOfflineContinuityBridge() {
  shellState.offlineContinuityBridgePromise ??= import(
    "../offline-continuity-bridge.js"
  )
    .then(({ createOfflineContinuityBridge }) =>
      createOfflineContinuityBridge(
        offlineDeps.playerController,
        elements.challengeSource,
        () =>
          shellState.activeRunLocator
            ? { ...shellState.activeRunLocator, questId: readRequired("questProgress").questId }
            : null,
        () => readRequired("run"),
        () => shellState.activeFirstLight,
        () => shellState.activeDaily !== null,
        () => navigator.onLine,
        (message) => offlineDeps.announce(message),
        (message) => offlineDeps.showEvent(message),
        () => offlineDeps.updateInterface(),
        (action) => offlineDeps.transition(action),
        () => shellState.campfireResumeView?.close(),
        () => {
          if (elements.resultDialog.open) {
            elements.resultDialog.close();
          }
        },
        () => offlineDeps.loadChallengeQuestion(),
        (question, ordinal, key) => {
          if (
            shellState.run.status !== "challenge" ||
            !shellState.run.challenge ||
            shellState.questionRequestKey !== key
          ) {
            return;
          }
          shellState.questProgress = saveQuestProgress(
            rememberQuestion(shellState.questProgress, question.id, ordinal)
          );
          offlineDeps.transition({ type: "provide-question", question });
        },
        () => canvas.focus({ preventScroll: true }),
        (active) => {
          if (active) {
            shellState.questionRequestKey = "";
          }
          shellState.offlineContinuityActive = active;
        },
        clearOfflineActiveRun
      )
    )
    .catch((error) => {
      shellState.offlineContinuityBridgePromise = null;
      throw error;
    });
  return shellState.offlineContinuityBridgePromise;
}

/**
 * Personal admission is the only point at which the app may prepare Offline
 * Continuity. The client verifies the server response before asking the
 * worker to pin anything; a failed preparation never blocks the online Run.
 *
 * @param {{ runId: string, seed: string, levelId: string, labyrinthNumber: number, atlasRegionId?: string, rulesetRevision?: string, questId?: string }} locator
 */
function prepareOfflineContinuity(locator) {
  // The Run that startRun creates from this locator plays this revision.
  const rulesetRevision = normalizeRunRuleset(
    rulesetIdentityFromLocator(locator),
    locator.labyrinthNumber
  )?.revision;
  if (!rulesetRevision) return Promise.resolve(false);
  return loadOfflineContinuityBridge().then((bridge) =>
    bridge.prepare({
      ...locator,
      rulesetRevision,
      questId:
        typeof locator.questId === "string"
          ? locator.questId
          : shellState.questProgress.questId
    })
  );
}

function clearOfflineActiveRun() {
  shellState.activeRunLocator = null;
  clearActiveRunLocator();
}

function clearActiveRunRecoveryForIdentityChange() {
  scrubOfflineState();
  return loadOfflineContinuityBridge().then((bridge) =>
    bridge.clearState({
      scrub: scrubRunReplays,
      refresh: () => {
        shellState.runRecords = loadRunRecords();
        shellState.bestEscapeRecord = bestEscape(shellState.runRecords);
        if (elements.recordsDialog.open) {
          void offlineDeps.renderRunRecords();
        }
      },
      recovery: shellState.activeRunRecoveryController,
      report: reportActiveRunRecoveryScrubFailed,
      setActive: (active) => {
        shellState.offlineContinuityActive = active;
      },
      announce: (message) => offlineDeps.announce(message),
      showEvent: (message) => offlineDeps.showEvent(message)
    })
  );
}

export {
  beginActiveRunRecovery,
  bindOfflineDeps,
  clearActiveRunRecoveryForIdentityChange,
  clearOfflineActiveRun,
  loadActiveRunRecoveryModule,
  loadClassExpeditionPlay,
  loadOfflineContinuityBridge,
  loadRecoveredRun,
  openCampfireResume,
  prepareOfflineContinuity,
  renderOfflineContinuityFromDevice,
  reportActiveRunRecoveryScrubFailed,
  reportActiveRunRecoveryUnavailable,
  syncTrailCompass
};
