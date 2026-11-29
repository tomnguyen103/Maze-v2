import {
  getLabyrinthConfig,
  getQuestLevel,
  QUEST_LABYRINTH_COUNT
} from "../../questions/quest-levels.js";
import {
  clearActiveRunLocator,
  mustRestartOnCurrentRuleset,
  saveActiveRunLocator
} from "../active-run-locator.js";
import {
  clearPendingGuestDemo,
  markGuestDemoComplete,
  markGuestDemoPendingAuthentication
} from "../demo-access.js";
import { markFirstLightSeen } from "../first-light.js";
import { applyAction, createRun } from "../game-session.js";
import { createMotionPlayer } from "../motion-player.js";
import {
  getQuestContentPackId,
  getQuestIIStorylet,
  getQuestIIStoryletLogEntry,
  isQuestIIStoryletTriggered,
  QUEST_II_CONTENT_PACK_ID
} from "../quest-content.js";
import { advanceQuest, rememberMap, saveQuestProgress } from "../quest-progress.js";
import { createRunAccessId, withRunAccessId } from "../run-access.js";
import { createRunActionLog, tryAppendRunAction } from "../run-action-log.js";
import {
  currentRunRuleset,
  getClassicRunRuleset,
  getQuestRunRuleset,
  normalizeRunRuleset
} from "../run-ruleset.js";
import { saveRunRecord } from "../storage.js";
import { summarizeWardenMode } from "../warden-mode.js";
import { activeRegionTheme, loadRegionTheme, playEventSound } from "./audio.js";
import { ensureDailyShell } from "./daily.js";
import { canvas, elements } from "./elements.js";
import {
  bestEscape,
  createSeed,
  echoesRemain,
  formatTime,
  labyrinthFingerprint,
  rulesetIdentityFromLocator,
  wardenModeLabel
} from "./helpers.js";
import {
  beginActiveRunRecovery,
  loadClassExpeditionPlay,
  loadRecoveredRun,
  openCampfireResume,
  reportActiveRunRecoveryUnavailable
} from "./offline.js";
import { readRequired, shellState } from "./state.js";

/** @typedef {"up" | "right" | "down" | "left"} Direction */
/** @typedef {ReturnType<typeof import("./run-finish-shell.js").createRunFinishShell>} RunFinishShell */

/**
 * @type {{
 *   playerController: ReturnType<typeof import("../../player/player-controller.js").createPlayerController>,
 *   addStory: (message: string, kind: string) => void,
 *   announce: (message: string) => void,
 *   applyPendingDeferredCloudQuest: () => Promise<void>,
 *   authorizeRunLocator: (locator: Parameters<typeof startRun>[0]) => Promise<boolean>,
 *   closeDialogs: (...dialogs: HTMLDialogElement[]) => void,
 *   hideSkipWarning: () => void,
 *   loadQuestContinuityController: (loadKind?: "initial" | "new-quest" | "terminal" | "online") => Promise<import("./state.js").QuestContinuityController | null>,
 *   loadRunFinishShell: () => Promise<RunFinishShell | null>,
 *   saveNextBoundaryLocator: () => void,
 *   showEvent: (message: string) => void,
 *   syncChallengeDialog: () => void,
 *   syncDemoAccountAction: (signedIn: boolean) => void,
 *   updateInterface: () => void,
 *   now: () => number
 * }}
 */
const runLoopDeps = {
  playerController: /** @type {any} */ (null),
  addStory: () => {},
  announce: () => {},
  applyPendingDeferredCloudQuest: async () => {},
  authorizeRunLocator: async () => false,
  closeDialogs: () => {},
  hideSkipWarning: () => {},
  loadQuestContinuityController: async () => null,
  loadRunFinishShell: async () => null,
  saveNextBoundaryLocator: () => {},
  showEvent: () => {},
  syncChallengeDialog: () => {},
  syncDemoAccountAction: () => {},
  updateInterface: () => {},
  now: () => 0
};

/** @param {typeof runLoopDeps} deps */
function bindRunLoopDeps(deps) {
  Object.assign(runLoopDeps, deps);
}

/** @param {number} labyrinthNumber @returns {ReturnType<typeof getQuestIIStorylet> | null} */
function questIIStoryletFor(labyrinthNumber) {
  try {
    return getQuestIIStorylet(labyrinthNumber);
  } catch {
    return null;
  }
}

/**
 * @param {{
 *   version: 2 | 3,
 *   runId: string,
 *   pending: boolean,
 *   seed: string,
 *   levelId: string,
 *   labyrinthNumber: number,
 *   atlasRegionId?: string,
 *   rulesetRevision?: string,
 *   questId?: string
 * }} locator
 * @param {import("./daily-shell.js").DailyContract | null} [daily]
 * @param {ReturnType<typeof createRun> | null} [recoveredRun]
 */
async function startRun(locator, daily = null, recoveredRun = null) {
  if (!daily) {
    await loadRegionTheme();
  }
  shellState.activeFirstLight = false;
  shellState.offlineContinuityActive = false;
  shellState.activeDaily = daily;
  shellState.runResultState = null;
  shellState.loadedDailyShell?.resetQuestionIndex();
  document.body.dataset.runMode = daily ? "daily" : "quest";
  shellState.completedQuestIdle = false;
  shellState.currentLevel = getQuestLevel(locator.levelId);
  shellState.currentLabyrinthNumber = locator.labyrinthNumber;
  const ruleset = daily
    ? getClassicRunRuleset(shellState.currentLabyrinthNumber)
    : normalizeRunRuleset(
        rulesetIdentityFromLocator(locator),
        shellState.currentLabyrinthNumber
      );
  if (!ruleset) {
    throw new Error("Run ruleset identity is invalid.");
  }
  shellState.run =
    recoveredRun ??
    createRun(
      locator.seed,
      {
        ...getLabyrinthConfig(shellState.currentLevel.id, shellState.currentLabyrinthNumber),
        ruleset
      }
    );
  shellState.runActionLog = createRunActionLog();
  shellState.runActionLogOverflowed = false;
  shellState.pendingRunReplay = null;
  if (!daily && !recoveredRun) {
    const fingerprint = labyrinthFingerprint(shellState.run);
    if (!shellState.questProgress.usedMapFingerprints.includes(fingerprint)) {
      shellState.questProgress = saveQuestProgress(rememberMap(shellState.questProgress, fingerprint));
    }
    shellState.activeRunLocator = saveActiveRunLocator({
      ...locator,
      pending: false
    });
  }
  shellState.lastTick = runLoopDeps.now();
  shellState.questionRequestKey = "";
  shellState.runFinished = false;
  shellState.terminalOutcomePromise = null;
  shellState.terminalOutcomeRemoved = false;
  shellState.storyEntries = [];
  runLoopDeps.hideSkipWarning();
  runLoopDeps.addStory(
    recoveredRun
      ? `Campfire checkpoint found in Labyrinth ${shellState.currentLabyrinthNumber}. The Run is paused until you choose.`
      : daily
      ? `${daily.date} UTC Daily begins. Recover every Echo; your Quest stays unchanged.`
      : `Labyrinth ${shellState.currentLabyrinthNumber} of ${QUEST_LABYRINTH_COUNT} begins. Recover every Echo.`,
    "start"
  );
  const questIIStorylet =
    !daily &&
    getQuestContentPackId(shellState.questProgress.questId) === QUEST_II_CONTENT_PACK_ID
      ? questIIStoryletFor(shellState.currentLabyrinthNumber)
      : null;
  if (questIIStorylet?.eventKind === "region-arrival") {
    runLoopDeps.addStory(getQuestIIStoryletLogEntry(shellState.currentLabyrinthNumber), "region");
  }
  runLoopDeps.closeDialogs(
    elements.resultDialog,
    elements.recordsDialog,
    elements.challengeDialog,
    elements.dailyDialog
  );
  shellState.loadedDailyShell?.clearDialogState();
  runLoopDeps.updateInterface();
  if (recoveredRun) {
    runLoopDeps.announce("Campfire checkpoint found. Choose Continue Run or Restart Run.");
    runLoopDeps.showEvent("Campfire checkpoint found. The Run remains paused.");
    return;
  }
  canvas.focus({ preventScroll: true });
  runLoopDeps.announce(
    daily
      ? `Today’s shared Labyrinth for ${daily.date} UTC. ${echoesRemain(shellState.run.echoes.length)}`
      : `${shellState.currentLevel.name}, Labyrinth ${shellState.currentLabyrinthNumber} of ${QUEST_LABYRINTH_COUNT}. ${echoesRemain(shellState.run.echoes.length)}`
  );
  runLoopDeps.showEvent(
    daily
      ? "Today’s Daily is ready. Find the Echoes."
      : `Labyrinth ${shellState.currentLabyrinthNumber} ready. Find the Echoes.`
  );
  if (shellState.lifetimeReturnConfirmed) {
    shellState.lifetimeReturnConfirmed = false;
    runLoopDeps.announce("Lifetime access unlocked. Your saved Run is ready.");
    runLoopDeps.showEvent("Lifetime access unlocked. Your saved Run is ready.");
  }
  if (!daily && shellState.activeRunRecoveryUnavailableReported) {
    reportActiveRunRecoveryUnavailable(true);
  }
}

/** @param {boolean} [replaceRunIdentity] */
async function startFreshRun(replaceRunIdentity = false) {
  await runLoopDeps.applyPendingDeferredCloudQuest();
  const levelId = shellState.questProgress.levelId;
  const labyrinthNumber = shellState.questProgress.labyrinthNumber;
  let locator;
  if (
    shellState.activeRunLocator?.levelId === levelId &&
    shellState.activeRunLocator.labyrinthNumber === labyrinthNumber
  ) {
    const storedRuleset = normalizeRunRuleset(
      rulesetIdentityFromLocator(shellState.activeRunLocator),
      labyrinthNumber
    );
    const ruleset = storedRuleset && currentRunRuleset(storedRuleset);
    // A legacy revision can trap the Explorer (ADR 0053), so Restart and
    // Retry rebuild the same seed on the current revision.
    const upgrade = Boolean(
      storedRuleset && ruleset && ruleset.revision !== storedRuleset.revision
    );
    locator = {
      ...withRunAccessId(
        replaceRunIdentity || upgrade
          ? {
              ...shellState.activeRunLocator,
              version: 3,
              runId: createRunAccessId(),
              pending: false,
              ...(upgrade && ruleset
                ? {
                    atlasRegionId: ruleset.atlasRegionId,
                    rulesetRevision: ruleset.revision
                  }
                : {})
            }
          : shellState.activeRunLocator
      ),
      questId: readRequired("questProgress").questId
    };
  } else {
    locator = {
      ...createFreshLocator(levelId, labyrinthNumber),
      questId: readRequired("questProgress").questId
    };
  }
  if (!(await runLoopDeps.authorizeRunLocator(locator))) {
    return false;
  }
  await beginActiveRunRecovery(locator);
  await startRun(locator);
  return true;
}

/**
 * @param {string} seed
 * @param {string} levelId
 * @param {number} labyrinthNumber
 * @param {boolean} [showAdjustedNotice]
 * @param {string} [runId]
 * @param {{ atlasRegionId?: string, revision?: string } | null} [rulesetIdentity]
 */
async function startSharedRun(
  seed,
  levelId,
  labyrinthNumber,
  showAdjustedNotice = false,
  runId,
  rulesetIdentity
) {
  const canRecover =
    typeof runId === "string" &&
    (shellState.activeRunLocator?.version === 2 || shellState.activeRunLocator?.version === 3) &&
    shellState.activeRunLocator.pending === false &&
    shellState.activeRunLocator.runId === runId;
  const ruleset = normalizeRunRuleset(rulesetIdentity, labyrinthNumber);
  if (!ruleset) {
    throw new Error("Run ruleset identity is invalid.");
  }
  const locator = {
    ...withRunAccessId({
      version: 3,
      ...(runId ? { runId } : {}),
      pending: false,
      seed,
      levelId,
      labyrinthNumber,
      atlasRegionId: ruleset.atlasRegionId,
      rulesetRevision: ruleset.revision
    }),
    questId: readRequired("questProgress").questId
  };
  // A share link without the player's own run ID keeps its legacy revision.
  const ownRun =
    typeof runId === "string" &&
    shellState.activeRunLocator?.runId === runId &&
    shellState.activeRunLocator.seed === seed &&
    shellState.activeRunLocator.levelId === levelId &&
    shellState.activeRunLocator.labyrinthNumber === labyrinthNumber;
  const legacyOwnRun =
    ownRun && currentRunRuleset(ruleset).revision !== ruleset.revision;
  // A legacy Run decides the restart before admission, so one restart
  // admits only the replacement run ID. Other Runs admit before recovery.
  if (!legacyOwnRun && !(await runLoopDeps.authorizeRunLocator(locator))) {
    return false;
  }
  const recoveredRun = canRecover
    ? await loadRecoveredRun(locator)
    : null;
  if (legacyOwnRun && mustRestartOnCurrentRuleset(ruleset, recoveredRun)) {
    const savedLocator = shellState.activeRunLocator;
    if (await startFreshRun(true)) {
      // The v1 share URL would reject the v2 locator on the next reload.
      window.history.replaceState({}, "", "/play");
      const notice =
        "This saved Run used an older Windway layout that could trap the Explorer. A fresh Run started.";
      runLoopDeps.announce(notice);
      runLoopDeps.showEvent(notice);
      if (shellState.activeRunRecoveryUnavailableReported) {
        reportActiveRunRecoveryUnavailable(true);
      }
      return true;
    }
    // A refused replacement keeps the admitted legacy Run and its checkpoint.
    if (!savedLocator || !canRecover) return false;
    shellState.activeRunLocator = saveActiveRunLocator(savedLocator);
  }
  if (legacyOwnRun && !(await runLoopDeps.authorizeRunLocator(locator))) {
    return false;
  }
  if (!canRecover) {
    await beginActiveRunRecovery(locator);
  }
  await startRun(locator, null, recoveredRun);
  if (recoveredRun) {
    await openCampfireResume();
  }
  if (showAdjustedNotice) {
    runLoopDeps.announce("This share link was adjusted to a safe Labyrinth.");
    runLoopDeps.showEvent("This share link was adjusted to a safe Labyrinth.");
  }
  if (shellState.echoPostcardRequest) {
    runLoopDeps.announce(
      "Echo Postcard opened. This is normal play from a seed-only invitation."
    );
    runLoopDeps.showEvent(
      "Echo Postcard opened. No Explorer identity, result, or route was shared."
    );
  }
  if (shellState.activeRunRecoveryUnavailableReported) {
    reportActiveRunRecoveryUnavailable(true);
  }
  return true;
}

/** @param {string} levelId @param {number} labyrinthNumber */
function createFreshLocator(levelId, labyrinthNumber) {
  const level = getQuestLevel(levelId);
  const ruleset = getQuestRunRuleset(labyrinthNumber);
  const config = {
    ...getLabyrinthConfig(levelId, labyrinthNumber),
    ruleset
  };
  const usedFingerprints = new Set([
    ...shellState.questProgress.usedMapFingerprints,
    labyrinthFingerprint(shellState.run)
  ]);
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const seed = createSeed();
    if (seed === shellState.run.seed) {
      continue;
    }
    const candidate = createRun(seed, config);
    if (!usedFingerprints.has(labyrinthFingerprint(candidate))) {
      return withRunAccessId({
        version: 3,
        runId: createRunAccessId(),
        pending: false,
        seed: candidate.seed,
        levelId: level.id,
        labyrinthNumber,
        atlasRegionId: ruleset.atlasRegionId,
        rulesetRevision: ruleset.revision,
        questId: readRequired("questProgress").questId
      });
    }
  }

  for (let attempt = 0; attempt < 100; attempt += 1) {
    const fallbackSeed = `EMBER-${17 + attempt}`;
    const candidate = createRun(fallbackSeed, config);
    if (!usedFingerprints.has(labyrinthFingerprint(candidate))) {
      return withRunAccessId({
        version: 3,
        runId: createRunAccessId(),
        pending: false,
        seed: candidate.seed,
        levelId: level.id,
        labyrinthNumber,
        atlasRegionId: ruleset.atlasRegionId,
        rulesetRevision: ruleset.revision,
        questId: readRequired("questProgress").questId
      });
    }
  }

  throw new Error("Could not create a fresh Labyrinth for this Quest.");
}

/** @param {Direction | undefined} direction */
function move(direction) {
  if (
    isDemoBlocked() ||
    shellState.completedQuestIdle ||
    !direction ||
    shellState.run.status !== "active"
  ) {
    return;
  }
  transition({ type: "move", direction });
}

/** @param {{ viaKeyboard?: boolean }} [options] */
function usePulse({ viaKeyboard = false } = {}) {
  if (
    shellState.activeFirstLight ||
    isDemoBlocked() ||
    shellState.completedQuestIdle ||
    shellState.run.status !== "active"
  ) {
    return;
  }
  // The engine holds a Pulse until pulseExpiresAt clears, so a second one only wastes a charge.
  if (shellState.run.pulseExpiresAt !== null) {
    if (viaKeyboard) {
      runLoopDeps.announce("The Pulse is still active.");
    }
    return;
  }
  transition({ type: "pulse" });
}

function ringBell() {
  if (
    shellState.activeFirstLight ||
    isDemoBlocked() ||
    shellState.completedQuestIdle ||
    shellState.run.status !== "active"
  ) {
    return;
  }
  const shouldRestoreFocus = document.activeElement === elements.bell;
  transition({ type: "ring-bell" });
  if (shouldRestoreFocus && shellState.run.status === "active") {
    canvas.focus();
  }
}

function togglePause() {
  if (shellState.runFinished && !elements.resultDialog.open) {
    if (!shellState.terminalPresentationPending) {
      void finishRun();
    }
    return;
  }
  if (
    isDemoBlocked() ||
    shellState.completedQuestIdle ||
    !shellState.activeFirstLight && shellState.activeDaily === null && shellState.activeRunLocator?.pending ||
    (shellState.run.status !== "active" && shellState.run.status !== "paused")
  ) {
    return;
  }
  transition({ type: "pause" });
}

function isDemoBlocked() {
  return shellState.demoAccessPending && shellState.activeDaily === null && !shellState.activeFirstLight;
}

// The motion chunk loads on first play and never when motion is reduced.
const playMotion = createMotionPlayer(() => import("../../looks/popup/motion.js"));

/** @param {Parameters<typeof applyAction>[1]} action */
function transition(action) {
  const previous = shellState.run;
  const previousWardenMode = summarizeWardenMode(previous);
  shellState.run = applyAction(shellState.run, action);
  const recoveryResult =
    !shellState.activeFirstLight && shellState.activeDaily === null
      ? shellState.activeRunRecoveryController?.record(previous, action, shellState.run)
      : null;
  if (shellState.activeDaily && !shellState.runActionLogOverflowed) {
    const nextLog = tryAppendRunAction(shellState.runActionLog, previous, action, shellState.run);
    if (nextLog) {
      shellState.runActionLog = nextLog;
    } else {
      shellState.runActionLogOverflowed = true;
    }
  }
  shellState.offlineContinuityBridgePromise?.then((bridge) =>
    bridge.recordTransition(previous, action, shellState.run)
  )
    .catch(() => {});
  const eventType = shellState.run.event.type;
  const eventMessage = shellState.activeFirstLight
    ? shellState.run.event.message.replace(/\s+You earned [^.]+\.$/, "")
    : shellState.run.event.message;
  const wardenMode = summarizeWardenMode(shellState.run);
  const eventChanged =
    eventType !== previous.event.type || shellState.run.moves !== previous.moves;

  if (eventChanged && eventType === "pulse") {
    playMotion("flapRipple", elements.canvasFrame, shellState.run);
  }
  if (!previous.gate.open && shellState.run.gate.open) {
    playMotion("gatePopUp", elements.canvasFrame, shellState.run);
  }
  if (eventChanged && eventType === "escaped") {
    playMotion("paperConfetti", elements.canvasFrame, shellState.run);
  }

  if (eventChanged) {
    runLoopDeps.showEvent(eventMessage);
    if (
      [
        "echo-collected",
        "signal-bell-rung",
        "gate-locked",
        "gate-warden-challenge",
        "gate-warden-defeated",
        "challenge-started",
        "question-skipped-free",
        "question-skipped-paid",
        "wrong-answer",
        "warden-defeated",
        "escaped",
        "defeated"
      ].includes(eventType)
    ) {
      runLoopDeps.addStory(eventMessage, eventType);
    }
    const questIIStorylet =
      !shellState.activeFirstLight &&
      shellState.activeDaily === null &&
      getQuestContentPackId(shellState.questProgress.questId) === QUEST_II_CONTENT_PACK_ID
        ? questIIStoryletFor(shellState.currentLabyrinthNumber)
        : null;
    if (
      !shellState.activeFirstLight &&
      shellState.activeDaily === null &&
      getQuestContentPackId(shellState.questProgress.questId) === QUEST_II_CONTENT_PACK_ID &&
      questIIStorylet &&
      isQuestIIStoryletTriggered(
        questIIStorylet,
        eventType,
        shellState.run.event.message
      )
    ) {
      runLoopDeps.addStory(getQuestIIStoryletLogEntry(shellState.currentLabyrinthNumber), "region");
    }
  }
  let actionAnnouncement = "";
  if (shellState.trailCompassActive && shellState.trailCompassController) {
    // Trail Compass owns the one polite status per player action, and derives
    // Warden mode from the Run itself so this path stays a single status.
    shellState.trailCompassController.onTransition(shellState.run, previous, action);
  } else if (eventChanged || wardenMode !== previousWardenMode) {
    const modeAnnouncement =
      wardenMode !== previousWardenMode
        ? ` Warden mode: ${wardenModeLabel(wardenMode)}.`
        : "";
    actionAnnouncement = `${eventChanged ? eventMessage : ""}${modeAnnouncement}`.trim();
  }
  // The live region speaks only its newest call, so the recovery warning
  // carries the action status in the same call.
  const recoveryWarning =
    recoveryResult?.status === "unavailable" && !shellState.activeRunRecoveryUnavailableReported;
  if (actionAnnouncement && !recoveryWarning) {
    runLoopDeps.announce(actionAnnouncement);
  }
  playEventSound(eventType);
  if (
    eventType === "wrong-answer" ||
    eventType === "question-skipped-paid" ||
    eventType === "defeated"
  ) {
    elements.canvasFrame.classList.remove("is-hurt");
    void elements.canvasFrame.offsetWidth;
    elements.canvasFrame.classList.add("is-hurt");
  }

  runLoopDeps.updateInterface();
  runLoopDeps.syncChallengeDialog();
  if (recoveryWarning) {
    reportActiveRunRecoveryUnavailable(false, actionAnnouncement);
  }
  if (
    recoveryResult?.status === "terminal" &&
    "replay" in recoveryResult
  ) {
    shellState.pendingRunReplay = recoveryResult.replay ?? null;
  }
  if (!shellState.runFinished && (shellState.run.status === "won" || shellState.run.status === "lost")) {
    void finishRun();
  }
}

/** @param {boolean} pending */
function setTerminalPresentationPending(pending) {
  shellState.terminalPresentationPending = pending;
  for (const button of [
    elements.atlasButton,
    elements.dailyButton,
    elements.journalButton,
    elements.newRun,
    elements.recordsButton,
    elements.settingsButton
  ]) {
    button.disabled = pending;
  }
}

/**
 * Persists a finished Run's local/server records before loading presentation.
 *
 * @returns {Promise<import("./run-finish-shell.js").PersistedTerminalOutcome>}
 */
function persistTerminalOutcome() {
  if (shellState.terminalOutcomePromise) {
    return shellState.terminalOutcomePromise;
  }
  const currentRun = shellState.run;
  const won = currentRun.status === "won";
  const persisting = (async () => {
    if (shellState.activeFirstLight) {
      if (won) {
        markFirstLightSeen();
      }
      return /** @type {const} */ ({
        kind: "first-light",
        run: currentRun,
        won
      });
    }
    if (shellState.activeDaily) {
      const dailyShell = shellState.loadedDailyShell ?? (await ensureDailyShell());
      const dailyOutcome =
        dailyShell?.persistDailyOutcome(shellState.activeDaily, won) ?? null;
      return /** @type {const} */ ({
        kind: "daily",
        run: currentRun,
        activeDaily: shellState.activeDaily,
        won,
        dailyOutcome
      });
    }

    const finishedLabyrinthNumber = shellState.currentLabyrinthNumber;
    // A cloud Quest response can replace currentLevel during the awaits below.
    const finishedLevel = shellState.currentLevel;
    const locator = shellState.activeRunLocator;
    const runId = locator?.runId;
    const echoesCollected = currentRun.echoes.filter(
      (echo) => echo.collected
    ).length;
    const runReplayOwnerId = runLoopDeps.playerController.getAuthenticatedUserId();
    let classroom = false;
    const classPlayLoading = loadClassExpeditionPlay();
    if (classPlayLoading && locator) {
      const classPlay = await classPlayLoading;
      const verdict =
        (await classPlay?.recordOutcome(
          locator.runId,
          finishedLabyrinthNumber,
          won
        )) ?? "skipped";
      classroom = verdict !== "skipped";
      if (currentRun !== shellState.run) {
        return /** @type {const} */ ({ kind: "removed", run: currentRun, won });
      }
      if (verdict === "removed") {
        // Authoritative Membership removal: stop here and persist no Class
        // result. Personal Play remains untouched.
        shellState.pendingRunReplay = null;
        shellState.terminalOutcomeRemoved = true;
        return /** @type {const} */ ({ kind: "removed", run: currentRun, won });
      }
    }
    const wasOffline = shellState.offlineContinuityActive;
    await shellState.offlineContinuityBridgePromise
      ?.then((bridge) => bridge.terminal(wasOffline ? undefined : runId))
      .catch(() => null);
    if (currentRun !== shellState.run) {
      return /** @type {const} */ ({ kind: "removed", run: currentRun, won });
    }
    const replayToSave = shellState.pendingRunReplay;
    const currentProgress = shellState.questProgress;
    shellState.runRecords = saveRunRecord(
      {
        elapsedMs: currentRun.elapsedMs,
        moves: currentRun.moves,
        seed: currentRun.seed,
        outcome: won ? "escaped" : "defeated",
        echoesCollected,
        echoTotal: currentRun.echoes.length,
        questId: currentProgress.questId,
        questLevelId: finishedLevel.id,
        labyrinthNumber: finishedLabyrinthNumber,
        atlasRegionId: currentRun.ruleset.atlasRegionId,
        rulesetRevision: currentRun.ruleset.revision,
        ...(replayToSave
          ? {
              replay: replayToSave,
              ...(runReplayOwnerId ? { replayOwnerId: runReplayOwnerId } : {})
            }
          : {})
      },
      undefined,
      runReplayOwnerId ?? undefined
    );
    shellState.pendingRunReplay = null;
    shellState.bestEscapeRecord = bestEscape(shellState.runRecords);
    if (!wasOffline) {
      if (won) {
        void runLoopDeps.playerController.submitEscapedRun(
          {
            seed: currentRun.seed,
            moves: currentRun.moves,
            elapsedMs: currentRun.elapsedMs,
            score: currentRun.score,
            wardensDefeated: currentRun.wardensDefeated,
            echoesCollected,
            atlasRegionId: currentRun.ruleset.atlasRegionId,
            rulesetRevision: currentRun.ruleset.revision
          },
          finishedLevel.id,
          finishedLabyrinthNumber
        );
        shellState.questProgress = saveQuestProgress(advanceQuest(shellState.questProgress));
      } else {
        shellState.activeRunLocator = null;
        clearActiveRunLocator();
      }
    }
    if (!runLoopDeps.playerController.hasAuthenticatedUser()) {
      markGuestDemoPendingAuthentication();
      shellState.demoAccessPending = true;
      void runLoopDeps.playerController.isAuthenticated().then((authenticated) => {
        if (authenticated) {
          clearPendingGuestDemo();
          shellState.demoAccessPending = false;
          runLoopDeps.syncDemoAccountAction(true);
          return;
        }
        markGuestDemoComplete();
        shellState.demoAccessPending = true;
      });
    }
    const finishedProgress = shellState.questProgress;
    if (!wasOffline) {
      await runLoopDeps.applyPendingDeferredCloudQuest();
      if (won) {
        runLoopDeps.saveNextBoundaryLocator();
      }
    }
    window.history.replaceState({}, "", "/play");
    const updatedProgress = shellState.questProgress;
    void runLoopDeps.loadQuestContinuityController("terminal").then(
      (controller) =>
        controller?.queueTerminal(
          updatedProgress,
          classroom,
          !wasOffline,
          currentRun.seed
        ) ?? false
    );
    return /** @type {const} */ ({
      kind: "quest",
      run: currentRun,
      won,
      finishedProgress,
      progress: updatedProgress,
      levelId: finishedLevel.id,
      levelName: finishedLevel.name,
      labyrinthNumber: finishedLabyrinthNumber,
      echoesCollected,
      regionTheme: activeRegionTheme(),
      oneFreeRunRemaining:
        shellState.latestRunAccess?.state === "free" &&
        shellState.latestRunAccess.freeRunsRemaining === 1
    });
  })();
  shellState.terminalOutcomePromise = persisting.catch((error) => {
    if (shellState.terminalOutcomePromise === persisting) {
      shellState.terminalOutcomePromise = null;
    }
    throw error;
  });
  return shellState.terminalOutcomePromise;
}

async function finishRun() {
  shellState.runFinished = true;
  setTerminalPresentationPending(true);
  runLoopDeps.showEvent("Preparing Run summary…");
  try {
    const persisted = await persistTerminalOutcome();
    if (persisted.run !== shellState.run || !shellState.runFinished || persisted.kind === "removed") {
      return;
    }
    const finishShell = await runLoopDeps.loadRunFinishShell();
    if (!finishShell) {
      runLoopDeps.showEvent("Run summary is unavailable. Try again.");
      return;
    }
    await finishShell.finishRun(persisted);
  } finally {
    setTerminalPresentationPending(false);
    runLoopDeps.updateInterface();
  }
}

/** @param {number} now */
function tick(now) {
  const deltaMs = Math.min(1000, now - shellState.lastTick);
  shellState.lastTick = now;
  if (!isDemoBlocked() && shellState.run.status === "active") {
    shellState.run = applyAction(shellState.run, { type: "tick", deltaMs });
    elements.time.textContent = formatTime(shellState.run.elapsedMs);
  }
  requestAnimationFrame(tick);
}

export {
  bindRunLoopDeps,
  createFreshLocator,
  finishRun,
  isDemoBlocked,
  move,
  persistTerminalOutcome,
  playMotion,
  questIIStoryletFor,
  ringBell,
  setTerminalPresentationPending,
  startFreshRun,
  startRun,
  startSharedRun,
  tick,
  togglePause,
  transition,
  usePulse
};
