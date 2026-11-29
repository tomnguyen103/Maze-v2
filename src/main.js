// Dialog rules first: the First Light and Constellation sheets override them.
import { readRequired, shellState } from "./game/shell/state.js";
import {
  bestEscape,
  createSeed,
  echoesRemain,
  errorStatus,
  formatRunRulesetLabel,
  formatTime,
  hasInvalidSharedParameters,
  isNativeControl,
  labyrinthFingerprint,
  labyrinthFromLocation,
  levelFromLocation,
  requiredElement,
  rulesetFromLocation,
  rulesetIdentityFromLocator,
  seedFromLocation,
  wardenModeLabel
} from "./game/shell/helpers.js";
import "./game/game-dialogs.css";
import { announceInto } from "./game/live-announcer.js";
import { summarizeWardenMode } from "./game/warden-mode.js";
import "./game/daily-constellation.css";
import "./game/first-light.css";
import {
  clearActiveRunLocator,
  loadActiveRunLocator,
  mustRestartOnCurrentRuleset,
  saveActiveRunLocator
} from "./game/active-run-locator.js";
import {
  applyThemeChoice,
  nextThemeChoice,
  onThemeChoiceChange,
  readThemeChoice
} from "./player/theme.js";
import { createCanvasRenderer } from "./game/canvas-renderer.js";
import {
  clearPendingGuestDemo,
  hasCompletedGuestDemo,
  markGuestDemoComplete,
  markGuestDemoPendingAuthentication,
  requiresDemoAccount
} from "./game/demo-access.js";
import {
  applyAction,
  createRun,
  normalizeSeed
} from "./game/game-session.js";
import {
  createFirstLightRun,
  getFirstLightQuestion,
  markFirstLightSeen,
  shouldOfferFirstLight
} from "./game/first-light.js";
import {
  createRunActionLog,
  tryAppendRunAction
} from "./game/run-action-log.js";
import {
  CLASSIC_RULESET_REVISION,
  currentRunRuleset,
  getClassicRunRuleset,
  getQuestRunRuleset,
  normalizeRunRuleset
} from "./game/run-ruleset.js";
// Loaded on demand: building a verified Daily submission is reached only when
// a Daily Run ends, and the game chunk is at its ceiling. ADR 0035 keeps
// Verified Daily on Run Action Log v1, so this seam never carries offline work.

import {
  createRunAccessId,
  isAdmittedRunResume,
  runLocatorMatches,
  withRunAccessId
} from "./game/run-access.js";
import {
  advanceQuest,
  createQuestProgress,
  loadQuestProgress,
  rememberMap,
  rememberQuestion,
  saveQuestProgress
} from "./game/quest-progress.js";
import {
  getQuestContentPackId,
  getQuestContentPackLabel,
  getQuestIIStorylet,
  getQuestIIStoryletLogEntry,
  isQuestIIStoryletTriggered,
  QUEST_II_CONTENT_PACK_ID
} from "./game/quest-content.js";
import {
  hasRunReplayOwnerMismatch,
  loadRunRecords,
  saveRunRecord,
  scrubRunReplays
} from "./game/storage.js";
import { scrubOfflineState } from "./game/offline-local-scrub.js";
import { getBundledQuestion } from "./questions/question-bank.js";
import { normalizeQuestion } from "./questions/question-contract.js";
import {
  getDefaultLearningDeckOption,
  getPublishedLearningDeckOption
} from "./questions/learning-deck-catalog.js";
import {
  QUEST_LABYRINTH_COUNT,
  QUEST_LEVELS,
  getDifficultyBand,
  getLabyrinthConfig,
  getQuestLevel,
  isBrightStartQuestRun
} from "./questions/quest-levels.js";
import {
  LIFETIME_PRICE_ONCE
} from "../shared/lifetime-product.js";
import {
  applyAccessSettings,
  loadAccessSettings
} from "./player/access-settings.js";
import { announceCopyResult } from "./game/shell/copy-result.js";
import { createPlayerController } from "./player/player-controller.js";
import { createMotionPlayer } from "./game/motion-player.js";
import {
  createLanternJournal
} from "./learning/lantern-journal.js";

/** @typedef {"up" | "right" | "down" | "left"} Direction */
/** @typedef {"move" | "blocked" | "echo" | "pulse" | "bell" | "challenge" | "correct" | "wrong" | "won" | "lost" | "enabled" | "compass-echo" | "compass-gate" | "compass-warden"} AudioCue */
/** @typedef {ReturnType<typeof import("./player/quest-continuity-controller.js").createQuestContinuityController>} QuestContinuityController */
/** @typedef {ReturnType<typeof import("./game/active-run-recovery.js").createActiveRunRecoveryController>} ActiveRunRecoveryController */
/** @typedef {ReturnType<typeof import("./game/active-run-recovery.js").createCampfireResumeView>} CampfireResumeView */
/** @typedef {ReturnType<typeof import("./game/offline-continuity-bridge.js").createOfflineContinuityBridge>} OfflineContinuityBridge */
/** @typedef {InstanceType<typeof import("./game/audio.js").EchoAudio>} EchoAudio */
/** @typedef {typeof import("./game/region-theme.js").getRegionTheme} RegionThemeLookup */

const HIGHEST_PUBLISHED_QUEST_LEVEL_NUMBER = Math.max(
  ...QUEST_LEVELS.map(({ number }) => number)
);

const canvas = requiredElement("maze-canvas", HTMLCanvasElement);
const renderer = createCanvasRenderer(canvas, undefined, () =>
  isBrightStartQuestRun(readRequired("currentLevel").id, { daily: shellState.activeDaily !== null, firstLight: shellState.activeFirstLight })
);

/** @param {{ id: string, topicId: string, learningObjectiveId: string, difficultyBand: string }} question @param {"correct" | "wrong" | "hint" | "skip"} outcome */
function recordLearningOutcome(question, outcome) {
  !shellState.offlineContinuityActive && playerController.recordLearningOutcome(question, outcome);
}

function loadAudio() {
  if (!shellState.audioPromise) {
    shellState.audioPromise = import("./game/audio.js").then(({ EchoAudio }) => {
      shellState.audio = new EchoAudio();
      shellState.audio.setAmbient(shellState.ambientRegionId, shellState.ambientActive);
      return shellState.audio;
    }).catch((error) => {
      shellState.audioPromise = null;
      throw error;
    });
  }
  return shellState.audioPromise;
}

/**
 * @param {string} regionId
 * @param {boolean} active
 */
function setAmbientAudio(regionId, active) {
  shellState.ambientRegionId = regionId;
  shellState.ambientActive = active;
  shellState.audio?.setAmbient(regionId, active);
}

/** @param {AudioCue} cue @param {{ pan?: number, detune?: number }} [voice] */
function playAudio(cue, voice) {
  shellState.audio?.play(cue, voice);
}

function loadRegionTheme() {
  if (!shellState.regionThemePromise) {
    const themeModule = shellState.regionThemeRetry
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      ? import("./game/region-theme.js?retry=1")
      : import("./game/region-theme.js");
    shellState.regionThemeRetry = true;
    shellState.regionThemePromise = themeModule
      .then(({ getRegionTheme }) => {
        shellState.regionThemeLookup = getRegionTheme;
        return getRegionTheme;
      })
      .catch(() => {
        shellState.regionThemePromise = null;
        return null;
      });
  }
  return shellState.regionThemePromise;
}

/** @param {string} atlasRegionId */
function currentRegionTheme(atlasRegionId) {
  return shellState.regionThemeLookup?.(atlasRegionId) ?? null;
}

function activeRegionTheme() {
  if (
    shellState.activeFirstLight ||
    shellState.activeDaily !== null ||
    shellState.run.ruleset.revision === CLASSIC_RULESET_REVISION
  ) {
    return null;
  }
  return currentRegionTheme(shellState.run.ruleset.atlasRegionId);
}

const elements = {
  atlasButton: requiredElement("atlas-button", HTMLButtonElement),
  workshopButton: requiredElement("workshop-button", HTMLButtonElement),
  settingsButton: requiredElement("settings-button", HTMLButtonElement),
  themeButton: requiredElement("theme-button", HTMLButtonElement),
  trailCompassDiscover: requiredElement(
    "trail-compass-discover",
    HTMLButtonElement
  ),
  best: requiredElement("best-run", HTMLElement),
  bell: requiredElement("bell-action", HTMLButtonElement),
  canvasFrame: requiredElement("canvas-frame", HTMLElement),
  challengeChoices: requiredElement("challenge-choices", HTMLElement),
  challengeDialog: requiredElement("challenge-dialog", HTMLDialogElement),
  challengeEchoLens: requiredElement(
    "challenge-echo-lens",
    HTMLDetailsElement
  ),
  challengeEchoLensContent: requiredElement(
    "challenge-echo-lens-content",
    HTMLElement
  ),
  challengeEchoLensContinue: requiredElement(
    "challenge-echo-lens-continue",
    HTMLButtonElement
  ),
  challengeFeedback: requiredElement("challenge-feedback", HTMLElement),
  challengeKicker: requiredElement("challenge-kicker", HTMLElement),
  challengePromise: requiredElement("challenge-promise", HTMLElement),
  challengeQuestion: requiredElement("challenge-question", HTMLElement),
  challengeSource: requiredElement("challenge-source", HTMLElement),
  challengeNotice: requiredElement("challenge-notice", HTMLElement),
  challengeTitle: requiredElement("challenge-title", HTMLElement),
  challengeLensPanel: requiredElement("challenge-lens-panel", HTMLElement),
  gateStagingSkip: requiredElement(
    "gate-staging-skip",
    HTMLButtonElement
  ),
  dailyButton: requiredElement("daily-button", HTMLButtonElement),
  dailyBoardDate: requiredElement("daily-board-date", HTMLElement),
  dailyBoardList: requiredElement("daily-board-list", HTMLOListElement),
  dailyBoardNote: requiredElement("daily-board-note", HTMLElement),
  dailyBoardRetry: requiredElement("daily-board-retry", HTMLButtonElement),
  dailyBoardStatus: requiredElement("daily-board-status", HTMLElement),
  dailyClose: requiredElement("daily-close", HTMLButtonElement),
  dailyConstellation: requiredElement("daily-constellation", HTMLElement),
  dailyConstellationMap: requiredElement(
    "daily-constellation-map",
    HTMLElement
  ),
  dailyConstellationRetry: requiredElement(
    "daily-constellation-retry",
    HTMLButtonElement
  ),
  dailyConstellationStatus: requiredElement(
    "daily-constellation-status",
    HTMLElement
  ),
  dailyCopy: requiredElement("daily-copy", HTMLButtonElement),
  dailyDate: requiredElement("daily-date", HTMLElement),
  dailyDialog: requiredElement("daily-dialog", HTMLDialogElement),
  dailyExpired: requiredElement("daily-expired", HTMLElement),
  dailyRecord: requiredElement("daily-record", HTMLElement),
  dailyReturn: requiredElement("daily-return", HTMLButtonElement),
  dailyStart: requiredElement("daily-start", HTMLButtonElement),
  dailyTitle: requiredElement("daily-title", HTMLElement),
  echoCount: requiredElement("echo-count", HTMLElement),
  echoLens: requiredElement("echo-lens", HTMLDetailsElement),
  echoLensContent: requiredElement("echo-lens-content", HTMLElement),
  echoMeter: requiredElement("echo-meter", HTMLElement),
  eventRibbon: requiredElement("event-ribbon", HTMLElement),
  fieldNote: requiredElement("field-note", HTMLElement),
  firstLightDialog: requiredElement("first-light-dialog", HTMLDialogElement),
  firstLightReplay: requiredElement("first-light-replay", HTMLButtonElement),
  firstLightSkip: requiredElement("first-light-skip", HTMLButtonElement),
  firstLightStart: requiredElement("first-light-start", HTMLButtonElement),
  firstLightTitle: requiredElement("first-light-title", HTMLElement),
  lifetimeDialog: requiredElement("lifetime-dialog", HTMLDialogElement),
  freshRun: requiredElement("fresh-run", HTMLButtonElement),
  hintButton: requiredElement("hint-button", HTMLButtonElement),
  journalBands: requiredElement("journal-bands", HTMLElement),
  journalButton: requiredElement("journal-button", HTMLButtonElement),
  journalClear: requiredElement("journal-clear", HTMLButtonElement),
  journalClearCancel: requiredElement("journal-clear-cancel", HTMLButtonElement),
  journalClearConfirm: requiredElement("journal-clear-confirm", HTMLButtonElement),
  journalClearWarning: requiredElement("journal-clear-warning", HTMLElement),
  journalClose: requiredElement("journal-close", HTMLButtonElement),
  journalDialog: requiredElement("journal-dialog", HTMLDialogElement),
  journalStatus: requiredElement("journal-status", HTMLElement),
  liveRegion: requiredElement("live-region", HTMLElement),
  learningDeckOptions: requiredElement("learning-deck-options", HTMLElement),
  levelCards: requiredElement("level-cards", HTMLElement),
  levelDialog: requiredElement("level-dialog", HTMLDialogElement),
  levelDialogBack2: requiredElement(
    "level-dialog-back-2",
    HTMLButtonElement
  ),
  levelDialogBack3: requiredElement(
    "level-dialog-back-3",
    HTMLButtonElement
  ),
  levelDialogNext1: requiredElement(
    "level-dialog-next-1",
    HTMLButtonElement
  ),
  levelDialogNext2: requiredElement(
    "level-dialog-next-2",
    HTMLButtonElement
  ),
  levelDialogProgress: requiredElement("level-dialog-progress", HTMLElement),
  practiceIntentionGuidance: requiredElement(
    "practice-intention-guidance",
    HTMLElement
  ),
  practiceIntentionOptions: requiredElement(
    "practice-intention-options",
    HTMLElement
  ),
  practiceIntentionStatus: requiredElement(
    "practice-intention-status",
    HTMLElement
  ),
  moves: requiredElement("moves-value", HTMLElement),
  newRun: requiredElement("new-run", HTMLButtonElement),
  pause: requiredElement("pause-run", HTMLButtonElement),
  pulse: requiredElement("pulse-action", HTMLButtonElement),
  pulseCount: requiredElement("pulse-count", HTMLElement),
  practiceDialog: requiredElement("practice-dialog", HTMLDialogElement),
  recordsButton: requiredElement("records-button", HTMLButtonElement),
  recordsClose: requiredElement("records-close", HTMLButtonElement),
  recordsDialog: requiredElement("records-dialog", HTMLDialogElement),
  replay: requiredElement("replay-run", HTMLButtonElement),
  resultDialog: requiredElement("result-dialog", HTMLDialogElement),
  resultKicker: requiredElement("result-kicker", HTMLElement),
  resultAccessNote: requiredElement("result-access-note", HTMLElement),
  resultAtlas: requiredElement("result-atlas", HTMLElement),
  resultEchoes: requiredElement("result-echoes", HTMLElement),
  resultMoves: requiredElement("result-moves", HTMLElement),
  resultPlaySeed: requiredElement("result-play-seed", HTMLButtonElement),
  resultPractice: requiredElement("result-practice", HTMLButtonElement),
  resultRank: requiredElement("result-rank", HTMLElement),
  resultSeed: requiredElement("result-seed", HTMLElement),
  resultSummary: requiredElement("result-summary", HTMLElement),
  resultTime: requiredElement("result-time", HTMLElement),
  resultTitle: requiredElement("result-title", HTMLElement),
  runState: requiredElement("run-state", HTMLElement),
  runRecords: requiredElement("run-records", HTMLOListElement),
  questHeadline: requiredElement("quest-headline", HTMLElement),
  questLevelName: requiredElement("quest-level-name", HTMLElement),
  questStage: requiredElement("quest-stage", HTMLElement),
  questSyncStatus: requiredElement("quest-sync-status", HTMLElement),
  questionHint: requiredElement("question-hint", HTMLElement),
  seedCopy: requiredElement("seed-copy", HTMLButtonElement),
  seedCopyHint: requiredElement("seed-copy-hint", HTMLElement),
  seedValue: requiredElement("seed-value", HTMLElement),
  skipCancel: requiredElement("skip-cancel", HTMLButtonElement),
  skipConfirm: requiredElement("skip-confirm", HTMLButtonElement),
  skipQuestion: requiredElement("skip-question", HTMLButtonElement),
  skipWarning: requiredElement("skip-warning", HTMLElement),
  skipWarningText: requiredElement("skip-warning-text", HTMLElement),
  sound: requiredElement("sound-toggle", HTMLButtonElement),
  storyLog: requiredElement("story-log", HTMLOListElement),
  time: requiredElement("time-value", HTMLElement),
  vitalityCount: requiredElement("vitality-count", HTMLElement),
  vitalityMeter: requiredElement("vitality-meter", HTMLElement),
  wardenReadout: requiredElement("warden-readout", HTMLElement),
  wardenGuild: requiredElement("warden-guild", HTMLElement),
  wardenState: requiredElement("warden-state", HTMLElement),
  echoBridgeLegend: requiredElement("echo-bridge-legend", HTMLLIElement),
  tideDoorLegend: requiredElement("tide-door-legend", HTMLLIElement),
  signalBellLegend: requiredElement("signal-bell-legend", HTMLLIElement),
  windwayLegend: requiredElement("windway-legend", HTMLLIElement)
};

const rawDailyParam = new URL(window.location.href).searchParams.get("daily");
/** @type {{ status: string, requestedDate: string | null }} */
shellState.dailyRequest = {
  status: rawDailyParam === null ? "none" : "pending",
  requestedDate: rawDailyParam
};
const locationSeed = seedFromLocation();
const storedQuestProgress = loadQuestProgress();
const normalizedLocationSeed =
  locationSeed === null ? null : normalizeSeed(locationSeed) || null;
/** @type {{ seed: string, levelId: string, labyrinthNumber: number, atlasRegionId?: string, rulesetRevision?: string }} */
const sharedLocationFacts = {
  seed: normalizedLocationSeed ?? "",
  levelId: getQuestLevel(levelFromLocation()).id,
  labyrinthNumber: labyrinthFromLocation() ?? 1
};
const sharedLocationRuleset =
  locationSeed === null
    ? null
    : rulesetFromLocation(sharedLocationFacts.labyrinthNumber) ??
      getClassicRunRuleset(sharedLocationFacts.labyrinthNumber);
if (sharedLocationRuleset) {
  sharedLocationFacts.atlasRegionId = sharedLocationRuleset.atlasRegionId;
  sharedLocationFacts.rulesetRevision = sharedLocationRuleset.revision;
}
shellState.activeRunLocator =
  shellState.dailyRequest.status === "none" ? loadActiveRunLocator() : null;
if (
  locationSeed !== null &&
  shellState.activeRunLocator &&
  !runLocatorMatches(shellState.activeRunLocator, sharedLocationFacts)
) {
  shellState.activeRunLocator = null;
}
if (
  shellState.dailyRequest.status === "none" &&
  shellState.activeRunLocator &&
  storedQuestProgress &&
  !shellState.activeRunLocator.pending &&
  (shellState.activeRunLocator.levelId !== storedQuestProgress.levelId ||
    shellState.activeRunLocator.labyrinthNumber !== storedQuestProgress.labyrinthNumber)
) {
  clearActiveRunLocator();
  shellState.activeRunLocator = null;
}
const locationLevel = getQuestLevel(
  locationSeed === null
    ? shellState.activeRunLocator?.levelId ?? storedQuestProgress?.levelId ?? "trail-scout"
    : levelFromLocation()
);
const locationLabyrinthNumber = locationSeed === null
  ? shellState.activeRunLocator?.labyrinthNumber ?? storedQuestProgress?.labyrinthNumber ?? 1
  : labyrinthFromLocation() ?? 1;
const storedLocationMatches =
  storedQuestProgress?.levelId === locationLevel.id &&
  storedQuestProgress.labyrinthNumber === locationLabyrinthNumber;
shellState.questProgress =
  storedQuestProgress && storedLocationMatches
    ? storedQuestProgress
    : createQuestProgress(
        locationLevel.id,
        locationLabyrinthNumber,
        undefined,
        learningDeckForNewQuest(storedQuestProgress)
      );
shellState.currentLevel = getQuestLevel(shellState.questProgress.levelId);
shellState.currentLabyrinthNumber = shellState.questProgress.labyrinthNumber;
const initialRuleset =
  shellState.activeRunLocator
    ? normalizeRunRuleset(
        rulesetIdentityFromLocator(shellState.activeRunLocator),
        shellState.currentLabyrinthNumber
      )
    : sharedLocationRuleset ??
      getQuestRunRuleset(shellState.currentLabyrinthNumber);
shellState.run = createRun(
  normalizedLocationSeed ?? shellState.activeRunLocator?.seed ?? createSeed(),
  {
    ...getLabyrinthConfig(shellState.currentLevel.id, shellState.currentLabyrinthNumber),
    ruleset:
      initialRuleset ?? getClassicRunRuleset(shellState.currentLabyrinthNumber)
  }
);
shellState.runActionLog = createRunActionLog();
shellState.run.status = "paused";
shellState.lanternJournal = createLanternJournal();
const failedQuestContinuityLoads = new Set();
const playerController = createPlayerController({
  getScorePartition: () => {
    const activeRun = readRequired("run");
    return {
      atlasRegionId: activeRun.ruleset.atlasRegionId,
      rulesetRevision: activeRun.ruleset.revision,
      regionLabel: getDifficultyBand(shellState.currentLabyrinthNumber).label,
      rulesetLabel: activeRun.ruleset.label
    };
  },
  onPaletteChange: () => renderer.render(readRequired("run")),
  onAuthenticationChange: handleAuthenticationChange,
  onIdentityEnd: clearActiveRunRecoveryForIdentityChange,
  onJournalChange: (journal) => {
    shellState.lanternJournal = journal;
    void syncPracticeOffer();
    if (elements.journalDialog.open) {
      void renderLanternJournal().catch(reportLanternJournalUnavailable);
    }
  },
  onJournalStatusChange: (message) => {
    shellState.lanternJournalStatus = message;
    elements.journalStatus.textContent = message;
  }
});
// Declared above createAccessSettingsContinuity because its onApply runs
// synchronously during construction and calls syncTrailCompass(), which reads
// these. syncTrailCompass itself is a hoisted function declaration, so only
// the bindings have to live up here to stay out of the temporal dead zone.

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
/** @param {import("./player/access-settings-view.js").AccessSettings} settings */
function renderAccessSettings(settings) {
  applyAccessSettings(settings);
  renderer.render(shellState.run);
  syncTrailCompass();
}
const createLoadedAccessSettingsContinuity = (
  /** @type {typeof import("./player/access-settings-continuity.js")} */ {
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
    import("./player/access-settings-continuity.js").then(
      createLoadedAccessSettingsContinuity
    ),
  () =>
    // @ts-expect-error Vite treats the query as a distinct retry chunk.
    import("./player/access-settings-continuity.js?retry=1").then(
      createLoadedAccessSettingsContinuity
    ),
  "Explorer Access Settings sync"
);
renderAccessSettings(loadAccessSettings());
const createLoadedQuestSyncShell = (
  /** @type {typeof import("./game/shell/quest-sync-shell.js")} */ {
    createQuestSyncShell
  }
) =>
  createQuestSyncShell({
    elements,
    getRun: () => readRequired("run"),
    isRunFinished: () => shellState.runFinished,
    getQuestProgress: () => readRequired("questProgress"),
    setQuestProgress: (progress) => {
      shellState.questProgress = progress;
    },
    setCurrentLevel: (level) => {
      shellState.currentLevel = level;
    },
    setCurrentLabyrinthNumber: (num) => {
      shellState.currentLabyrinthNumber = num;
    },
    setMustChooseLevel: (choose) => {
      shellState.mustChooseLevel = choose;
    },
    clearActiveRunLocatorRef: () => {
      shellState.activeRunLocator = null;
    },
    clearActiveRunLocator,
    setCompletedQuestIdle: (idle) => {
      shellState.completedQuestIdle = idle;
    },
    getDeferredCloudQuest: () => shellState.deferredCloudQuest,
    setDeferredCloudQuest: (deferred) => {
      shellState.deferredCloudQuest = deferred;
    },
    isFirstLightActiveOrPending: () =>
      shellState.firstLightEntryPending || shellState.activeFirstLight || shellState.firstLightHandoff,
    isDailyActiveOrRequested: () =>
      shellState.dailyRequest.status !== "none" || shellState.activeDaily !== null,
    isTerminalPresentationPending: () =>
      shellState.terminalPresentationPending ||
      (shellState.runFinished && !shellState.terminalOutcomeRemoved && !elements.resultDialog.open),
    isSyncSessionCurrent: (
      /** @type {number} */ authEpoch,
      /** @type {string | null} */ ownerId
    ) =>
      authEpoch === shellState.questSyncAuthEpoch &&
      playerController.getAuthenticatedUserId() === ownerId,
    hasActiveRun: () => shellState.activeRunLocator !== null,
    togglePause,
    updateInterface,
    announce,
    showEvent,
    startFreshRun,
    saveNextBoundaryLocator,
    loadQuestContinuityController: () => loadQuestContinuityController()
  });
const loadQuestSyncShell = lazyShellView(
  () =>
    import("./game/shell/quest-sync-shell.js").then(createLoadedQuestSyncShell),
  () =>
    import(
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      "./game/shell/quest-sync-shell.js?retry=1"
    ).then(createLoadedQuestSyncShell),
  "Cloud Quest sync"
);
const createLoadedRunFinishShell = (
  /** @type {typeof import("./game/shell/run-finish-shell.js")} */ {
    createRunFinishShell
  }
) =>
  createRunFinishShell({
    elements,
    playerController,
    getRun: () => readRequired("run"),
    isRunFinished: () => shellState.runFinished,
    markFirstLightSeen,
    getRunRecords: () => shellState.runRecords,
    ensureDailyShell,
    setRunResultState: (state) => {
      shellState.runResultState = state;
    },
    setPlaySeedTarget: (target) => {
      shellState.playSeedTarget = target;
    },
    setSimpleResultCard,
    showDemoAccountGate,
    updateInterface,
    formatTime,
    announce,
    showEvent,
    playMotion
  });
const loadRunFinishShell = lazyShellView(
  () =>
    import("./game/shell/run-finish-shell.js").then(createLoadedRunFinishShell),
  () =>
    import(
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      "./game/shell/run-finish-shell.js?retry=1"
    ).then(createLoadedRunFinishShell),
  "Run summary"
);
const createLoadedLifetimeView = (
  /** @type {typeof import("./player/lifetime-view.js")} */ { createLifetimeView }
) => createLifetimeView({ onUnlock: openLifetimeCheckout });
const loadLifetimeView = lazyShellView(
  () => import("./player/lifetime-view.js").then(createLoadedLifetimeView),
  // @ts-expect-error Vite treats the query as a distinct retry chunk.
  () => import("./player/lifetime-view.js?retry=1").then(createLoadedLifetimeView),
  "Lifetime Membership"
);
const loadRunRecordsView = lazyShellView(
  () => import("./game/shell/run-records-view.js"),
  // @ts-expect-error Vite treats the query as a distinct retry chunk.
  () => import("./game/shell/run-records-view.js?retry=1"),
  "Run Records"
);
const loadQuestAtlasOpener = lazyShellView(
  () => import("./game/shell/quest-atlas-opener.js"),
  // @ts-expect-error Vite treats the query as a distinct retry chunk.
  () => import("./game/shell/quest-atlas-opener.js?retry=1"),
  "Echo Atlas"
);
const loadRunReplayOpener = lazyShellView(
  () => import("./game/shell/run-replay-opener.js"),
  // @ts-expect-error Vite treats the query as a distinct retry chunk.
  () => import("./game/shell/run-replay-opener.js?retry=1"),
  "This Trail"
);
const loadLanternJournalRender = lazyShellView(
  () => import("./game/shell/lantern-journal-render.js"),
  // @ts-expect-error Vite treats the query as a distinct retry chunk.
  () => import("./game/shell/lantern-journal-render.js?retry=1"),
  "Lantern Journal",
  // The open flow announces once, so this only sets the copy it uses.
  (retrying) => {
    shellState.lanternJournalUiFailedTwice ||= retrying;
  }
);
const loadWorkshopOpener = lazyShellView(
  () => import("./game/shell/workshop-opener.js"),
  // @ts-expect-error Vite treats the query as a distinct retry chunk.
  () => import("./game/shell/workshop-opener.js?retry=1"),
  "Lantern Trail Workshop"
);
const loadAccessSettingsOpener = lazyShellView(
  () => import("./game/shell/access-settings-opener.js"),
  // @ts-expect-error Vite treats the query as a distinct retry chunk.
  () => import("./game/shell/access-settings-opener.js?retry=1"),
  "Explorer Access Settings"
);
const createLoadedDailyShell = (
  /** @type {typeof import("./game/shell/daily-shell.js")} */ {
    createDailyShell
  }
) =>
  createDailyShell({
    elements,
    playerController,
    lazyShellView,
    openDialog,
    togglePause,
    updateInterface,
    startRun,
    returnToQuest,
    announce,
    announceCopyResult,
    formatTime,
    errorStatus,
    setSimpleResultCard,
    getRun: () => readRequired("run"),
    getActiveDaily: () => shellState.activeDaily,
    getDailyRequest: () => shellState.dailyRequest,
    getRunActionLog: () => readRequired("runActionLog"),
    isRunActionLogOverflowed: () => shellState.runActionLogOverflowed
  });
const loadDailyShell = lazyShellView(
  () => import("./game/shell/daily-shell.js").then(createLoadedDailyShell),
  () =>
    // @ts-expect-error Vite treats the query as a distinct retry chunk.
    import("./game/shell/daily-shell.js?retry=1").then(createLoadedDailyShell),
  "Daily Shared Labyrinth"
);
const createLoadedLevelPickerShell = (
  /** @type {typeof import("./game/shell/level-picker-shell.js")} */ {
    createLevelPickerShell
  }
) =>
  createLevelPickerShell({
    elements,
    canvas,
    highestPublishedLevelNumber: HIGHEST_PUBLISHED_QUEST_LEVEL_NUMBER,
    getDefaultLearningDeckOption,
    getPublishedLearningDeckOption,
    learningDeckForNewQuest,
    getQuestProgress: () => readRequired("questProgress"),
    setQuestProgress: (progress) => {
      shellState.questProgress = progress;
    },
    setCurrentLabyrinthNumber: (num) => {
      shellState.currentLabyrinthNumber = num;
    },
    setMustChooseLevel: (choose) => {
      shellState.mustChooseLevel = choose;
    },
    isFirstLightActive: () => shellState.activeFirstLight,
    clearActiveFirstLight: () => {
      shellState.activeFirstLight = false;
    },
    isFirstLightHandoff: () => shellState.firstLightHandoff,
    startFirstLightHandoff: () => {
      shellState.firstLightHandoff = true;
    },
    clearFirstLightHandoff: () => {
      shellState.firstLightHandoff = false;
    },
    applyDeferredCloudQuest: applyPendingDeferredCloudQuest,
    clearDeferredCloudQuest: () => {
      shellState.deferredCloudQuest = null;
    },
    getRun: () => readRequired("run"),
    setRun: (nextRun) => {
      shellState.run = nextRun;
    },
    canOpenStartChoice,
    authorizeRunLocator,
    createFreshLocator,
    createRunAccessId,
    withRunAccessId,
    beginActiveRunRecovery,
    startRun,
    loadQuestContinuityController,
    openDialog,
    closeDialogs,
    announce
  });
const loadLevelPickerShell = lazyShellView(
  () =>
    import("./game/shell/level-picker-shell.js").then(
      createLoadedLevelPickerShell
    ),
  () =>
    import(
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      "./game/shell/level-picker-shell.js?retry=1"
    ).then(createLoadedLevelPickerShell),
  "Quest Level Picker"
);
/**
 * Loads one lazy shell view while marking the trigger busy and showing feedback.
 *
 * @template T
 * @param {HTMLElement | null} trigger
 * @param {() => Promise<T | null>} load
 * @param {string} label
 * @returns {Promise<T | null>}
 */
async function loadShellWithFeedback(trigger, load, label) {
  trigger?.setAttribute("aria-busy", "true");
  showEvent(`Loading ${label}…`);
  try {
    const shell = await load();
    if (!shell) {
      showEvent(`${label} is unavailable. Try again.`);
      return null;
    }
    return shell;
  } finally {
    trigger?.removeAttribute("aria-busy");
  }
}
/** @param {HTMLElement | null} [trigger] */
async function ensureDailyShell(trigger = null) {
  let shell = shellState.loadedDailyShell;
  if (!shell) {
    shell = await loadShellWithFeedback(
      trigger,
      () => loadDailyShell(),
      "Daily Shared Labyrinth"
    );
    shellState.loadedDailyShell = shell ?? shellState.loadedDailyShell;
  }
  if (shell && shellState.dailyRequest.status === "pending" && rawDailyParam !== null) {
    shellState.dailyRequest = shell.resolveDailyRequest(rawDailyParam);
  }
  return shell;
}
/** @param {boolean} [requireChoice] @param {HTMLElement | null} [trigger] */
async function openLevelPicker(requireChoice = false, trigger = null) {
  if (shellState.levelPickerOpenPending) {
    return false;
  }
  shellState.levelPickerOpenPending = true;
  try {
    const shell = await loadShellWithFeedback(
      trigger,
      () => loadLevelPickerShell(),
      "Quest Level Picker"
    );
    return shell ? await shell.openLevelPicker(requireChoice) : false;
  } finally {
    shellState.levelPickerOpenPending = false;
  }
}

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
shellState.runRecords = loadRunRecords();
shellState.bestEscapeRecord = bestEscape(shellState.runRecords);
shellState.lastTick = performance.now();
shellState.previousAuthUserId = playerController.getAuthenticatedUserId();
shellState.demoAccessPending = hasCompletedGuestDemo();
/** The end-card state of the last Quest Run; a late sign-in restores it after the demo gate. */
// Set before Unlock closes the dialog to resume a saved Run, so the owner
// link close listener starts nothing more. Without a saved Run it stays false
// and the listener opens the normal Run entry. A failed resume clears it.
shellState.mustChooseLevel =
  shellState.dailyRequest.status === "none" &&
  locationSeed === null &&
  shellState.activeRunLocator === null &&
  storedQuestProgress === null;
shellState.firstLightEntryPending =
  shellState.mustChooseLevel &&
  !shellState.demoAccessPending &&
  shouldOfferFirstLight();
if (
  shellState.dailyRequest.status === "none" &&
  !shellState.mustChooseLevel &&
  !shellState.activeRunLocator?.pending
) {
  shellState.questProgress = saveQuestProgress(shellState.questProgress);
}

export const gameReady = initializeRunEntry();
void gameReady.then(() => {
  if (new URL(window.location.href).searchParams.has("atlas")) {
    void showQuestAtlas(elements.atlasButton);
  }
});
void playerController.isAuthenticated().then(handleAuthenticationChange);
// The verification label belongs to the local Run Record, so it appears with
// the Record on boot rather than waiting for a reconnect that may not come.
requestAnimationFrame(tick);

document.addEventListener("keydown", (event) => {
  if (
    document.querySelector("dialog[open]") ||
    isNativeControl(event.target)
  ) {
    return;
  }
  const directions = /** @type {Partial<Record<string, Direction>>} */ ({
    ArrowUp: "up",
    w: "up",
    W: "up",
    ArrowRight: "right",
    d: "right",
    D: "right",
    ArrowDown: "down",
    s: "down",
    S: "down",
    ArrowLeft: "left",
    a: "left",
    A: "left"
  });
  // A held key repeats at the OS rate. Each repeat used to move the Explorer
  // and announce it, so a screen reader was read a wall of movement nobody
  // asked for. One press, one move.
  if (event.repeat) {
    // A repeat is still a game key: it must not scroll the board frame natively.
    if (directions[event.key] || event.key === "q" || event.key === "Q" || event.code === "Space") {
      event.preventDefault();
    }
    return;
  }
  const direction = directions[event.key];

  if (direction) {
    event.preventDefault();
    move(direction);
  } else if (event.key === "q" || event.key === "Q" || event.code === "Space") {
    event.preventDefault();
    usePulse({ viaKeyboard: true });
  } else if (event.key === "b" || event.key === "B") {
    event.preventDefault();
    ringBell();
  } else if (event.key === "Escape" || event.key === "p" || event.key === "P") {
    event.preventDefault();
    togglePause();
  }
});

document.querySelectorAll("[data-move]").forEach((button) => {
  button.addEventListener("click", () => {
    if (button instanceof HTMLElement) {
      move(/** @type {Direction | undefined} */ (button.dataset.move));
    }
  });
});

elements.pulse.addEventListener("click", () => usePulse());
elements.bell.addEventListener("click", ringBell);
elements.pause.addEventListener("click", togglePause);
elements.newRun.addEventListener("click", () => {
  if (shellState.activeDaily) {
    returnToQuest();
    return;
  }
  void openLevelPicker(
    Boolean(shellState.activeFirstLight || shellState.mustChooseLevel),
    elements.newRun
  );
});
// WebKit does not focus a clicked button, so name the opener.
elements.dailyButton.addEventListener("click", async () => {
  if (shellState.dailyActionPending) {
    return;
  }
  shellState.dailyActionPending = true;
  try {
    if (shellState.pendingQuestSyncEvent) {
      void replayPendingQuestSyncEvent();
    }
    const wasPendingDailyRequest =
      shellState.dailyRequest.status === "pending" && rawDailyParam !== null;
    const dailyShell = await ensureDailyShell(elements.dailyButton);
    if (!dailyShell) {
      return;
    }
    if (wasPendingDailyRequest) {
      if (shellState.dailyRequest.status === "current") {
        dailyShell.startDailyRun();
        return;
      }
      if (shellState.dailyRequest.status === "expired") {
        document.body.dataset.runMode = "daily";
        updateInterface();
      }
    }
    dailyShell.openDailyDialog(elements.dailyButton);
  } finally {
    shellState.dailyActionPending = false;
  }
});
elements.dailyClose.addEventListener("click", () => {
  shellState.loadedDailyShell?.closeDailyDialog();
});
elements.dailyDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  shellState.loadedDailyShell?.closeDailyDialog();
});
elements.dailyStart.addEventListener("click", async () => {
  if (shellState.dailyActionPending) {
    return;
  }
  shellState.dailyActionPending = true;
  try {
    const dailyShell = await ensureDailyShell(elements.dailyStart);
    dailyShell?.startDailyRun();
  } finally {
    shellState.dailyActionPending = false;
  }
});
elements.dailyCopy.addEventListener("click", () => {
  void shellState.loadedDailyShell?.copyDailyLink();
});
elements.dailyConstellationRetry.addEventListener("click", () => {
  shellState.loadedDailyShell?.retryConstellation();
});
elements.dailyBoardRetry.addEventListener("click", () => {
  shellState.loadedDailyShell?.retryVerifiedBoard();
});
elements.dailyReturn.addEventListener("click", returnToQuest);
elements.firstLightDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
});
elements.firstLightStart.addEventListener("click", () => {
  shellState.firstLightEntryPending = false;
  elements.firstLightDialog.close();
  startFirstLight();
});
elements.firstLightSkip.addEventListener("click", () => {
  markFirstLightSeen();
  shellState.firstLightEntryPending = false;
  shellState.firstLightHandoff = true;
  shellState.deferredCloudQuest = null;
  elements.firstLightDialog.close();
  void openLevelPicker(true, elements.firstLightSkip);
});
elements.firstLightReplay.addEventListener("click", () => {
  elements.levelDialog.close();
  startFirstLight();
});
elements.levelDialog.addEventListener("cancel", (event) => {
  if (shellState.mustChooseLevel) {
    event.preventDefault();
  }
});
elements.challengeDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
});
elements.challengeChoices.addEventListener("click", (event) => {
  const button =
    event.target instanceof Element
      ? event.target.closest("button[data-answer]")
      : null;
  if (!(button instanceof HTMLButtonElement) || !button.dataset.answer) {
    return;
  }
  if (shellState.activeFirstLight && !shellState.run.challenge?.hintRevealed) {
    return;
  }

  const question = shellState.run.challenge?.question;
  const correct = button.dataset.answer === question?.answerId;
  if (question && !shellState.activeFirstLight) {
    recordLearningOutcome(question, correct ? "correct" : "wrong");
  }
  clearPostAnswerEchoLens();
  let hasReviewedEchoLens = false;
  if (question) {
    try {
      const reviewedQuestion = normalizeQuestion(question);
      hasReviewedEchoLens = Boolean(
        reviewedQuestion.reviewedRevisionId && reviewedQuestion.echoLens
      );
    } catch {
      hasReviewedEchoLens = false;
    }
  }
  shellState.deferChallengeQuestionForLens =
    hasReviewedEchoLens && !correct && !shellState.activeFirstLight;
  transition({
    type: "answer-question",
    answerId: button.dataset.answer
  });
  if (question && !shellState.activeFirstLight) {
    void showPostAnswerEchoLens(
      question,
      shellState.deferChallengeQuestionForLens ? "challenge" : "trail"
    );
  }
});
elements.challengeEchoLensContinue.addEventListener("click", () => {
  shellState.deferChallengeQuestionForLens = false;
  clearPostAnswerEchoLens();
  elements.challengeQuestion.textContent = "Preparing your next question…";
  elements.challengeSource.textContent =
    "Opening the next reviewed question scroll…";
  void loadChallengeQuestion();
});
elements.hintButton.addEventListener("click", () => {
  if (shellState.run.challenge?.hintRevealed) {
    shellState.hintVisible = !shellState.hintVisible;
    syncChallengeDialog();
    return;
  }
  shellState.hintVisible = true;
  if (shellState.run.challenge?.question && !shellState.activeFirstLight) {
    recordLearningOutcome(shellState.run.challenge.question, "hint");
  }
  transition({ type: "reveal-hint" });
});
elements.skipQuestion.addEventListener("click", () => {
  if (shellState.activeFirstLight) {
    return;
  }
  if (shellState.run.freeQuestionSkipAvailable) {
    recordCurrentSkip();
    transition({ type: "skip-question" });
    return;
  }
  showSkipWarning();
});
elements.skipCancel.addEventListener("click", () => {
  hideSkipWarning();
  elements.skipQuestion.focus();
});
elements.skipConfirm.addEventListener("click", () => {
  if (shellState.activeFirstLight) {
    return;
  }
  hideSkipWarning();
  recordCurrentSkip();
  transition({ type: "skip-question" });
});
elements.atlasButton.addEventListener("click", () => {
  if (shellState.pendingQuestSyncEvent) {
    void replayPendingQuestSyncEvent();
  }
  void showQuestAtlas(elements.atlasButton);
});
elements.gateStagingSkip.addEventListener("click", () => {
  shellState.gateStagingComplete = true;
  elements.gateStagingSkip.hidden = true;
  syncChallengeDialog();
});

/**
 * @param {HTMLElement} trigger
 * @param {{ resumePausedRun?: boolean }} [options]
 */
async function showQuestAtlas(trigger, options) {
  const opener = await loadQuestAtlasOpener();
  if (!opener) return resumePausedRun(options?.resumePausedRun);
  await opener.showQuestAtlas(
    {
      getRun: () => readRequired("run"),
      getRunRecords: () => shellState.runRecords,
      getQuestProgress: () => readRequired("questProgress"),
      togglePause,
      announce,
      openRunReplay,
      openWorkshop
    },
    trigger,
    options
  );
}

/** @param {boolean} [resume] */
function resumePausedRun(resume) {
  if (resume && shellState.run.status === "paused") {
    togglePause();
  }
}

/**
 * @param {typeof shellState.runRecords[number]} record
 * @param {HTMLElement} trigger
 * @param {boolean} resumeRun
 */
async function openRunReplay(record, trigger, resumeRun) {
  const opener = await loadRunReplayOpener();
  if (!opener) return resumePausedRun(resumeRun);
  await opener.openRunReplay(
    { getRun: () => readRequired("run"), togglePause, announce },
    record,
    trigger,
    resumeRun
  );
}

elements.recordsButton.addEventListener("click", async () => {
  if (elements.recordsButton.hasAttribute("aria-busy")) {
    return;
  }
  elements.recordsButton.setAttribute("aria-busy", "true");
  const rendered = await renderRunRecords().finally(() =>
    elements.recordsButton.removeAttribute("aria-busy")
  );
  // A Warden challenge can start while the Records render loads.
  if (!rendered || shellState.run.status === "challenge") {
    return;
  }
  shellState.resumeAfterRecords = shellState.run.status === "active";
  if (shellState.resumeAfterRecords) {
    togglePause();
  }
  elements.recordsDialog.showModal();
});
// A keyboard/screen-reader user who has never opened Settings has no way to
// learn Trail Compass exists, since the region it controls stays
// `display: none` until enabled. This reuses the Settings button's own
// click handling rather than duplicating it.
elements.trailCompassDiscover.addEventListener("click", () => {
  elements.settingsButton.click();
});
// Held in memory: blocked storage must not stall the cycle on its fallback.
shellState.themeChoice = readThemeChoice();
function showThemeChoice() {
  elements.themeButton.dataset.choice = shellState.themeChoice;
  elements.themeButton.setAttribute(
    "aria-label",
    `Theme: ${shellState.themeChoice}. Switch to ${nextThemeChoice(shellState.themeChoice)}.`
  );
}
showThemeChoice();
elements.themeButton.addEventListener("click", () => {
  shellState.themeChoice = nextThemeChoice(shellState.themeChoice);
  applyThemeChoice(shellState.themeChoice);
  // The renderer observes data-theme and repaints once, so a render here paints the old palette.
  showThemeChoice();
});
onThemeChoiceChange((choice) => {
  shellState.themeChoice = choice;
  showThemeChoice();
});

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
        /** @type {import("./player/access-settings-view.js").AccessSettings} */ settings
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
elements.recordsClose.addEventListener("click", () => {
  elements.recordsDialog.close();
});
elements.recordsDialog.addEventListener("close", () => {
  if (shellState.resumeAfterRecords && shellState.run.status === "paused") {
    togglePause();
  }
  shellState.resumeAfterRecords = false;
});
elements.workshopButton.addEventListener("click", () => {
  void openWorkshop({
    levelId: shellState.currentLevel.id,
    difficultyBand: getDifficultyBand(shellState.currentLabyrinthNumber).id,
    origin: "play",
    trigger: elements.workshopButton
  });
});
elements.journalButton.addEventListener("click", () => {
  void openLanternJournal();
});
elements.journalClose.addEventListener("click", () => {
  elements.journalDialog.close();
});
elements.journalDialog.addEventListener("close", () => {
  elements.journalClearWarning.hidden = true;
  if (
    !shellState.reopenJournalAfterPractice &&
    elements.journalDialog.dataset.resumeRun === "true" &&
    shellState.run.status === "paused"
  ) {
    togglePause();
  }
  if (!shellState.reopenJournalAfterPractice) {
    delete elements.journalDialog.dataset.resumeRun;
  }
});
elements.journalBands.addEventListener("click", (event) => {
  const button =
    event.target instanceof Element
      ? event.target.closest("button[data-practice-question]")
      : null;
  if (!(button instanceof HTMLButtonElement)) return;
  const learningObjectiveId = button.dataset.objective ?? "";
  void openWorkshop({
    difficultyBand: button.dataset.band ?? "",
    learningObjectiveId,
    origin: "journal",
    trigger: button
  });
});
elements.journalClear.addEventListener("click", () => {
  elements.journalClearWarning.hidden = false;
  elements.journalClearConfirm.focus();
});
elements.journalClearCancel.addEventListener("click", () => {
  elements.journalClearWarning.hidden = true;
  elements.journalClear.focus();
});
elements.journalClearConfirm.addEventListener("click", () => {
  elements.journalClearWarning.hidden = true;
  playerController.clearLanternJournal();
  void renderLanternJournal().catch(reportLanternJournalUnavailable);
  elements.journalClose.focus();
});
elements.resultPractice.addEventListener("click", () => {
  void openFirstPractice();
});

/** @param {{ resumePausedRun?: boolean }} [options] */
async function openLanternJournal({ resumePausedRun = false } = {}) {
  if (shellState.journalOpenPending) {
    return;
  }
  shellState.journalOpenPending = true;
  try {
    const pauseForJournal = shellState.run.status === "active";
    if (pauseForJournal || resumePausedRun) {
      elements.journalDialog.dataset.resumeRun = "true";
    }
    if (pauseForJournal) {
      togglePause();
    }
    await renderLanternJournal();
    openDialog(elements.journalDialog);
  } catch {
    if (
      elements.journalDialog.dataset.resumeRun === "true" &&
      shellState.run.status === "paused"
    ) {
      togglePause();
    }
    delete elements.journalDialog.dataset.resumeRun;
    reportLanternJournalUnavailable();
    return;
  } finally {
    shellState.journalOpenPending = false;
  }
}

async function renderLanternJournal() {
  const { projectLanternJournal } = await loadLanternJournalUi();
  const view = await loadLanternJournalRender();
  if (!view) {
    throw new Error("The Journal view is unavailable.");
  }
  view.renderLanternJournal(
    {
      status: elements.journalStatus,
      clear: elements.journalClear,
      bands: elements.journalBands
    },
    shellState.lanternJournalStatus ||
      (playerController.getAuthenticatedUserId()
        ? "Signed in: Journal entries sync with this account."
        : "Guest Journal: entries stay on this device."),
    projectLanternJournal(shellState.lanternJournal)
  );
}

/**
 * @param {{
 *   levelId?: string,
 *   difficultyBand: string,
 *   learningObjectiveId?: string,
 *   origin: "play" | "journal" | "atlas",
 *   trigger: HTMLElement,
 *   resumePausedRun?: boolean
 * }} selection
 */
async function openWorkshop(selection) {
  const opener = await loadWorkshopOpener();
  if (!opener) {
    if (selection.origin === "atlas") {
      return showQuestAtlas(elements.workshopButton, selection);
    }
    return;
  }
  await opener.openWorkshop(
    {
      getRun: () => readRequired("run"),
      togglePause,
      announce,
      journalDialog: elements.journalDialog,
      practiceDialog: elements.practiceDialog,
      workshopButton: elements.workshopButton,
      setReopenJournal: (/** @type {boolean} */ reopen) => {
        shellState.reopenJournalAfterPractice = reopen;
      },
      openLanternJournal,
      showQuestAtlas,
      recordLearningOutcome
    },
    selection
  );
}

async function openFirstPractice() {
  const { projectLanternJournal } = await loadLanternJournalUi();
  const objective = projectLanternJournal(shellState.lanternJournal).bands
    .flatMap((band) => band.objectives)
    .find((entry) => entry.status === "practice-ready");
  if (!objective) return;
  await openWorkshop({
    difficultyBand: objective.difficultyBand,
    learningObjectiveId: objective.learningObjectiveId,
    origin: "play",
    trigger: elements.resultPractice
  });
}

async function syncPracticeOffer() {
  try {
    const { projectLanternJournal } = await loadLanternJournalUi();
    const hasPractice = projectLanternJournal(shellState.lanternJournal).bands
      .some((band) =>
        band.objectives.some(
          (objective) => objective.status === "practice-ready"
        )
      );
    elements.resultPractice.hidden = !hasPractice;
  } catch {
    elements.resultPractice.hidden = true;
  }
}

function loadLanternJournalUi() {
  if (!shellState.lanternJournalUiPromise) {
    const retrying = shellState.lanternJournalUiRetry;
    /** @type {Promise<typeof import("./learning/lantern-journal-ui.js")>} */
    let journalUiModule;
    if (retrying) {
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      journalUiModule = import("./learning/lantern-journal-ui.js?retry=1");
    } else {
      journalUiModule = import("./learning/lantern-journal-ui.js");
    }
    shellState.lanternJournalUiRetry = true;
    shellState.lanternJournalUiPromise = journalUiModule.catch((error) => {
      shellState.lanternJournalUiPromise = null;
      shellState.lanternJournalUiFailedTwice ||= retrying;
      throw error;
    });
  }
  return shellState.lanternJournalUiPromise;
}

function reportLanternJournalUnavailable() {
  const message = shellState.lanternJournalUiFailedTwice
    ? "Lantern Journal is temporarily unavailable. Reload to try again."
    : "Lantern Journal is temporarily unavailable. Try again.";
  elements.journalStatus.textContent = message;
  announce(message);
  showEvent(message);
}

function recordCurrentSkip() {
  if (shellState.run.challenge?.question && !shellState.activeFirstLight) {
    recordLearningOutcome(shellState.run.challenge.question, "skip");
  }
}
elements.runRecords.addEventListener("click", async (event) => {
  const button =
    event.target instanceof Element
      ? event.target.closest("button[data-seed]")
      : null;
  if (
    !(button instanceof HTMLButtonElement) ||
    !button.dataset.seed
  ) {
    return;
  }

  if (button.dataset.recordAction === "watch") {
    const record = shellState.runRecords[Number(button.dataset.recordIndex)];
    if (!record?.replay) {
      announce(
        "This Trail is missing or corrupt. Play This Seed is still available."
      );
      return;
    }
    const resumeRun = shellState.resumeAfterRecords;
    shellState.resumeAfterRecords = false;
    elements.recordsDialog.close();
    await openRunReplay(record, elements.recordsButton, resumeRun);
    return;
  }

  if (button.dataset.recordAction === "replay") {
    if (shellState.runRecordReplayPending) {
      return;
    }
    shellState.runRecordReplayPending = true;
    try {
      const ownerId = playerController.getAuthenticatedUserId();
      const record = shellState.runRecords[Number(button.dataset.recordIndex)];
      const shell = await loadShellWithFeedback(
        button,
        () => loadLevelPickerShell(),
        "Quest Level Picker"
      );
      if (!shell || playerController.getAuthenticatedUserId() !== ownerId) {
        return;
      }
      await shell.startRecordedLabyrinth(
        button.dataset.level ?? "trail-scout",
        Number(button.dataset.labyrinth ?? 1),
        button.dataset.seed ?? "",
        {
          atlasRegionId: button.dataset.region,
          revision: button.dataset.ruleset
        },
        record?.questId
      );
    } finally {
      shellState.runRecordReplayPending = false;
    }
    return;
  }

  if (button.dataset.recordAction === "copy") {
    const view = await loadRunRecordsView();
    if (view) {
      await view.copyRecordShareLink(button, announce);
    }
  }
});
elements.freshRun.addEventListener("click", async () => {
  if (shellState.resultCardStartPending) {
    return;
  }
  if (shellState.activeDaily) {
    const dailyShell = await ensureDailyShell(elements.freshRun);
    dailyShell?.startDailyRun();
    return;
  }
  if (shellState.activeFirstLight) {
    if (shellState.run.status === "won") {
      startFirstLight();
      return;
    }
    void openLevelPicker(true);
    return;
  }
  void openLevelPicker();
});
elements.replay.addEventListener("click", async () => {
  const action = elements.replay.dataset.resultAction;
  if (action === "first-light-retry") {
    startFirstLight();
    return;
  }
  if (action === "first-light-levels") {
    await openLevelPicker(true);
    return;
  }
  if (action === "create-account") {
    await requestDemoAccount();
    return;
  }
  if (action === "continue" || action === "retry") {
    await runResultCardStart(() => startFreshRun());
    return;
  }
  if (action === "dismiss-access") {
    elements.resultDialog.close();
    return;
  }
  if (action === "daily-return") {
    returnToQuest();
    return;
  }
  await openLevelPicker();
});
elements.resultPlaySeed.addEventListener("click", async () => {
  const target = shellState.playSeedTarget;
  if (!target) {
    return;
  }
  await runResultCardStart(async () => {
    try {
      // startRun closes the card. A refused start keeps the card open, so the player can choose again.
      await startSharedRun(
        target.seed,
        target.levelId,
        target.labyrinthNumber,
        false,
        undefined,
        target.ruleset
      );
    } catch {
      const failed = "That seed could not start. Try Retry Labyrinth.";
      announce(failed);
      showEvent(failed);
    }
  });
});

/**
 * Runs one start from the result card at a time. Each start overwrites the
 * shared active-run locator during admission, so a second start must wait.
 * @param {() => Promise<unknown>} start
 */
async function runResultCardStart(start) {
  if (shellState.resultCardStartPending) {
    return;
  }
  const buttons = [elements.replay, elements.freshRun, elements.resultPlaySeed];
  shellState.resultCardStartPending = true;
  for (const button of buttons) {
    button.disabled = true;
  }
  try {
    await start();
  } finally {
    shellState.resultCardStartPending = false;
    for (const button of buttons) {
      button.disabled = false;
    }
  }
}
elements.sound.addEventListener("click", async () => {
  const enabled = await loadAudio()
    .then((loadedAudio) => loadedAudio.toggle())
    .catch(() => false);
  elements.sound.textContent = enabled ? "Sound on" : "Sound off";
  elements.sound.setAttribute("aria-pressed", String(enabled));
});
elements.seedCopy.addEventListener("click", async () => {
  if (shellState.activeFirstLight) {
    announce("First Light uses one fixed practice seed and has no share link.");
    return;
  }
  /** @type {Promise<void> | null} */
  let dailyWrite = null;
  try {
    // Start the Daily write before any await: WebKit drops the click's user activation.
    dailyWrite = shellState.activeDaily && shellState.loadedDailyShell
      ? shellState.loadedDailyShell.writeDailyLink()
      : null;
    dailyWrite?.catch(() => {});
    const { copySeedLink } = await import("./game/echo-postcard.js");
    await copySeedLink({
      dailyWrite,
      run: shellState.run,
      levelId: shellState.currentLevel.id,
      labyrinthNumber: shellState.currentLabyrinthNumber,
      announce,
      showEvent
    });
  } catch {
    const failed = `Echo Postcard copy failed. Current seed ${shellState.run.seed}.`;
    if (dailyWrite) {
      await announceCopyResult(
        dailyWrite,
        { copied: "Today’s Daily link copied.", failed },
        announce
      );
    } else {
      announce(failed);
    }
  }
});

canvas.addEventListener("pointerdown", (event) => {
  shellState.touchStart = { x: event.clientX, y: event.clientY };
  try {
    canvas.setPointerCapture(event.pointerId);
  } catch {
    // Synthetic pointer events and older browsers may not expose capture.
  }
});
canvas.addEventListener("pointerup", (event) => {
  if (!shellState.touchStart) {
    return;
  }
  const deltaX = event.clientX - shellState.touchStart.x;
  const deltaY = event.clientY - shellState.touchStart.y;
  shellState.touchStart = null;
  if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < 24) {
    canvas.focus();
    return;
  }
  move(Math.abs(deltaX) > Math.abs(deltaY)
    ? deltaX > 0 ? "right" : "left"
    : deltaY > 0 ? "down" : "up");
});

// One observer on the board frame covers the window, the layout and the Neatline margin. One frame coalesces the bursts.
function scheduleBoardRepaint() {
  if (shellState.boardFrameRepaint) return;
  shellState.boardFrameRepaint = requestAnimationFrame(() => {
    shellState.boardFrameRepaint = 0;
    renderer.render(shellState.run);
  });
}
new ResizeObserver(scheduleBoardRepaint).observe(elements.canvasFrame);

// A move to a screen with another pixel ratio changes the tile floor, and the frame size can stay the same.
function watchPixelRatio() {
  matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener("change", () => {
    scheduleBoardRepaint();
    watchPixelRatio();
  }, { once: true });
}
watchPixelRatio();

// The fonts load lazily and `fonts.ready` can resolve early, so the board repaints once the Grid and body fonts settle.
// The catch covers the load only: a render error stays visible.
void renderer.loadFonts().catch(() => {}).then(() => renderer.render(shellState.run));

window.addEventListener("online", () => {
  void replayPendingQuestSyncEvent();
  void loadOfflineContinuityBridge()
    .then((bridge) => bridge.online())
    .catch(() => null)
    .then(() => loadQuestContinuityController("online"))
    .then((controller) => controller?.retry(loadQuestProgress()) ?? false)
    .catch(() => {});
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden && shellState.run.status === "active") {
    togglePause();
  }
});

async function loadActiveRunRecoveryModule() {
  if (!shellState.activeRunRecoveryModulePromise) {
    shellState.activeRunRecoveryModulePromise = import(
      "./game/active-run-recovery.js"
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
  shellState.trailCompassPromise ??= import("./game/trail-compass.js")
    .then((module) => {
      if (!shellState.trailCompassActive) {
        shellState.trailCompassPromise = undefined;
        return null;
      }
      shellState.trailCompassController = module.createTrailCompass({
        getRun: () => readRequired("run"),
        announce,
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
    "./classroom/class-expedition-play.js"
  )
    .then((module) =>
      module.createClassExpeditionPlay({
        playerController,
        announce,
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
  announce(`${prefix} ${message}`.trim());
  showEvent(message);
}

function reportActiveRunRecoveryScrubFailed() {
  const message =
    "This device could not erase the old Quest checkpoint. Clear this site's data before another player uses this device.";
  announce(message);
  showEvent(message);
}

/** @param {Parameters<typeof startRun>[0]} locator */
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

/** @param {Parameters<typeof startRun>[0]} locator */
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
      shellState.lastTick = performance.now();
      if (shellState.run.status === "paused") {
        transition({ type: "pause" });
        canvas.focus({ preventScroll: true });
      } else {
        shellState.hintVisible = Boolean(shellState.run.challenge?.hintRevealed);
        syncChallengeDialog();
      }
      announce("Campfire checkpoint continued.");
      showEvent("Campfire checkpoint continued.");
    },
    onRestart: async () => {
      const cleared = shellState.activeRunRecoveryController?.clear();
      if (cleared?.status === "unavailable") {
        reportActiveRunRecoveryUnavailable();
      }
      await startFreshRun(true);
      if (shellState.activeRunRecoveryUnavailableReported) {
        reportActiveRunRecoveryUnavailable(true);
      }
    }
  });
  shellState.campfireResumeView.show(shellState.run, {
    levelName: shellState.currentLevel.name,
    learningDeckName: currentLearningDeckOption().label,
    labyrinthNumber: shellState.currentLabyrinthNumber
  });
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
 * @param {import("./game/shell/daily-shell.js").DailyContract | null} [daily]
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
  shellState.lastTick = performance.now();
  shellState.questionRequestKey = "";
  shellState.runFinished = false;
  shellState.terminalOutcomePromise = null;
  shellState.terminalOutcomeRemoved = false;
  shellState.storyEntries = [];
  hideSkipWarning();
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
  if (recoveredRun) {
    announce("Campfire checkpoint found. Choose Continue Run or Restart Run.");
    showEvent("Campfire checkpoint found. The Run remains paused.");
    return;
  }
  canvas.focus({ preventScroll: true });
  announce(
    daily
      ? `Today’s shared Labyrinth for ${daily.date} UTC. ${echoesRemain(shellState.run.echoes.length)}`
      : `${shellState.currentLevel.name}, Labyrinth ${shellState.currentLabyrinthNumber} of ${QUEST_LABYRINTH_COUNT}. ${echoesRemain(shellState.run.echoes.length)}`
  );
  showEvent(
    daily
      ? "Today’s Daily is ready. Find the Echoes."
      : `Labyrinth ${shellState.currentLabyrinthNumber} ready. Find the Echoes.`
  );
  if (shellState.lifetimeReturnConfirmed) {
    shellState.lifetimeReturnConfirmed = false;
    announce("Lifetime access unlocked. Your saved Run is ready.");
    showEvent("Lifetime access unlocked. Your saved Run is ready.");
  }
  if (!daily && shellState.activeRunRecoveryUnavailableReported) {
    reportActiveRunRecoveryUnavailable(true);
  }
}

function startFirstLight() {
  shellState.firstLightEntryPending = false;
  shellState.firstLightHandoff = false;
  shellState.deferredCloudQuest = null;
  shellState.activeFirstLight = true;
  shellState.activeDaily = null;
  shellState.runResultState = null;
  shellState.mustChooseLevel = false;
  shellState.completedQuestIdle = false;
  document.body.dataset.runMode = "first-light";
  shellState.currentLevel = getQuestLevel("bright-start");
  shellState.currentLabyrinthNumber = 1;
  shellState.run = createFirstLightRun();
  shellState.runActionLog = createRunActionLog();
  shellState.runActionLogOverflowed = false;
  shellState.pendingRunReplay = null;
  shellState.lastTick = performance.now();
  shellState.questionRequestKey = "";
  shellState.runFinished = false;
  shellState.terminalOutcomePromise = null;
  shellState.terminalOutcomeRemoved = false;
  shellState.hintVisible = false;
  shellState.storyEntries = [];
  hideSkipWarning();
  addStory(
    "First Light begins. Recover one Echo, outsmart one Warden, then reach the Gate.",
    "start"
  );
  for (const dialog of [
    elements.firstLightDialog,
    elements.levelDialog,
    elements.resultDialog,
    elements.recordsDialog,
    elements.challengeDialog,
    elements.dailyDialog
  ]) {
    if (dialog.open) {
      dialog.close();
    }
  }
  shellState.loadedDailyShell?.clearDialogState();
  updateInterface();
  canvas.focus({ preventScroll: true });
  announce(
    "First Light. One Echo and one Warden stand between you and the Gate."
  );
  showEvent("First Light is ready. Follow the passage to the Echo.");
}

function openFirstLightOffer() {
  openDialog(elements.firstLightDialog);
  requestAnimationFrame(() => {
    elements.firstLightTitle.focus({ preventScroll: true });
  });
}

/** @param {boolean} [skipLifetimeReturn] true after a Lifetime view that never loaded */
async function initializeRunEntry(skipLifetimeReturn = false) {
  if (rawDailyParam !== null) {
    const dailyShell = await ensureDailyShell();
    if (!dailyShell) {
      announce("Daily Labyrinth is unavailable. Choose Daily to retry.");
      showEvent("Daily Labyrinth is unavailable. Choose Daily to retry.");
      return;
    }
    shellState.dailyRequest = dailyShell.resolveDailyRequest(rawDailyParam);
    if (shellState.dailyRequest.status === "current") {
      dailyShell.startDailyRun();
      return;
    }
    if (shellState.dailyRequest.status === "expired") {
      document.body.dataset.runMode = "daily";
      updateInterface();
      dailyShell.openDailyDialog();
      return;
    }
  }
  // The kept Checkout Session waits for the next Unlock, so Run entry must not confirm it again.
  if (!skipLifetimeReturn && !(await resolveLifetimeReturn())) {
    shellState.firstLightEntryPending = false;
    return;
  }
  if (shellState.lifetimeReturnConfirmed && shellState.activeRunLocator !== null) {
    await resumePendingRun();
    return;
  }
  if (locationSeed !== null || shellState.activeRunLocator !== null) {
    const locator = shellState.activeRunLocator;
    if (new URL(window.location.href).searchParams.get("postcard") === "1") {
      const { parseEchoPostcard } = await import("./game/echo-postcard.js");
      shellState.echoPostcardRequest = parseEchoPostcard(new URL(window.location.href));
    }
    const sharedParametersNeedNotice =
      locationSeed !== null && hasInvalidSharedParameters();
    await startSharedRun(
      normalizedLocationSeed ?? locator?.seed ?? shellState.run.seed,
      shellState.currentLevel.id,
      shellState.currentLabyrinthNumber,
      sharedParametersNeedNotice,
      locator?.runId,
      locator
        ? rulesetIdentityFromLocator(locator)
        : sharedLocationRuleset
    );
    return;
  }
  if (storedQuestProgress !== null) {
    if (storedQuestProgress.complete) {
      shellState.completedQuestIdle = true;
      updateInterface();
      announce("Quest complete. Your restored Echo Atlas has all five Sigils.");
      showEvent("Quest complete. Open the Atlas or start a New Quest.");
      return;
    }
    await startFreshRun();
    return;
  }
  if (shellState.mustChooseLevel) {
    if (shellState.firstLightEntryPending) {
      openFirstLightOffer();
      return;
    }
    await openLevelPicker(true);
  }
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
    "./game/offline-continuity-bridge.js"
  )
    .then(({ createOfflineContinuityBridge }) =>
      createOfflineContinuityBridge(
        playerController,
        elements.challengeSource,
        () =>
          shellState.activeRunLocator
            ? { ...shellState.activeRunLocator, questId: readRequired("questProgress").questId }
            : null,
        () => readRequired("run"),
        () => shellState.activeFirstLight,
        () => shellState.activeDaily !== null,
        () => navigator.onLine,
        announce,
        showEvent,
        updateInterface,
        transition,
        () => shellState.campfireResumeView?.close(),
        () => {
          if (elements.resultDialog.open) {
            elements.resultDialog.close();
          }
        },
        loadChallengeQuestion,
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
          transition({ type: "provide-question", question });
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

function returnToQuest() {
  window.location.assign("/play");
}

/** @param {boolean} [replaceRunIdentity] */
async function startFreshRun(replaceRunIdentity = false) {
  await applyPendingDeferredCloudQuest();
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
  if (!(await authorizeRunLocator(locator))) {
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
  if (!legacyOwnRun && !(await authorizeRunLocator(locator))) {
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
      announce(notice);
      showEvent(notice);
      if (shellState.activeRunRecoveryUnavailableReported) {
        reportActiveRunRecoveryUnavailable(true);
      }
      return true;
    }
    // A refused replacement keeps the admitted legacy Run and its checkpoint.
    if (!savedLocator || !canRecover) return false;
    shellState.activeRunLocator = saveActiveRunLocator(savedLocator);
  }
  if (legacyOwnRun && !(await authorizeRunLocator(locator))) {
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
    announce("This share link was adjusted to a safe Labyrinth.");
    showEvent("This share link was adjusted to a safe Labyrinth.");
  }
  if (shellState.echoPostcardRequest) {
    announce(
      "Echo Postcard opened. This is normal play from a seed-only invitation."
    );
    showEvent(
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

const MIXED_FALLBACK_KEY = "echo-maze:quest-mixed-fallback:v1";

/**
 * The notice element is written on every exit path, so a previous Quest's
 * banner can never survive into an unrelated Challenge.
 *
 * @param {string} notice
 */
function renderMixedTrailNotice(notice) {
  elements.challengeNotice.textContent = notice;
  elements.challengeNotice.hidden = !notice;
}

/**
 * A focused Deck publishes a finite reviewed pool per Region, so a Quest
 * always outruns it and continues on Mixed Trail content. The Explorer hears
 * that once per Quest — the Deck they chose does not change.
 *
 * Claiming is a side effect: the first call for a Quest records the marker and
 * returns the notice, every later call returns "". Call it only for the
 * response actually shown, never speculatively inside the retry loop.
 */
function claimMixedTrailNotice() {
  try {
    if (localStorage.getItem(MIXED_FALLBACK_KEY) === shellState.questProgress.questId) {
      return "";
    }
    localStorage.setItem(MIXED_FALLBACK_KEY, shellState.questProgress.questId);
  } catch {
    // Storage refusal must not silence the notice, only its memory.
  }
  return `${currentLearningDeckOption().label} is out of reviewed Questions here. Mixed Trail continues this Quest.`;
}

/**
 * A Quest replaced without the picker keeps the Explorer's standing Deck
 * choice, pinned to that Deck's current published revision.
 *
 * @param {{ learningDeckId?: string } | null | undefined} source
 */
function learningDeckForNewQuest(source) {
  return (
    getPublishedLearningDeckOption(source?.learningDeckId) ??
    getDefaultLearningDeckOption()
  );
}

function currentLearningDeckOption() {
  // Resolved by Deck, not by revision: a Quest keeps the revision it pinned,
  // so a republished Deck must still name itself truthfully while rendering.
  const learningDeck = getPublishedLearningDeckOption(
    shellState.questProgress.learningDeckId
  );
  if (!learningDeck) {
    throw new Error("Current Quest Learning Deck is unavailable.");
  }
  return learningDeck;
}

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
        import("./player/lifetime-view.js").catch(() => {})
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
 * One cached import per shell view. A failed import resets the promise,
 * announces a notice once, and the next call imports the `?retry=1` chunk.
 * A call that joins a pending import stays silent.
 * @template T
 * @param {() => Promise<T>} first
 * @param {() => Promise<T>} retry
 * @param {string} name
 * @param {(retrying: boolean) => void} [onFail] replaces the notice when the caller shows its own
 * @returns {(note?: string) => Promise<T | null>} note: text after "Try again"
 */
function lazyShellView(first, retry, name, onFail) {
  /** @type {Promise<T> | null} */
  let promise = null;
  let retried = false;
  return async (note = "") => {
    // Only the call that starts the import can announce its failure.
    const retrying = !promise && retried;
    promise ??= retrying ? retry() : first();
    retried = true;
    const loading = promise;
    try {
      return await loading;
    } catch {
      if (promise === loading) {
        promise = null;
        if (onFail) {
          onFail(retrying);
        } else {
          announce(
            `${name} is unavailable. ${
              retrying ? "Reload to try again." : `Try again${note}.`
            }`
          );
        }
      }
      return null;
    }
  };
}

/** @returns {Promise<boolean>} */
async function renderRunRecords() {
  const view = await loadRunRecordsView();
  return (
    view?.renderRunRecords(elements.runRecords, shellState.runRecords, {
      formatTime,
      formatRunRulesetLabel,
      announce
    }) ?? false
  );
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
    void initializeRunEntry(keepSession);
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
    void renderRunRecords();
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

function clearActiveRunRecoveryForIdentityChange() {
  scrubOfflineState();
  return loadOfflineContinuityBridge().then((bridge) =>
    bridge.clearState({
      scrub: scrubRunReplays,
      refresh: () => {
        shellState.runRecords = loadRunRecords();
        shellState.bestEscapeRecord = bestEscape(shellState.runRecords);
        if (elements.recordsDialog.open) {
          void renderRunRecords();
        }
      },
      recovery: shellState.activeRunRecoveryController,
      report: reportActiveRunRecoveryScrubFailed,
      setActive: (active) => {
        shellState.offlineContinuityActive = active;
      },
      announce,
      showEvent
    })
  );
}

async function applyPendingDeferredCloudQuest() {
  if (!shellState.deferredCloudQuest) {
    return;
  }
  const syncShell = await loadQuestSyncShell();
  syncShell?.applyDeferredCloudQuest();
}

/**
 * @param {{ kind: "conflict" | "progress", ownerId: string | null, authEpoch: number, conflict?: any, progress?: any, source?: "cloud" | "merged" }} event
 */
async function dispatchQuestSyncEvent(event) {
  const syncShell = await loadQuestSyncShell();
  if (
    event.authEpoch !== shellState.questSyncAuthEpoch ||
    playerController.getAuthenticatedUserId() !== event.ownerId
  ) {
    return;
  }
  if (!syncShell) {
    shellState.pendingQuestSyncEvent = event;
    announce("Cloud Quest sync is unavailable. Try again.");
    showEvent("Cloud Quest sync is unavailable. Try again.");
    return;
  }
  if (shellState.pendingQuestSyncEvent?.authEpoch === event.authEpoch) {
    shellState.pendingQuestSyncEvent = null;
  }
  if (event.kind === "conflict") {
    syncShell.showQuestConflict(event.conflict, {
      authEpoch: event.authEpoch,
      ownerId: event.ownerId
    });
    return;
  }
  syncShell.receiveCloudQuestProgress(event.progress, event.source ?? "cloud");
}

async function replayPendingQuestSyncEvent() {
  const event = shellState.pendingQuestSyncEvent;
  if (
    !event ||
    event.authEpoch !== shellState.questSyncAuthEpoch ||
    playerController.getAuthenticatedUserId() !== event.ownerId
  ) {
    return;
  }
  shellState.pendingQuestSyncEvent = null;
  await dispatchQuestSyncEvent(event);
}

/**
 * @param {"initial" | "new-quest" | "terminal" | "online"} [loadKind]
 * @returns {Promise<QuestContinuityController | null>}
 */
function loadQuestContinuityController(loadKind = "initial") {
  if (shellState.questContinuityControllerPromise) {
    if (loadKind === shellState.questContinuityLoadKind || loadKind === "initial") {
      return shellState.questContinuityControllerPromise;
    }
    return shellState.questContinuityControllerPromise.then((controller) =>
      controller ?? loadQuestContinuityController(loadKind)
    );
  }
  if (failedQuestContinuityLoads.has(loadKind)) {
    return Promise.resolve(null);
  }
  /** @type {Promise<typeof import("./player/quest-continuity-controller.js")>} */
  let controllerModule;
  if (loadKind === "new-quest") {
    // @ts-expect-error Vite treats the query as a separate retryable chunk.
    controllerModule = import("./player/quest-continuity-controller.js?retry=new-quest");
  } else if (loadKind === "terminal") {
    // @ts-expect-error Vite treats the query as a separate retryable chunk.
    controllerModule = import("./player/quest-continuity-controller.js?retry=terminal");
  } else if (loadKind === "online") {
    // @ts-expect-error Vite treats the query as a separate retryable chunk.
    controllerModule = import("./player/quest-continuity-controller.js?retry=online");
  } else {
    controllerModule = import("./player/quest-continuity-controller.js");
  }
  shellState.questContinuityLoadKind = loadKind;
  const loading = controllerModule.then(({
      createQuestContinuityController
    }) => {
      shellState.questContinuityController = createQuestContinuityController({
        loadCloud: () => playerController.getCloudQuestProgress(),
        saveCloud: (progress, revision) =>
          playerController.saveCloudQuestProgress(progress, revision),
        onConflict: (/** @type {any} */ conflict) => {
          void dispatchQuestSyncEvent({
            kind: "conflict",
            ownerId: playerController.getAuthenticatedUserId(),
            authEpoch: shellState.questSyncAuthEpoch,
            conflict
          });
        },
        onProgress: (/** @type {any} */ progress, /** @type {"cloud" | "merged"} */ source) => {
          void dispatchQuestSyncEvent({
            kind: "progress",
            ownerId: playerController.getAuthenticatedUserId(),
            authEpoch: shellState.questSyncAuthEpoch,
            progress,
            source
          });
        },
        onStatus: renderQuestSyncStatus,
        fossils: playerController
      });
      return shellState.questContinuityController;
    }).catch(() => {
      failedQuestContinuityLoads.add(loadKind);
      if (shellState.questContinuityControllerPromise === loading) {
        shellState.questContinuityControllerPromise = null;
        shellState.questContinuityLoadKind = null;
      }
      renderQuestSyncStatus("offline");
      return null;
    });
  shellState.questContinuityControllerPromise = loading;
  return shellState.questContinuityControllerPromise;
}

function saveNextBoundaryLocator() {
  shellState.activeRunLocator = shellState.questProgress.complete
    ? null
    : saveActiveRunLocator(
        createFreshLocator(
          shellState.questProgress.levelId,
          shellState.questProgress.labyrinthNumber
        )
      );
  if (shellState.questProgress.complete) {
    clearActiveRunLocator();
  }
}

/**
 * @param {"local" | "syncing" | "saved" | "offline" | "conflict"} status
 */
function renderQuestSyncStatus(status) {
  if (shellState.activeFirstLight) {
    elements.questSyncStatus.dataset.state = "local";
    elements.questSyncStatus.textContent = "Practice only";
    return;
  }
  const copy = {
    local: "Device save",
    syncing: "Saving to account…",
    saved: "Account save",
    offline: "Offline · Device save",
    conflict: "Choose a Quest"
  };
  elements.questSyncStatus.dataset.state = status;
  elements.questSyncStatus.textContent = copy[status];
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
const playMotion = createMotionPlayer(() => import("./looks/popup/motion.js"));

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

  updateInterface();
  syncChallengeDialog();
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


function syncChallengeDialog() {
  if (shellState.run.status === "challenge") {
    shellState.questionNarrationPromise ??= import(
      "./learning/question-narration.js"
    )
      .then((module) => module.ensureQuestionNarration())
      .catch(() => null);
  }
  if (shellState.run.status !== "challenge" || !shellState.run.challenge) {
    shellState.stagedGateWardenId = null;
    shellState.gateStagingComplete = false;
    elements.gateStagingSkip.hidden = true;
    shellState.hintVisible = false;
    hideSkipWarning();
    if (elements.challengeDialog.open) {
      elements.challengeDialog.close();
      canvas.focus({ preventScroll: true });
    }
    return;
  }

  openDialog(elements.challengeDialog);

  const isGateWarden = shellState.run.challenge.kind === "gate-warden";
  if (isGateWarden && shellState.stagedGateWardenId !== shellState.run.challenge.wardenId) {
    shellState.stagedGateWardenId = shellState.run.challenge.wardenId;
    shellState.gateStagingComplete = false;
  }
  elements.challengeDialog.dataset.kind = isGateWarden
    ? "gate-warden"
    : "warden";
  elements.challengeKicker.textContent = isGateWarden
    ? "Gate Warden challenge"
    : "Warden challenge";
  elements.challengeTitle.textContent = isGateWarden
    ? "The Gate Warden seals the way."
    : "A Warden blocks the path.";
  elements.challengePromise.textContent = isGateWarden
    ? "Answer correctly to break the seal. Then step through the Gate."
    : "Answer correctly and the Warden is defeated.";

  const { question, feedback } = shellState.run.challenge;
  elements.challengeFeedback.classList.toggle(
    "is-wrong",
    feedback?.kind === "wrong"
  );
  elements.challengeFeedback.classList.toggle(
    "is-skipped",
    feedback?.kind === "skipped"
  );
  elements.challengeFeedback.textContent = feedback
    ? `${feedback.message} ${feedback.explanation}`
    : "Think carefully. Your timer is paused.";

  if (!question) {
    shellState.hintVisible = false;
    hideSkipWarning();
    elements.challengeQuestion.textContent = feedback
      ? "The Warden draws a new question…"
      : "Preparing your question…";
    elements.challengeChoices.replaceChildren();
    elements.hintButton.disabled = true;
    elements.hintButton.setAttribute("aria-expanded", "false");
    elements.questionHint.hidden = true;
    elements.questionHint.textContent = "";
    elements.skipQuestion.disabled = true;
    elements.skipQuestion.hidden = shellState.activeFirstLight;
    elements.challengeSource.textContent = "Opening the question scroll…";
    if (
      shellState.deferChallengeQuestionForLens &&
      feedback?.kind === "wrong"
    ) {
      elements.challengeQuestion.textContent =
        "Review the explanation, then continue when you are ready.";
      elements.challengeSource.textContent =
        "Your timer stays paused. Reviewing does not change this Run.";
      elements.gateStagingSkip.hidden = true;
      return;
    }
    clearPostAnswerEchoLens();
    if (isGateWarden && !shellState.gateStagingComplete) {
      const theme = activeRegionTheme();
      elements.challengeKicker.textContent =
        `${theme?.wardenGuild ?? "Gate Warden"} entrance`;
      elements.challengeQuestion.textContent =
        "The universal diamond crest marks the Gate Warden. The timer is paused.";
      elements.challengeSource.textContent =
        "Skip the entrance whenever you are ready. No Run state changes.";
      elements.gateStagingSkip.hidden = false;
      elements.gateStagingSkip.textContent = "Skip entrance · Begin challenge";
      requestAnimationFrame(() =>
        elements.gateStagingSkip.focus({ preventScroll: true })
      );
      return;
    }
    elements.gateStagingSkip.hidden = true;
    void loadChallengeQuestion();
    return;
  }

  shellState.deferChallengeQuestionForLens = false;
  clearPostAnswerEchoLens();
  elements.challengeQuestion.textContent = question.prompt;
  elements.hintButton.disabled = false;
  elements.hintButton.textContent =
    shellState.run.challenge.hintRevealed && shellState.hintVisible ? "Hide Hint" : "Show Hint";
  elements.hintButton.setAttribute(
    "aria-expanded",
    String(shellState.run.challenge.hintRevealed && shellState.hintVisible)
  );
  elements.questionHint.hidden = !shellState.run.challenge.hintRevealed || !shellState.hintVisible;
  elements.questionHint.textContent =
    shellState.run.challenge.hintRevealed && shellState.hintVisible
    ? question.hint
    : "";
  const firstLightNeedsHint =
    shellState.activeFirstLight && !shellState.run.challenge.hintRevealed;
  elements.skipQuestion.hidden = shellState.activeFirstLight;
  elements.skipQuestion.disabled = shellState.activeFirstLight;
  elements.skipQuestion.textContent = shellState.run.freeQuestionSkipAvailable
    ? "Skip free"
    : "Skip · 1 Vitality";
  elements.challengeChoices.replaceChildren(
    ...(firstLightNeedsHint ? [] : question.choices).map((choice) => {
      const button = document.createElement("button");
      const marker = document.createElement("span");
      const label = document.createElement("strong");
      button.type = "button";
      button.className = "challenge-choice";
      button.dataset.answer = choice.id;
      marker.textContent = choice.id.toUpperCase();
      marker.setAttribute("aria-hidden", "true");
      label.textContent = choice.label;
      button.append(marker, label);
      return button;
    })
  );
  requestAnimationFrame(() => {
    (firstLightNeedsHint
      ? elements.hintButton
      : elements.challengeQuestion
    ).focus({ preventScroll: true });
  });
}

/**
 * @param {HTMLDetailsElement} details
 * @param {HTMLElement} content
 */
function hideEchoLens(details, content) {
  details.open = false;
  details.hidden = true;
  content.replaceChildren();
  delete content.dataset.presentation;
}

function clearPostAnswerEchoLens() {
  shellState.echoLensRequestId += 1;
  hideEchoLens(elements.echoLens, elements.echoLensContent);
  hideEchoLens(
    elements.challengeEchoLens,
    elements.challengeEchoLensContent
  );
  elements.challengeLensPanel.hidden = true;
}

/**
 * @param {unknown} rawQuestion
 * @param {"trail" | "challenge"} placement
 */
async function showPostAnswerEchoLens(rawQuestion, placement) {
  let question;
  try {
    question = normalizeQuestion(rawQuestion);
  } catch {
    return;
  }
  if (!question.reviewedRevisionId || !question.echoLens) {
    return;
  }
  const requestId = ++shellState.echoLensRequestId;
  if (!shellState.echoLensViewPromise) {
    shellState.echoLensViewPromise = import("./learning/echo-lens-view.js").catch(() => null);
  }
  const view = await shellState.echoLensViewPromise;
  if (requestId !== shellState.echoLensRequestId) {
    return;
  }
  const details =
    placement === "challenge"
      ? elements.challengeEchoLens
      : elements.echoLens;
  const content =
    placement === "challenge"
      ? elements.challengeEchoLensContent
      : elements.echoLensContent;
  delete content.dataset.presentation;
  if (view) {
    view.renderEchoLensContent(content, question.echoLens);
  } else {
    const title = document.createElement("h3");
    title.className = "echo-lens__title";
    title.textContent = question.echoLens.title;
    const reasoning = document.createElement("p");
    reasoning.className = "echo-lens__reasoning";
    reasoning.textContent = question.echoLens.reasoning;
    const steps = document.createElement("ol");
    steps.className = "echo-lens__steps";
    for (const step of question.echoLens.steps) {
      const item = document.createElement("li");
      item.textContent = step;
      steps.append(item);
    }
    content.replaceChildren(title, reasoning, steps);
    content.dataset.presentation = "text-only";
  }
  if (placement === "challenge") {
    elements.challengeLensPanel.hidden = false;
  }
  details.hidden = false;
  details.open = true;
  announce(
    view
      ? "Echo Lens opened with a reviewed explanation."
      : "Echo Lens opened in text-only mode."
  );
  if (placement === "challenge") {
    requestAnimationFrame(() =>
      details.querySelector("summary")?.focus({ preventScroll: true })
    );
  }
}

function showSkipWarning() {
  if (shellState.run.status !== "challenge" || !shellState.run.challenge?.question) {
    return;
  }
  elements.skipWarningText.textContent =
    shellState.run.explorer.vitality === 1
      ? "This skip uses your last Vitality and will end this Labyrinth."
      : "Skipping costs 1 Vitality.";
  elements.skipWarning.hidden = false;
  elements.skipConfirm.focus();
}

function hideSkipWarning() {
  elements.skipWarning.hidden = true;
}

async function loadChallengeQuestion() {
  // Scoped to this Question: re-rendering the dialog must not drop the notice,
  // and the next Question must not repeat it.
  renderMixedTrailNotice("");
  if (shellState.run.status !== "challenge" || !shellState.run.challenge) {
    return;
  }
  if (shellState.activeFirstLight) {
    const key = [
      "first-light",
      shellState.run.seed,
      shellState.run.challenge.wardenId,
      shellState.run.challenge.attempt
    ].join(":");
    if (shellState.questionRequestKey === key) {
      return;
    }
    shellState.questionRequestKey = key;
    const question = getFirstLightQuestion(shellState.run.challenge);
    elements.challengeSource.textContent =
      "First Light uses one reviewed question card from the game.";
    transition({ type: "provide-question", question });
    return;
  }
  const challengeSnapshot = {
    questId: readRequired("questProgress").questId,
    levelId: shellState.currentLevel.id,
    seed: shellState.run.seed,
    wardenId: shellState.run.challenge.wardenId,
    attempt: shellState.run.challenge.attempt,
    challengeKind: /** @type {"warden" | "gate-warden"} */ (
      shellState.run.challenge.kind === "gate-warden" ? "gate-warden" : "warden"
    ),
    labyrinthNumber: shellState.currentLabyrinthNumber,
    questionOrdinal: shellState.questProgress.nextQuestionOrdinal
  };
  const key = questionRequestIdentifier(challengeSnapshot);
  if (shellState.questionRequestKey === key) {
    return;
  }
  shellState.questionRequestKey = key;

  if (shellState.offlineContinuityActive) {
    shellState.offlineContinuityBridgePromise?.then((bridge) =>
      bridge.loadQuestion(challengeSnapshot, key, shellState.questProgress.usedQuestionIds)
    )
      .catch(() => {});
    return;
  }

  if (shellState.activeDaily) {
    const dailyShell = shellState.loadedDailyShell ?? (await ensureDailyShell());
    if (!dailyShell) {
      return;
    }
    const question = dailyShell.nextQuestion(shellState.activeDaily);
    elements.challengeSource.textContent =
      "Today’s reviewed Daily question card is ready.";
    transition({ type: "provide-question", question });
    return;
  }

  let acceptedQuestion = null;
  let acceptedOrdinal = challengeSnapshot.questionOrdinal;
  let acceptedSource = "bundled";
  let acceptedDeckSource = "mixed";
  for (let offset = 0; offset < 20; offset += 1) {
    const request = {
      ...challengeSnapshot,
      questionOrdinal: challengeSnapshot.questionOrdinal + offset,
      challengeKind: /** @type {"warden" | "gate-warden"} */ (
        offset === 0 &&
          challengeSnapshot.attempt === 0 &&
          challengeSnapshot.challengeKind === "gate-warden"
          ? "gate-warden"
          : "warden"
      )
    };
    let question;
    let source = "bundled";
    let deckSource;
    try {
      // The Quest's used-Question ledger travels with the request: it is the
      // only way the service knows which of a focused Region's finite
      // reviewed pool this Quest has already spent. It carries Question
      // identifiers only, never answers.
      const response = await fetch("/api/question", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          levelId: request.levelId,
          seed: request.seed,
          wardenId: request.wardenId,
          attempt: request.attempt,
          labyrinthNumber: request.labyrinthNumber,
          questionOrdinal: request.questionOrdinal,
          challengeKind: request.challengeKind,
          questId: readRequired("questProgress").questId,
          learningDeckId: shellState.questProgress.learningDeckId,
          learningDeckRevision: shellState.questProgress.learningDeckRevision,
          usedQuestionIds: shellState.questProgress.usedQuestionIds
        })
      });
      if (!response.ok) {
        throw new Error("Question service unavailable.");
      }
      const payload = await response.json();
      question = normalizeQuestion(payload.question);
      source = payload.source;
      deckSource = payload.learningDeckSource ?? "mixed";
    } catch {
      question = getBundledQuestion(request);
      // The service could not answer, so this card is ordinary Mixed content
      // whatever Deck the Quest is on. Saying so keeps the Deck label honest.
      deckSource =
        shellState.questProgress.learningDeckId === getDefaultLearningDeckOption().deckId
          ? "mixed"
          : "mixed-fallback";
    }

    if (!shellState.questProgress.usedQuestionIds.includes(question.id)) {
      acceptedQuestion = question;
      acceptedOrdinal = request.questionOrdinal;
      acceptedSource = source;
      acceptedDeckSource = deckSource ?? "mixed";
      break;
    }
  }

  if (
    shellState.run.status !== "challenge" ||
    !shellState.run.challenge ||
    challengeSnapshot.seed !== shellState.run.seed ||
    challengeSnapshot.levelId !== shellState.currentLevel.id ||
    challengeSnapshot.labyrinthNumber !== shellState.currentLabyrinthNumber ||
    challengeSnapshot.wardenId !== shellState.run.challenge.wardenId ||
    challengeSnapshot.attempt !== shellState.run.challenge.attempt ||
    shellState.questionRequestKey !== key ||
    shellState.offlineContinuityActive
  ) {
    return;
  }
  if (!acceptedQuestion) {
    elements.challengeSource.textContent =
      "No fresh question card was available. Start a new Quest to reset the Question deck.";
    return;
  }

  shellState.questProgress = saveQuestProgress(
    rememberQuestion(shellState.questProgress, acceptedQuestion.id, acceptedOrdinal)
  );

  elements.challengeSource.textContent = {
    bundled: "A trusty question card is ready."
  }[acceptedSource] ?? "Your question is ready.";
  renderMixedTrailNotice(
    acceptedDeckSource === "mixed-fallback" ? claimMixedTrailNotice() : ""
  );
  transition({ type: "provide-question", question: acceptedQuestion });
}

/**
 * @param {{
 *   levelId: string,
 *   seed: string,
 *   wardenId: number,
 *   attempt: number,
 *   challengeKind: "warden" | "gate-warden",
 *   labyrinthNumber: number,
 *   questionOrdinal: number,
 *   questId?: string
 * }} request
 */
function questionRequestIdentifier(request) {
  return [
    request.questId ?? "quest-i",
    request.levelId,
    request.seed,
    request.wardenId,
    request.attempt,
    request.challengeKind,
    request.labyrinthNumber,
    request.questionOrdinal
  ].join(":");
}

function updateInterface() {
  const regionTheme = activeRegionTheme();
  document.body.dataset.regionTheme = regionTheme?.id ?? "";
  setAmbientAudio(
    shellState.run.ruleset.atlasRegionId,
    !shellState.activeFirstLight && shellState.run.status === "active" && !document.hidden
  );
  renderer.render(shellState.run);
  canvas.setAttribute(
    "aria-label",
    shellState.activeFirstLight
      ? "First Light maze. Use arrow keys, WASD, or the touch movement controls to move."
      : shellState.run.signalBells.length > 0
        ? `Interactive maze with ${
          shellState.run.signalBells.filter((bell) => !bell.spent).length
        } unspent visible Signal Bells. Ring Bell appears only while adjacent and Lures revealed ordinary Wardens for one action. Hidden and Gate Wardens are unaffected. Use arrow keys or WASD to move.`
      : shellState.run.tideDoors.length > 0
        ? `Interactive maze with visible Tide Doors currently ${
          shellState.run.tideDoors[0]?.open ? "open" : "sealed"
        }. Explorer and Wardens share this phase for the action; each successful Move or Pulse changes the next phase. Tide Doors remain visible through Fog. Use arrow keys or WASD to move. Press Q or Space to use Pulse.`
      : shellState.run.echoBridges.length > 0
        ? `Interactive maze with matching numbered Echo and Echo Bridge marks. ${
          shellState.run.echoBridges
            .map((bridge) =>
              `Pair ${bridge.echoIndex + 1} ${
                bridge.open ? "open" : "sealed"
              }`
            )
            .join(", ")
        }. Each Bridge is visible through Fog and works for Explorer and Warden. Use arrow keys or WASD to move. Press Q or Space to use Pulse.`
      : shellState.run.windways.length > 0
        ? "Interactive maze with directional Windway source and destination marks. Use arrow keys or WASD to move. Press Q or Space to use Pulse."
        : "Interactive maze. Use arrow keys or WASD to move. Press Q or Space to use Pulse."
  );
  const collected = shellState.run.echoes.filter((echo) => echo.collected).length;
  const difficultyBand = getDifficultyBand(shellState.currentLabyrinthNumber);
  if (shellState.activeDaily || shellState.activeFirstLight) {
    elements.questLevelName.textContent = shellState.activeDaily
      ? `Daily · ${shellState.activeDaily.date} UTC`
      : "First Light";
  } else {
    // The Quest Level prefix is the part narrow screens drop. Keeping it in
    // its own element hides it visually there while the announced name stays
    // the whole Quest identity.
    const questLevelPrefix = document.createElement("span");
    questLevelPrefix.dataset.questLabelPrefix = "";
    questLevelPrefix.textContent = `Quest Level ${shellState.currentLevel.number} · `;
    const contentPackLabel = getQuestContentPackLabel(shellState.questProgress.questId);
    elements.questLevelName.replaceChildren(
      questLevelPrefix,
      document.createTextNode(
        `${contentPackLabel}${shellState.currentLevel.name} · ${currentLearningDeckOption().label}`
      )
    );
  }
  elements.questStage.textContent = shellState.activeDaily
    ? `${shellState.currentLevel.name} · Labyrinth ${shellState.currentLabyrinthNumber} · ${difficultyBand.label}`
    : shellState.activeFirstLight
      ? "One Echo · One Warden · One Gate"
      : `Labyrinth ${shellState.currentLabyrinthNumber} of ${QUEST_LABYRINTH_COUNT} · ${formatRunRulesetLabel(shellState.run.ruleset, shellState.currentLabyrinthNumber)}`;
  elements.questHeadline.textContent = shellState.activeDaily
    ? `Today’s shared Labyrinth: find ${shellState.run.echoes.length} Echoes and outsmart ${shellState.run.config.wardenCount} ${shellState.run.config.wardenCount === 1 ? "Warden" : "Wardens"}.`
    : shellState.activeFirstLight
      ? "First Light: recover one Echo, outsmart one Warden, and reach the Gate."
      : `Labyrinth ${shellState.currentLabyrinthNumber}: find ${shellState.run.echoes.length} Echoes and outsmart ${shellState.run.config.wardenCount} ${shellState.run.config.wardenCount === 1 ? "Warden" : "Wardens"}.`;
  elements.seedValue.textContent = shellState.run.seed;
  elements.seedCopyHint.textContent = shellState.activeDaily
    ? "Copy Daily Link"
    : shellState.activeFirstLight
      ? "Practice seed"
      : "Copy Echo Postcard";
  elements.seedCopy.disabled = shellState.activeFirstLight;
  elements.time.textContent = formatTime(shellState.run.elapsedMs);
  elements.moves.textContent = String(shellState.run.moves).padStart(3, "0");
  elements.echoCount.textContent = `${collected} / ${shellState.run.echoes.length}`;
  elements.vitalityCount.textContent =
    `${shellState.run.explorer.vitality} / ${shellState.run.explorer.maxVitality}`;
  elements.pulseCount.textContent = String(shellState.run.pulses);
  playerController.updateScore(shellState.activeFirstLight ? 0 : shellState.run.score);
  elements.pulse.disabled =
    shellState.run.pulses === 0 || shellState.run.status !== "active" || shellState.run.pulseExpiresAt !== null;
  const adjacentBell = shellState.run.signalBells.find(
    (bell) =>
      !bell.spent &&
      Math.abs(bell.row - shellState.run.explorer.row) +
        Math.abs(bell.col - shellState.run.explorer.col) === 1
  );
  elements.bell.hidden = !adjacentBell;
  elements.bell.disabled = shellState.run.status !== "active";
  elements.dailyButton.disabled =
    shellState.terminalPresentationPending || shellState.run.status === "challenge" || shellState.activeFirstLight;
  elements.atlasButton.disabled =
    shellState.terminalPresentationPending ||
    shellState.run.status === "challenge" ||
    shellState.activeDaily !== null ||
    shellState.activeFirstLight;
  elements.journalButton.disabled =
    shellState.terminalPresentationPending || shellState.run.status === "challenge" || shellState.activeFirstLight;
  elements.recordsButton.disabled =
    shellState.terminalPresentationPending ||
    shellState.run.status === "challenge" ||
    shellState.activeDaily !== null ||
    shellState.activeFirstLight;
  elements.settingsButton.disabled =
    shellState.terminalPresentationPending || shellState.run.status === "challenge";
  elements.newRun.disabled = shellState.terminalPresentationPending;
  elements.newRun.textContent = shellState.activeDaily
    ? "Return to Quest"
    : shellState.activeFirstLight
      ? "Choose Quest"
      : "New Quest";
  elements.pause.textContent = shellState.completedQuestIdle
    ? "Quest complete"
    : shellState.runFinished && !shellState.terminalOutcomeRemoved && !elements.resultDialog.open
      ? "Retry summary"
      : shellState.run.status === "paused"
        ? "Resume"
        : "Pause";
  elements.pause.disabled = shellState.run.status === "challenge" || shellState.completedQuestIdle;
  elements.pause.setAttribute("aria-pressed", String(shellState.run.status === "paused"));
  elements.runState.textContent = shellState.completedQuestIdle
    ? "Quest complete"
    : {
        active: shellState.run.gate.open
          ? shellState.run.gate.sealed
            ? "Gate sealed"
            : "Gate open"
          : "Exploring",
        paused: "Paused",
        challenge: "Brain battle",
        won: "Escaped",
        lost: "Light lost"
      }[shellState.run.status];
  const wardenMode = summarizeWardenMode(shellState.run);
  elements.wardenState.textContent = wardenModeLabel(wardenMode);
  elements.wardenReadout.dataset.mode = wardenMode;
  elements.wardenGuild.textContent = regionTheme
    ? `${regionTheme.wardenGuild} · ${regionTheme.ambientLabel} is optional.`
    : "Universal Warden marks";
  elements.echoBridgeLegend.hidden = shellState.run.echoBridges.length === 0;
  elements.tideDoorLegend.hidden = shellState.run.tideDoors.length === 0;
  elements.signalBellLegend.hidden = shellState.run.signalBells.length === 0;
  elements.windwayLegend.hidden = shellState.run.windways.length === 0;
  elements.fieldNote.textContent = shellState.run.event.message;
  renderPips(elements.echoMeter, shellState.run.echoes.length, collected, "echo-pip");
  renderPips(
    elements.vitalityMeter,
    shellState.run.explorer.maxVitality,
    shellState.run.explorer.vitality,
    "vitality-pip"
  );
  if (shellState.activeFirstLight) {
    elements.best.textContent =
      "First Light saves no scores, records, Atlas marks, Journal notes, or Quest progress.";
    renderQuestSyncStatus("local");
  } else if (shellState.activeDaily) {
    const dailyRecord = shellState.loadedDailyShell?.loadDailyRecord(shellState.activeDaily.date);
    elements.best.textContent = dailyRecord?.completed
      ? `Daily Personal Best ${formatTime(dailyRecord.bestElapsedMs ?? 0)} / ${dailyRecord.bestMoves} moves / stored on this device`
      : "Today’s Daily has no escape yet. Your Quest and Run Records stay unchanged.";
  } else {
    elements.best.textContent = shellState.bestEscapeRecord
      ? `Best ${formatTime(shellState.bestEscapeRecord.elapsedMs)} / ${shellState.bestEscapeRecord.moves} moves / ${shellState.bestEscapeRecord.seed}`
      : shellState.runRecords.length > 0
        ? `${shellState.runRecords.length} ${shellState.runRecords.length === 1 ? "attempt" : "attempts"} saved. First escape sets the pace.`
        : "No finished run yet. Escape or defeat saves an attempt.";
  }
  renderStory();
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
 * @returns {Promise<import("./game/shell/run-finish-shell.js").PersistedTerminalOutcome>}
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
    const runReplayOwnerId = playerController.getAuthenticatedUserId();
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
        void playerController.submitEscapedRun(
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
    if (!playerController.hasAuthenticatedUser()) {
      markGuestDemoPendingAuthentication();
      shellState.demoAccessPending = true;
      void playerController.isAuthenticated().then((authenticated) => {
        if (authenticated) {
          clearPendingGuestDemo();
          shellState.demoAccessPending = false;
          syncDemoAccountAction(true);
          return;
        }
        markGuestDemoComplete();
        shellState.demoAccessPending = true;
      });
    }
    const finishedProgress = shellState.questProgress;
    if (!wasOffline) {
      await applyPendingDeferredCloudQuest();
      if (won) {
        saveNextBoundaryLocator();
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
  showEvent("Preparing Run summary…");
  try {
    const persisted = await persistTerminalOutcome();
    if (persisted.run !== shellState.run || !shellState.runFinished || persisted.kind === "removed") {
      return;
    }
    const finishShell = await loadRunFinishShell();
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

/**
 * First Light and Daily results: Gate or defeat art, Echoes cell, no Play This Seed.
 * @param {boolean} won
 */
function setSimpleResultCard(won) {
  shellState.runResultState = won ? "gate" : "defeat";
  elements.resultDialog.dataset.resultState = shellState.runResultState;
  const collected = shellState.run.echoes.filter((echo) => echo.collected).length;
  elements.resultEchoes.textContent = `${collected} of ${shellState.run.echoes.length}`;
  clearPlaySeed();
}

function clearPlaySeed() {
  shellState.playSeedTarget = null;
  elements.resultPlaySeed.hidden = true;
}

/** Access and demo gates show no end-card art. */
function clearResultCard() {
  delete elements.resultDialog.dataset.resultState;
  clearPlaySeed();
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

/** @param {string} type */
function playEventSound(type) {
  const cues = /** @type {Partial<Record<string, AudioCue>>} */ ({
    moved: "move",
    blocked: "blocked",
    "gate-locked": "blocked",
    "gate-warden-challenge": "challenge",
    "gate-warden-defeated": "correct",
    "echo-collected": "echo",
    pulse: "pulse",
    "signal-bell-rung": "bell",
    "challenge-started": "challenge",
    "question-skipped-free": "pulse",
    "question-skipped-paid": "wrong",
    "wrong-answer": "wrong",
    "warden-defeated": "correct",
    escaped: "won",
    defeated: "lost"
  });
  const cue = cues[type];
  if (cue) {
    playAudio(cue);
  }
}

/** @param {HTMLElement} container @param {number} total @param {number} filled @param {string} className */
function renderPips(container, total, filled, className) {
  container.replaceChildren(
    ...Array.from({ length: total }, (_, index) => {
      const pip = document.createElement("span");
      pip.className = `${className}${index < filled ? " is-filled" : " is-empty"}`;
      return pip;
    })
  );
}

/** @param {string} message @param {string} kind */
function addStory(message, kind) {
  shellState.storyEntries = [...shellState.storyEntries, { message, kind }].slice(-4);
}

function renderStory() {
  const wasAtEnd =
    elements.storyLog.scrollTop + elements.storyLog.clientHeight >=
    elements.storyLog.scrollHeight - 1;
  elements.storyLog.replaceChildren(
    ...shellState.storyEntries.map((entry) => {
      const item = document.createElement("li");
      item.dataset.kind = entry.kind;
      item.textContent = entry.message;
      return item;
    })
  );
  if (wasAtEnd) {
    elements.storyLog.scrollTop = elements.storyLog.scrollHeight;
  }
}

/** @param {string} message */
function showEvent(message) {
  window.clearTimeout(shellState.eventTimer);
  elements.eventRibbon.textContent = message;
  elements.eventRibbon.classList.add("is-visible");
  shellState.eventTimer = window.setTimeout(() => {
    elements.eventRibbon.classList.remove("is-visible");
  }, 2800);
}

/** @param {HTMLDialogElement} dialog */
function openDialog(dialog) {
  if (!dialog.open) {
    dialog.showModal();
  }
}

/** @param {HTMLDialogElement[]} dialogs */
function closeDialogs(...dialogs) {
  for (const dialog of dialogs) {
    if (dialog.open) {
      dialog.close();
    }
  }
}

/** @param {string} message */
function announce(message) {
  announceInto(elements.liveRegion, message);
}

