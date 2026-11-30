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
import { applyAction, createRun } from "../engine-handle.js";
import { SUCCESSOR_BY_REVISION } from "../engine-gen2/successor-revisions.js";
import { ensureEngineOrShowNotice, ensureNewRunEngine } from "./engine-load.js";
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
  admitNewRunRuleset,
  currentRunRuleset,
  dailyRunRuleset,
  normalizeRunRuleset
} from "../run-ruleset.js";
import { GUEST_REPLAY_OWNER_ID, saveRunRecord } from "../storage.js";
import { summarizeWardenMode } from "../warden-mode.js";
import { activeRegionTheme, loadRegionTheme, playEventSound } from "./audio.js";
import { ensureDailyShell } from "./daily.js";
import { canvas, elements } from "./elements.js";
import {
  bestEscape,
  createSeed,
  echoesRemain,
  formatShellEventMessage,
  formatTime,
  labyrinthFingerprint,
  rulesetIdentityFromLocator,
  wardenModeLabel
} from "./helpers.js";
import {
  addStory,
  announce,
  closeDialogs,
  formatStorageSaveWarning,
  showEvent,
  updateInterface
} from "./hud.js";
import {
  beginActiveRunRecovery,
  loadClassExpeditionPlay,
  loadRecoveredRun,
  openCampfireResume,
  reportActiveRunRecoveryUnavailable
} from "./offline.js";
import { playerController, readRunAccessConfig } from "./player.js";
import {
  applyPendingDeferredCloudQuest,
  loadQuestContinuityController,
  saveNextBoundaryLocator
} from "./quest-sync-bridge.js";
import { readRequired, shellState } from "./state.js";

/** @typedef {"up" | "right" | "down" | "left"} Direction */
/** @typedef {ReturnType<typeof import("./run-finish-shell.js").createRunFinishShell>} RunFinishShell */

/**
 * @type {{
 *   authorizeRunLocator: (locator: Parameters<typeof startRun>[0]) => Promise<boolean>,
 *   clearPostAnswerEchoLens: () => void,
 *   hideSkipWarning: () => void,
 *   loadRunFinishShell: () => Promise<RunFinishShell | null>,
 *   syncChallengeDialog: () => void,
 *   syncDemoAccountAction: (signedIn: boolean) => void,
 *   now: () => number
 * }}
 */
const runLoopDeps = {
  authorizeRunLocator: async () => false,
  clearPostAnswerEchoLens: () => {},
  hideSkipWarning: () => {},
  loadRunFinishShell: async () => null,
  syncChallengeDialog: () => {},
  syncDemoAccountAction: () => {},
  now: () => 0
};

/** @param {Partial<typeof runLoopDeps>} deps */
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
 * @param {string[]} [extraAnnouncements]
 * @param {number} [start] The token of the calling start. A direct call takes a new token.
 * @returns {Promise<boolean>} false when the engine did not load and no Run started
 */
async function startRun(
  locator,
  daily = null,
  recoveredRun = null,
  extraAnnouncements = [],
  start = ++freshStartToken
) {
  // Any Run start supersedes an older start that still waits on an await.
  // Quest picker and Daily starts reach this call, so a Cloud restore cannot overwrite them.
  if (!daily) {
    await loadRegionTheme();
    if (start !== freshStartToken) {
      return false;
    }
  }
  const ruleset = daily
    ? dailyRunRuleset(locator.labyrinthNumber, daily.version)
    : normalizeRunRuleset(
        rulesetIdentityFromLocator(locator),
        locator.labyrinthNumber
      );
  if (!ruleset) {
    throw new Error("Run ruleset identity is invalid.");
  }
  // The engine of this Run's revision loads before any Run or Daily state changes.
  // A failed load shows the retry notice and starts no Run.
  if (!(await ensureEngineOrShowNotice(ruleset.revision)) || start !== freshStartToken) {
    return false;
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
  shellState.pendingRunActionLogV2 = null;
  let storageStartWarning = "";
  if (!daily && !recoveredRun) {
    const fingerprint = labyrinthFingerprint(shellState.run);
    if (!shellState.questProgress.usedMapFingerprints.includes(fingerprint)) {
      const questSave = saveQuestProgress(
        rememberMap(shellState.questProgress, fingerprint)
      );
      shellState.questProgress = questSave.progress;
      if (!questSave.saved) {
        storageStartWarning = formatStorageSaveWarning(
          questSave.reason,
          "Quest progress"
        );
      }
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
  runLoopDeps.clearPostAnswerEchoLens();
  addStory(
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
    addStory(getQuestIIStoryletLogEntry(shellState.currentLabyrinthNumber), "region");
  }
  closeDialogs(
    elements.resultDialog,
    elements.recordsDialog,
    elements.challengeDialog,
    elements.dailyDialog
  );
  shellState.loadedDailyShell?.clearDialogState();
  updateInterface();
  lastRenderedSecond = Math.floor(shellState.run.elapsedMs / 1000);
  if (recoveredRun) {
    announce("Campfire checkpoint found. Choose Continue Run or Restart Run.");
    showEvent("Campfire checkpoint found. The Run remains paused.");
    return true;
  }
  canvas.focus({ preventScroll: true });
  const announcements = [
    daily
      ? `Today’s shared Labyrinth for ${daily.date} UTC. ${echoesRemain(shellState.run.echoes.length)}`
      : `${shellState.currentLevel.name}, Labyrinth ${shellState.currentLabyrinthNumber} of ${QUEST_LABYRINTH_COUNT}. ${echoesRemain(shellState.run.echoes.length)}`
  ];
  showEvent(
    daily
      ? "Today’s Daily is ready. Find the Echoes."
      : `Labyrinth ${shellState.currentLabyrinthNumber} ready. Find the Echoes.`
  );
  if (shellState.lifetimeReturnConfirmed) {
    shellState.lifetimeReturnConfirmed = false;
    announcements.push("Lifetime access unlocked. Your saved Run is ready.");
    showEvent("Lifetime access unlocked. Your saved Run is ready.");
  }
  if (storageStartWarning) {
    announcements.push(storageStartWarning);
    showEvent(storageStartWarning);
  }
  for (const extra of extraAnnouncements) {
    if (extra) {
      announcements.push(extra);
    }
  }
  const combinedAnnouncement = announcements.join(" ");
  if (!daily && shellState.activeRunRecoveryUnavailableReported) {
    reportActiveRunRecoveryUnavailable(true, combinedAnnouncement);
  } else {
    announce(combinedAnnouncement);
  }
  scheduleTick();
  return true;
}

let freshStartToken = 0;

/**
 * @param {boolean} [replaceRunIdentity]
 * @param {number} [start] The token of the calling start. A direct call takes a new token.
 */
async function startFreshRun(replaceRunIdentity = false, start) {
  await applyPendingDeferredCloudQuest();
  // A new Run reads the current Offer before it selects its revision.
  // A later start during the read supersedes this one.
  start ??= ++freshStartToken;
  if (start !== freshStartToken) {
    return false;
  }
  await readRunAccessConfig();
  // A pending next-Run locator save writes activeRunLocator; the read below needs its result.
  await shellState.boundaryLocatorSave?.catch(() => {});
  if (start !== freshStartToken) {
    return false;
  }
  // One Quest snapshot after the read gives the branch and the locator.
  const { levelId, labyrinthNumber, questId } = shellState.questProgress;
  const active = shellState.activeRunLocator;
  let locator;
  if (
    active?.levelId === levelId &&
    active.labyrinthNumber === labyrinthNumber
  ) {
    const storedRuleset = normalizeRunRuleset(
      rulesetIdentityFromLocator(active),
      labyrinthNumber
    );
    // A new Run ID makes a new Run, so it passes admission (N-07). A resume keeps its revision.
    const admitted =
      storedRuleset && replaceRunIdentity
        ? admitNewRunRuleset(storedRuleset, labyrinthNumber, undefined, SUCCESSOR_BY_REVISION).ruleset
        : storedRuleset;
    const ruleset = admitted && currentRunRuleset(admitted);
    // A legacy revision can trap the Explorer (ADR 0053), so Restart and
    // Retry rebuild the same seed on the current revision.
    const upgrade =
      storedRuleset && ruleset?.revision !== storedRuleset.revision
        ? ruleset
        : null;
    if (ruleset && !(await ensureEngineOrShowNotice(ruleset.revision))) {
      return false;
    }
    if (start !== freshStartToken) {
      return false;
    }
    locator = {
      ...withRunAccessId(
        replaceRunIdentity || upgrade
          ? {
              ...active,
              version: 3,
              runId: createRunAccessId(),
              pending: false,
              ...(upgrade && {
                atlasRegionId: upgrade.atlasRegionId,
                rulesetRevision: upgrade.revision
              })
            }
          : active
      ),
      questId
    };
  } else {
    const selected = await ensureNewRunEngine(labyrinthNumber);
    if (!selected || start !== freshStartToken) {
      return false;
    }
    locator = { ...createFreshLocator(levelId, labyrinthNumber, selected), questId };
  }
  if (!(await runLoopDeps.authorizeRunLocator(locator)) || start !== freshStartToken) {
    return false;
  }
  await beginActiveRunRecovery(locator);
  if (start !== freshStartToken) {
    return false;
  }
  return startRun(locator, null, null, [], start);
}

/**
 * @param {string} seed
 * @param {string} levelId
 * @param {number} labyrinthNumber
 * @param {boolean} [showAdjustedNotice]
 * @param {string} [runId]
 * @param {{ atlasRegionId?: string, revision?: string } | null} [rulesetIdentity]
 * @param {boolean} [configAlreadyRead] Boot read the Offer config just before this start.
 */
async function startSharedRun(
  seed,
  levelId,
  labyrinthNumber,
  showAdjustedNotice = false,
  runId,
  rulesetIdentity,
  configAlreadyRead = false
) {
  // A new Run reads the current Offer before it admits its revision.
  // A later start during the read supersedes this one.
  const start = ++freshStartToken;
  if (!configAlreadyRead) {
    await readRunAccessConfig();
  }
  if (start !== freshStartToken) {
    return false;
  }
  const active = shellState.activeRunLocator;
  // Only the player's own stored Run ID marks a resume.
  const own = typeof runId === "string" && active?.runId === runId;
  const canRecover = own && active.version !== 1 && active.pending === false;
  const { ruleset, adjusted } = admitNewRunRuleset(
    normalizeRunRuleset(rulesetIdentity, labyrinthNumber),
    labyrinthNumber,
    own ? runId : undefined,
    SUCCESSOR_BY_REVISION
  );
  if (!(await ensureEngineOrShowNotice(ruleset.revision)) || start !== freshStartToken) {
    return false;
  }
  showAdjustedNotice ||= adjusted;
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
    own &&
    active.seed === seed &&
    active.levelId === levelId &&
    active.labyrinthNumber === labyrinthNumber;
  const legacyOwnRun =
    ownRun && currentRunRuleset(ruleset).revision !== ruleset.revision;
  // A legacy Run decides the restart before admission, so one restart
  // admits only the replacement run ID. Other Runs admit before recovery.
  if (
    !legacyOwnRun &&
    (!(await runLoopDeps.authorizeRunLocator(locator)) || start !== freshStartToken)
  ) {
    return false;
  }
  const recoveredRun = canRecover
    ? await loadRecoveredRun(locator)
    : null;
  if (start !== freshStartToken) {
    return false;
  }
  if (legacyOwnRun && mustRestartOnCurrentRuleset(ruleset, recoveredRun)) {
    const savedLocator = shellState.activeRunLocator;
    if (await startFreshRun(true, start)) {
      // The v1 share URL would reject the v2 locator on the next reload.
      window.history.replaceState({}, "", "/play");
      const notice =
        "This saved Run used an older Windway layout that could trap the Explorer. A fresh Run started.";
      showEvent(notice);
      if (shellState.activeRunRecoveryUnavailableReported) {
        reportActiveRunRecoveryUnavailable(true, notice);
      } else {
        announce(notice);
      }
      return true;
    }
    // A refused replacement keeps the admitted legacy Run and its checkpoint.
    // The replacement shares this token, so a changed token means a newer start.
    if (start !== freshStartToken || !savedLocator || !canRecover) return false;
    shellState.activeRunLocator = saveActiveRunLocator(savedLocator);
  }
  if (
    legacyOwnRun &&
    (!(await runLoopDeps.authorizeRunLocator(locator)) || start !== freshStartToken)
  ) {
    return false;
  }
  if (!canRecover) {
    await beginActiveRunRecovery(locator);
    if (start !== freshStartToken) {
      return false;
    }
  }
  const notices = [];
  if (showAdjustedNotice) {
    notices.push("This share link was adjusted to a safe Labyrinth.");
  }
  if (shellState.echoPostcardRequest) {
    notices.push(
      "Echo Postcard opened. This is normal play from a seed-only invitation."
    );
  }
  if (!(await startRun(locator, null, recoveredRun, recoveredRun ? [] : notices, start))) {
    return false;
  }
  if (recoveredRun) {
    await openCampfireResume();
    const combinedRecovered = notices.join(" ");
    if (shellState.activeRunRecoveryUnavailableReported) {
      reportActiveRunRecoveryUnavailable(true, combinedRecovered);
    } else if (combinedRecovered) {
      announce(combinedRecovered);
    }
  }
  if (showAdjustedNotice && !shellState.activeRunRecoveryUnavailableReported) {
    showEvent("This share link was adjusted to a safe Labyrinth.");
  }
  if (
    shellState.echoPostcardRequest &&
    !shellState.activeRunRecoveryUnavailableReported
  ) {
    showEvent(
      "Echo Postcard opened. No Explorer identity, result, or route was shared."
    );
  }
  return true;
}

/**
 * @param {string} levelId
 * @param {number} labyrinthNumber
 * @param {ReturnType<typeof import("../run-ruleset.js").newRunRuleset>} ruleset the ruleset whose engine the caller loaded
 */
function createFreshLocator(levelId, labyrinthNumber, ruleset) {
  const level = getQuestLevel(levelId);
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
      announce("The Pulse is still active.");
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
    shellState.run.status === "challenge" &&
    !elements.challengeDialog.open &&
    shellState.modalLoadCount === 0
  ) {
    shellState.questionRequestKey = "";
    runLoopDeps.syncChallengeDialog();
    updateInterface();
    return;
  }
  if (
    shellState.modalLoadCount > 0 ||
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
  const eventMessage = formatShellEventMessage(
    shellState.run.event.message,
    shellState.activeFirstLight
  );
  const wardenMode = summarizeWardenMode(shellState.run);
  const eventChanged =
    eventType !== previous.event.type || shellState.run.moves !== previous.moves;
  const eventEmitted =
    shellState.run !== previous && shellState.run.event !== previous.event;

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
    showEvent(eventMessage);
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
      addStory(eventMessage, eventType);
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
      addStory(getQuestIIStoryletLogEntry(shellState.currentLabyrinthNumber), "region");
    }
  }
  if (eventEmitted) {
    playEventSound(eventType);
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
    announce(actionAnnouncement);
  }
  if (
    eventType === "wrong-answer" ||
    eventType === "question-skipped-paid" ||
    eventType === "defeated"
  ) {
    elements.canvasFrame.classList.remove("is-hurt");
    void elements.canvasFrame.offsetWidth;
    elements.canvasFrame.classList.add("is-hurt");
  }

  updateInterface();
  runLoopDeps.syncChallengeDialog();
  if (recoveryWarning) {
    reportActiveRunRecoveryUnavailable(
      false,
      actionAnnouncement,
      recoveryResult?.reason ?? ""
    );
  }
  if (
    recoveryResult?.status === "terminal" &&
    "replay" in recoveryResult
  ) {
    shellState.pendingRunReplay = recoveryResult.replay ?? null;
  }
  if (recoveryResult && "actionLogV2" in recoveryResult) {
    shellState.pendingRunActionLogV2 = recoveryResult.actionLogV2 ?? null;
  }
  if (previous.status !== "active" && shellState.run.status === "active") {
    shellState.lastTick = runLoopDeps.now();
    lastRenderedSecond = Math.floor(shellState.run.elapsedMs / 1000);
  }
  scheduleTick();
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
    // A cloud Quest response can replace currentLevel or run during the awaits below.
    const finishedLevel = shellState.currentLevel;
    const currentProgress = shellState.questProgress;
    const locator = shellState.activeRunLocator;
    const runId = locator?.runId;
    const echoesCollected = currentRun.echoes.filter(
      (echo) => echo.collected
    ).length;
    const runReplayOwnerId = playerController.getAuthenticatedUserId();
    const oneFreeRunRemaining =
      shellState.latestRunAccess?.state === "free" &&
      shellState.latestRunAccess.freeRunsRemaining === 1;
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
        return /** @type {const} */ ({ kind: "stale", run: currentRun, won });
      }
      if (verdict === "removed") {
        // Authoritative Membership removal: stop here and persist no Class
        // result. Personal Play remains untouched.
        shellState.pendingRunReplay = null;
        shellState.pendingRunActionLogV2 = null;
        shellState.terminalOutcomeRemoved = true;
        return /** @type {const} */ ({ kind: "removed", run: currentRun, won });
      }
    }
    const wasOffline = shellState.offlineContinuityActive;
    await shellState.offlineContinuityBridgePromise
      ?.then((bridge) => bridge.terminal(wasOffline ? undefined : runId))
      .catch(() => null);
    if (currentRun !== shellState.run) {
      return /** @type {const} */ ({ kind: "stale", run: currentRun, won });
    }
    const replayToSave = shellState.pendingRunReplay;
    const actionLogToSubmit = shellState.pendingRunActionLogV2;
    const recordSave = saveRunRecord(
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
    shellState.runRecords = recordSave.records;
    shellState.pendingRunReplay = null;
    shellState.pendingRunActionLogV2 = null;
    shellState.bestEscapeRecord = bestEscape(shellState.runRecords);
    /** @type {ReturnType<typeof saveQuestProgress> | null} */
    let questSave = null;
    /** @type {Promise<{ submitted?: boolean, code?: string, message?: string } | null | void> | null} */
    let scoreSubmitPromise = null;
    if (!wasOffline) {
      if (won) {
        if (runId && actionLogToSubmit) {
          scoreSubmitPromise = playerController.submitEscapedRun(
            {
              runId,
              seed: currentRun.seed,
              moves: currentRun.moves,
              elapsedMs: Math.max(0, Math.round(currentRun.elapsedMs)),
              score: currentRun.score,
              wardensDefeated: currentRun.wardensDefeated,
              echoesCollected,
              atlasRegionId: currentRun.ruleset.atlasRegionId,
              rulesetRevision: currentRun.ruleset.revision,
              actionLog: actionLogToSubmit,
              replayOwnerId: runReplayOwnerId ?? GUEST_REPLAY_OWNER_ID
            },
            finishedLevel.id,
            finishedLabyrinthNumber
          );
        }
        questSave = saveQuestProgress(advanceQuest(currentProgress));
        shellState.questProgress = questSave.progress;
      } else {
        shellState.activeRunLocator = null;
        clearActiveRunLocator();
      }
    }
    let storageWarning = "";
    if (!recordSave.saved || (questSave && !questSave.saved)) {
      const failedSubject =
        !recordSave.saved && questSave && !questSave.saved
          ? "Your Run Record and Quest progress"
          : !recordSave.saved
            ? "Your Run Record"
            : "Your Quest progress";
      const reason =
        recordSave.reason === "quota" || questSave?.reason === "quota"
          ? "quota"
          : "storage";
      storageWarning = formatStorageSaveWarning(reason, failedSubject);
    }
    if (!playerController.hasAuthenticatedUser()) {
      markGuestDemoPendingAuthentication();
      shellState.demoAccessPending = true;
      void playerController.isAuthenticated().then((authenticated) => {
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
      await applyPendingDeferredCloudQuest();
      if (currentRun !== shellState.run) {
        return /** @type {const} */ ({ kind: "stale", run: currentRun, won });
      }
      if (won) {
        // The next-Run engine preload must not delay the result card.
        Promise.resolve(saveNextBoundaryLocator()).catch((error) => {
          console.error("Echo Maze could not save the next Run locator.", error);
        });
      }
    }
    window.history.replaceState({}, "", "/play");
    const updatedProgress = shellState.questProgress;
    void loadQuestContinuityController("terminal").then(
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
      oneFreeRunRemaining,
      ...(scoreSubmitPromise ? { scoreSubmitPromise } : {}),
      ...(storageWarning ? { storageWarning } : {})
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
  showEvent("Preparing Run summary…");
  try {
    const persisted = await persistTerminalOutcome();
    if (persisted.run !== shellState.run || !shellState.runFinished || persisted.kind === "stale") {
      return;
    }
    const finishShell = await runLoopDeps.loadRunFinishShell();
    if (!finishShell) {
      showEvent("Run summary is unavailable. Try again.");
      return;
    }
    await finishShell.finishRun(persisted);
  } finally {
    setTerminalPresentationPending(false);
    updateInterface();
  }
}

let tickFrameId = 0;
let lastRenderedSecond = -1;

function scheduleTick() {
  if (
    tickFrameId ||
    isDemoBlocked() ||
    shellState.run.status !== "active" ||
    document.hidden
  ) {
    return;
  }
  tickFrameId = requestAnimationFrame(tick);
}

/** @param {number} now */
function tick(now) {
  tickFrameId = 0;
  const deltaMs = Math.max(0, now - shellState.lastTick);
  shellState.lastTick = now;
  if (!isDemoBlocked() && shellState.run.status === "active") {
    shellState.run = applyAction(shellState.run, { type: "tick", deltaMs });
    const wholeSecond = Math.floor(shellState.run.elapsedMs / 1000);
    if (wholeSecond !== lastRenderedSecond) {
      lastRenderedSecond = wholeSecond;
      elements.time.textContent = formatTime(shellState.run.elapsedMs);
    }
  }
  scheduleTick();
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
  scheduleTick,
  setTerminalPresentationPending,
  startFreshRun,
  startRun,
  startSharedRun,
  tick,
  togglePause,
  transition,
  usePulse
};
