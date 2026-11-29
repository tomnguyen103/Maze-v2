// Dialog rules first: the First Light and Constellation sheets override them.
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
  createDailyContract,
  getDailyQuestion,
  isDailyCurrent,
  loadDailyRecord,
  resolveDailyRequest,
  saveDailyResult,
  utcDateKey
} from "./game/daily-labyrinth.js";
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
  createQuestId,
  getNextQuestContentPackId,
  getQuestContentPackId,
  getQuestContentPackLabel,
  getQuestIIStorylet,
  getQuestIIStoryletLogEntry,
  isQuestIIStoryletTriggered,
  QUEST_II_CONTENT_PACK_ID
} from "./game/quest-content.js";
import {
  isSameQuestIdentity,
  selectDeferredQuestProgress
} from "./game/quest-continuity.js";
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
  isBrightStartQuestRun,
  isGateWardenMilestone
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
/** @type {Promise<typeof import("./learning/lantern-journal-ui.js")> | null} */
let lanternJournalUiPromise = null;
let lanternJournalUiRetry = false;
let lanternJournalUiFailedTwice = false;
/** @type {Promise<typeof import("./learning/echo-lens-view.js") | null> | null} */
let echoLensViewPromise = null;
let echoLensRequestId = 0;
let deferChallengeQuestionForLens = false;

/** @typedef {"up" | "right" | "down" | "left"} Direction */
/** @typedef {"move" | "blocked" | "echo" | "pulse" | "bell" | "challenge" | "correct" | "wrong" | "won" | "lost" | "enabled" | "compass-echo" | "compass-gate" | "compass-warden"} AudioCue */
/** @typedef {ReturnType<typeof import("./player/quest-continuity-controller.js").createQuestContinuityController>} QuestContinuityController */
/** @typedef {ReturnType<typeof import("./game/active-run-recovery.js").createActiveRunRecoveryController>} ActiveRunRecoveryController */
/** @typedef {ReturnType<typeof import("./game/active-run-recovery.js").createCampfireResumeView>} CampfireResumeView */
/** @typedef {ReturnType<typeof import("./game/offline-continuity-bridge.js").createOfflineContinuityBridge>} OfflineContinuityBridge */
/** @typedef {InstanceType<typeof import("./game/audio.js").EchoAudio>} EchoAudio */
/** @typedef {typeof import("./game/region-theme.js").getRegionTheme} RegionThemeLookup */

const DEFAULT_PRACTICE_INTENTION = "explore";
const HIGHEST_PUBLISHED_QUEST_LEVEL_NUMBER = Math.max(
  ...QUEST_LEVELS.map(({ number }) => number)
);

const canvas = requiredElement("maze-canvas", HTMLCanvasElement);
const renderer = createCanvasRenderer(canvas, undefined, () =>
  isBrightStartQuestRun(currentLevel.id, { daily: activeDaily !== null, firstLight: activeFirstLight })
);

/** @param {{ id: string, topicId: string, learningObjectiveId: string, difficultyBand: string }} question @param {"correct" | "wrong" | "hint" | "skip"} outcome */
function recordLearningOutcome(question, outcome) {
  !offlineContinuityActive && playerController.recordLearningOutcome(question, outcome);
}
/** @type {EchoAudio | null} */
let audio = null;
/** @type {Promise<EchoAudio> | null} */
let audioPromise = null;
let ambientRegionId = "";
let ambientActive = false;
/** @type {RegionThemeLookup | null} */
let regionThemeLookup = null;
/** @type {Promise<RegionThemeLookup | null> | null} */
let regionThemePromise = null;
let regionThemeRetry = false;

function loadAudio() {
  if (!audioPromise) {
    audioPromise = import("./game/audio.js").then(({ EchoAudio }) => {
      audio = new EchoAudio();
      audio.setAmbient(ambientRegionId, ambientActive);
      return audio;
    }).catch((error) => {
      audioPromise = null;
      throw error;
    });
  }
  return audioPromise;
}

/**
 * @param {string} regionId
 * @param {boolean} active
 */
function setAmbientAudio(regionId, active) {
  ambientRegionId = regionId;
  ambientActive = active;
  audio?.setAmbient(regionId, active);
}

/** @param {AudioCue} cue @param {{ pan?: number, detune?: number }} [voice] */
function playAudio(cue, voice) {
  audio?.play(cue, voice);
}

function loadRegionTheme() {
  if (!regionThemePromise) {
    const themeModule = regionThemeRetry
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      ? import("./game/region-theme.js?retry=1")
      : import("./game/region-theme.js");
    regionThemeRetry = true;
    regionThemePromise = themeModule
      .then(({ getRegionTheme }) => {
        regionThemeLookup = getRegionTheme;
        return getRegionTheme;
      })
      .catch(() => {
        regionThemePromise = null;
        return null;
      });
  }
  return regionThemePromise;
}

/** @param {string} atlasRegionId */
function currentRegionTheme(atlasRegionId) {
  return regionThemeLookup?.(atlasRegionId) ?? null;
}

function activeRegionTheme() {
  if (
    activeFirstLight ||
    activeDaily !== null ||
    run.ruleset.revision === CLASSIC_RULESET_REVISION
  ) {
    return null;
  }
  return currentRegionTheme(run.ruleset.atlasRegionId);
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

const dailyRequest = resolveDailyRequest(
  new URL(window.location.href).searchParams.get("daily")
);
const locationSeed = seedFromLocation();
/** @type {{ seed: string, levelId: string, labyrinthNumber: number, atlasRegionId: string, rulesetRevision: string } | null} */
let echoPostcardRequest = null;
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
let activeRunLocator =
  dailyRequest.status === "none" ? loadActiveRunLocator() : null;
if (
  locationSeed !== null &&
  activeRunLocator &&
  !runLocatorMatches(activeRunLocator, sharedLocationFacts)
) {
  activeRunLocator = null;
}
if (
  dailyRequest.status === "none" &&
  activeRunLocator &&
  storedQuestProgress &&
  !activeRunLocator.pending &&
  (activeRunLocator.levelId !== storedQuestProgress.levelId ||
    activeRunLocator.labyrinthNumber !== storedQuestProgress.labyrinthNumber)
) {
  clearActiveRunLocator();
  activeRunLocator = null;
}
const locationLevel = getQuestLevel(
  locationSeed === null
    ? activeRunLocator?.levelId ?? storedQuestProgress?.levelId ?? "trail-scout"
    : levelFromLocation()
);
const locationLabyrinthNumber = locationSeed === null
  ? activeRunLocator?.labyrinthNumber ?? storedQuestProgress?.labyrinthNumber ?? 1
  : labyrinthFromLocation() ?? 1;
const storedLocationMatches =
  storedQuestProgress?.levelId === locationLevel.id &&
  storedQuestProgress.labyrinthNumber === locationLabyrinthNumber;
let questProgress =
  storedQuestProgress && storedLocationMatches
    ? storedQuestProgress
    : createQuestProgress(
        locationLevel.id,
        locationLabyrinthNumber,
        undefined,
        learningDeckForNewQuest(storedQuestProgress)
      );
let currentLevel = getQuestLevel(questProgress.levelId);
let currentLabyrinthNumber = questProgress.labyrinthNumber;
const initialRuleset =
  activeRunLocator
    ? normalizeRunRuleset(
        rulesetIdentityFromLocator(activeRunLocator),
        currentLabyrinthNumber
      )
    : sharedLocationRuleset ??
      getQuestRunRuleset(currentLabyrinthNumber);
let run = createRun(
  normalizedLocationSeed ?? activeRunLocator?.seed ?? createSeed(),
  {
    ...getLabyrinthConfig(currentLevel.id, currentLabyrinthNumber),
    ruleset:
      initialRuleset ?? getClassicRunRuleset(currentLabyrinthNumber)
  }
);
let runActionLog = createRunActionLog();
let runActionLogOverflowed = false;
run.status = "paused";
let lanternJournal = createLanternJournal();
let lanternJournalStatus = "";
/** @type {QuestContinuityController | null} */
let questContinuityController = null;
/** @type {Promise<QuestContinuityController | null> | null} */
let questContinuityControllerPromise = null;
/** @type {"initial" | "new-quest" | "terminal" | "online" | null} */
let questContinuityLoadKind = null;
const failedQuestContinuityLoads = new Set();
const playerController = createPlayerController({
  getScorePartition: () => ({
    atlasRegionId: run.ruleset.atlasRegionId,
    rulesetRevision: run.ruleset.revision,
    regionLabel: getDifficultyBand(currentLabyrinthNumber).label,
    rulesetLabel: run.ruleset.label
  }),
  onPaletteChange: () => renderer.render(run),
  onAuthenticationChange: handleAuthenticationChange,
  onIdentityEnd: clearActiveRunRecoveryForIdentityChange,
  onJournalChange: (journal) => {
    lanternJournal = journal;
    void syncPracticeOffer();
    if (elements.journalDialog.open) {
      void renderLanternJournal().catch(reportLanternJournalUnavailable);
    }
  },
  onJournalStatusChange: (message) => {
    lanternJournalStatus = message;
    elements.journalStatus.textContent = message;
  }
});
// Declared above createAccessSettingsContinuity because its onApply runs
// synchronously during construction and calls syncTrailCompass(), which reads
// these. syncTrailCompass itself is a hoisted function declaration, so only
// the bindings have to live up here to stay out of the temporal dead zone.
/** @type {Record<string, any> | null} */
let trailCompassController = null;
/** @type {Promise<unknown> | undefined} */
let trailCompassPromise;
let trailCompassActive = false;

/** @type {ReturnType<typeof import("./player/access-settings-continuity.js").createAccessSettingsContinuity> | null} */
let loadedAccessSettingsContinuity = null;
let syncedAccessSettingsUserId = "";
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
    onApply: (settings) => {
      applyAccessSettings(settings);
      renderer.render(run);
      syncTrailCompass();
    },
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
applyAccessSettings(loadAccessSettings());
renderer.render(run);
syncTrailCompass();
/** @type {Promise<ReturnType<typeof import("./player/quest-conflict-view.js").createQuestConflictView>> | null} */
let questConflictViewPromise = null;
let questConflictViewRetry = false;
/** @type {ReturnType<typeof import("./player/lifetime-view.js").createLifetimeView> | null} */
let loadedLifetimeView = null;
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
    lanternJournalUiFailedTwice ||= retrying;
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
/** @type {Awaited<ReturnType<typeof loadAccessSettingsOpener>>} */
let loadedAccessSettingsOpener = null;
const loadDailyConstellationBoard = lazyShellView(
  () => import("./game/shell/daily-constellation-board.js"),
  // @ts-expect-error Vite treats the query as a distinct retry chunk.
  () => import("./game/shell/daily-constellation-board.js?retry=1"),
  "The Constellation",
  () => {
    dailyConstellationBoardFailures += 1;
  }
);
const loadVerifiedDailyBoard = lazyShellView(
  () => import("./game/shell/verified-daily-board.js"),
  // @ts-expect-error Vite treats the query as a distinct retry chunk.
  () => import("./game/shell/verified-daily-board.js?retry=1"),
  "The Verified Daily Board"
);

const dailyBoardElements = {
  note: elements.dailyBoardNote,
  list: elements.dailyBoardList,
  retry: elements.dailyBoardRetry,
  status: elements.dailyBoardStatus,
  date: elements.dailyBoardDate
};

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
  close: () => loadedLifetimeView?.close(),
  /**
   * @param {string} message
   * @param {"idle" | "loading" | "success" | "error"} [state]
   */
  setStatus: (message, state) => loadedLifetimeView?.setStatus(message, state)
};
let runRecords = loadRunRecords();
let bestEscapeRecord = bestEscape(runRecords);
let lastTick = performance.now();
let eventTimer = 0;
let resumeAfterDaily = false;
// WebKit does not return focus to the opener when a modal dialog closes.
/** @type {HTMLElement | null} */
let dailyOpener = null;
let resumeAfterRecords = false;
let reopenJournalAfterPractice = false;
let journalOpenPending = false;
let resumeAfterQuestConflict = false;
/** @type {{ progress: typeof questProgress, source: "cloud" | "merged" } | null} */
let deferredCloudQuest = null;
let questionRequestKey = "";
let runFinished = false;
let terminalPresentationPending = false;
let hintVisible = false;
/** @type {number | null} */
let stagedGateWardenId = null;
let gateStagingComplete = false;
/** @type {ReturnType<typeof createDailyContract> | null} */
let activeDaily = null;
let dailyQuestionIndex = 0;
let dailyConstellationRequestId = 0;
let dailyConstellationBoardFailures = 0;
/** @type {Promise<OfflineContinuityBridge> | null} */
let offlineContinuityBridgePromise = null;
/** @type {boolean} */
let offlineContinuityActive;
let demoAccessPending = hasCompletedGuestDemo();
/** @type {{ seed: string, levelId: string, labyrinthNumber: number, ruleset: { atlasRegionId: string, revision: string } } | null} */
let playSeedTarget = null;
let resultCardStartPending = false;
/** The end-card state of the last Quest Run; a late sign-in restores it after the demo gate. */
/** @type {"gate" | "sigil" | "defeat" | null} */
let runResultState = null;
let activeFirstLight = false;
let firstLightEntryPending = false;
let firstLightHandoff = false;
let completedQuestIdle = false;
/** @type {Promise<typeof import("./game/active-run-recovery.js") | null> | null} */
let activeRunRecoveryModulePromise = null;
/** @type {ActiveRunRecoveryController | null} */
let activeRunRecoveryController = null;
/** @type {CampfireResumeView | null} */
let campfireResumeView = null;
let activeRunRecoveryUnavailableReported = false;
/** @type {import("./game/run-replay-contract.js").RunReplay | null} */
let pendingRunReplay = null;
/** @type {{ freeRunsRemaining: number, state: string } | null} */
let latestRunAccess = null;
let lifetimeReturnConfirmed = false;
// Set before Unlock closes the dialog to resume a saved Run, so the owner
// link close listener starts nothing more. Without a saved Run it stays false
// and the listener opens the normal Run entry. A failed resume clears it.
let lifetimeUnlockResumed = false;
let pendingLifetimeSessionId = "";
let mustChooseLevel =
  dailyRequest.status === "none" &&
  locationSeed === null &&
  activeRunLocator === null &&
  storedQuestProgress === null;
firstLightEntryPending =
  mustChooseLevel &&
  !demoAccessPending &&
  shouldOfferFirstLight();
if (
  dailyRequest.status === "none" &&
  !mustChooseLevel &&
  !activeRunLocator?.pending
) {
  questProgress = saveQuestProgress(questProgress);
}
/** @type {{ message: string, kind: string }[]} */
let storyEntries = [];
/** @type {{ x: number, y: number } | null} */
let touchStart = null;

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
  if (activeDaily) {
    returnToQuest();
    return;
  }
  if (activeFirstLight) {
    void openLevelPicker(true);
    return;
  }
  void openLevelPicker();
});
// WebKit does not focus a clicked button, so name the opener.
elements.dailyButton.addEventListener("click", () => openDailyDialog(elements.dailyButton));
elements.dailyClose.addEventListener("click", closeDailyDialog);
elements.dailyDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeDailyDialog();
});
elements.dailyStart.addEventListener("click", () => {
  startDailyRun();
});
const DAILY_COPY_MESSAGES = {
  copied: "Today’s Daily link copied.",
  failed: "Copy failed. Try again."
};
elements.dailyCopy.addEventListener("click", async () => {
  const write = writeDailyLink();
  // Handle the rejection now: the chunk import below can outlast it.
  write.catch(() => {});
  try {
    const { finishDailyCopy } = await import("./game/echo-postcard.js");
    await finishDailyCopy(
      write,
      elements.dailyCopy,
      currentDailyContract().date,
      announce
    );
  } catch {
    await announceCopyResult(write, DAILY_COPY_MESSAGES, announce);
  }
});
elements.dailyConstellationRetry.addEventListener("click", () => {
  // Re-read the record rather than assuming it: the retry control must not be
  // the one path that reaches the surface without the escape gate.
  const currentDaily = currentDailyContract();
  void refreshDailyConstellation(
    currentDaily,
    loadDailyRecord(currentDaily.date)?.completed === true
  );
});
elements.dailyBoardRetry.addEventListener("click", () => {
  void refreshVerifiedDailyBoard(
    createDailyContract(elements.dailyBoardDate.textContent ?? utcDateKey())
  );
});
elements.dailyReturn.addEventListener("click", returnToQuest);
elements.firstLightDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
});
elements.firstLightStart.addEventListener("click", () => {
  firstLightEntryPending = false;
  elements.firstLightDialog.close();
  startFirstLight();
});
elements.firstLightSkip.addEventListener("click", () => {
  markFirstLightSeen();
  firstLightEntryPending = false;
  firstLightHandoff = true;
  deferredCloudQuest = null;
  elements.firstLightDialog.close();
  void openLevelPicker(true);
});
elements.firstLightReplay.addEventListener("click", () => {
  elements.levelDialog.close();
  startFirstLight();
});
elements.practiceIntentionOptions.addEventListener("change", () => {
  renderPracticeIntentionGuidance();
});
elements.levelDialogNext1.addEventListener("click", () => {
  setLevelDialogStep(2);
});
elements.levelDialogBack2.addEventListener("click", () => {
  setLevelDialogStep(1);
});
elements.levelDialogNext2.addEventListener("click", () => {
  setLevelDialogStep(3);
});
elements.levelDialogBack3.addEventListener("click", () => {
  setLevelDialogStep(2);
});
elements.levelCards.addEventListener("click", async (event) => {
  const button =
    event.target instanceof Element
      ? event.target.closest("button[data-level]")
      : null;
  if (!(button instanceof HTMLButtonElement) || !button.dataset.level) {
    return;
  }

  if (
    await startNewQuest(
      button.dataset.level,
      undefined,
      selectedLearningDeckOption(),
      selectedPracticeIntention()
    )
  ) {
    mustChooseLevel = false;
    elements.levelDialog.close();
    canvas.focus({ preventScroll: true });
  }
});
elements.levelDialog.addEventListener("cancel", (event) => {
  if (mustChooseLevel) {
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
  if (activeFirstLight && !run.challenge?.hintRevealed) {
    return;
  }

  const question = run.challenge?.question;
  const correct = button.dataset.answer === question?.answerId;
  if (question && !activeFirstLight) {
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
  deferChallengeQuestionForLens =
    hasReviewedEchoLens && !correct && !activeFirstLight;
  transition({
    type: "answer-question",
    answerId: button.dataset.answer
  });
  if (question && !activeFirstLight) {
    void showPostAnswerEchoLens(
      question,
      deferChallengeQuestionForLens ? "challenge" : "trail"
    );
  }
});
elements.challengeEchoLensContinue.addEventListener("click", () => {
  deferChallengeQuestionForLens = false;
  clearPostAnswerEchoLens();
  elements.challengeQuestion.textContent = "Preparing your next question…";
  elements.challengeSource.textContent =
    "Opening the next reviewed question scroll…";
  void loadChallengeQuestion();
});
elements.hintButton.addEventListener("click", () => {
  if (run.challenge?.hintRevealed) {
    hintVisible = !hintVisible;
    syncChallengeDialog();
    return;
  }
  hintVisible = true;
  if (run.challenge?.question && !activeFirstLight) {
    recordLearningOutcome(run.challenge.question, "hint");
  }
  transition({ type: "reveal-hint" });
});
elements.skipQuestion.addEventListener("click", () => {
  if (activeFirstLight) {
    return;
  }
  if (run.freeQuestionSkipAvailable) {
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
  if (activeFirstLight) {
    return;
  }
  hideSkipWarning();
  recordCurrentSkip();
  transition({ type: "skip-question" });
});
elements.atlasButton.addEventListener("click", () => {
  void showQuestAtlas(elements.atlasButton);
});
elements.gateStagingSkip.addEventListener("click", () => {
  gateStagingComplete = true;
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
      getRun: () => run,
      getRunRecords: () => runRecords,
      getQuestProgress: () => questProgress,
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
  if (resume && run.status === "paused") {
    togglePause();
  }
}

/**
 * @param {typeof runRecords[number]} record
 * @param {HTMLElement} trigger
 * @param {boolean} resumeRun
 */
async function openRunReplay(record, trigger, resumeRun) {
  const opener = await loadRunReplayOpener();
  if (!opener) return resumePausedRun(resumeRun);
  await opener.openRunReplay(
    { getRun: () => run, togglePause, announce },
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
  if (!rendered || run.status === "challenge") {
    return;
  }
  resumeAfterRecords = run.status === "active";
  if (resumeAfterRecords) {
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
let themeChoice = readThemeChoice();
function showThemeChoice() {
  elements.themeButton.dataset.choice = themeChoice;
  elements.themeButton.setAttribute(
    "aria-label",
    `Theme: ${themeChoice}. Switch to ${nextThemeChoice(themeChoice)}.`
  );
}
showThemeChoice();
elements.themeButton.addEventListener("click", () => {
  themeChoice = nextThemeChoice(themeChoice);
  applyThemeChoice(themeChoice);
  // The renderer observes data-theme and repaints once, so a render here paints the old palette.
  showThemeChoice();
});
onThemeChoiceChange((choice) => {
  themeChoice = choice;
  showThemeChoice();
});

elements.settingsButton.addEventListener("click", async () => {
  const opener = await loadAccessSettingsOpener();
  loadedAccessSettingsOpener = opener ?? loadedAccessSettingsOpener;
  await opener?.openAccessSettings(
    {
      getRun: () => run,
      togglePause,
      announce,
      onApply: (/** @type {import("./player/access-settings-view.js").AccessSettings} */ settings) => {
        applyAccessSettings(settings);
        renderer.render(run);
        syncTrailCompass();
      },
      onSave: async (
        /** @type {import("./player/access-settings-view.js").AccessSettings} */ settings
      ) => {
        const continuity =
          loadedAccessSettingsContinuity ??
          (await loadAccessSettingsContinuity());
        if (!continuity) {
          return {
            close: false,
            message: "Settings sync is unavailable. Try again."
          };
        }
        loadedAccessSettingsContinuity = continuity;
        const userId = playerController.auth()
          ? playerController.getAuthenticatedUserId() ?? ""
          : "";
        if (userId && syncedAccessSettingsUserId !== userId) {
          syncedAccessSettingsUserId = userId;
          await continuity.selectUser(userId);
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
  if (resumeAfterRecords && run.status === "paused") {
    togglePause();
  }
  resumeAfterRecords = false;
});
elements.workshopButton.addEventListener("click", () => {
  void openWorkshop({
    levelId: currentLevel.id,
    difficultyBand: getDifficultyBand(currentLabyrinthNumber).id,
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
    !reopenJournalAfterPractice &&
    elements.journalDialog.dataset.resumeRun === "true" &&
    run.status === "paused"
  ) {
    togglePause();
  }
  if (!reopenJournalAfterPractice) {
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
  if (journalOpenPending) {
    return;
  }
  journalOpenPending = true;
  try {
    const pauseForJournal = run.status === "active";
    if (pauseForJournal || resumePausedRun) {
      elements.journalDialog.dataset.resumeRun = "true";
    }
    if (pauseForJournal) {
      togglePause();
    }
    await renderLanternJournal();
    if (!elements.journalDialog.open) {
      elements.journalDialog.showModal();
    }
  } catch {
    if (
      elements.journalDialog.dataset.resumeRun === "true" &&
      run.status === "paused"
    ) {
      togglePause();
    }
    delete elements.journalDialog.dataset.resumeRun;
    reportLanternJournalUnavailable();
    return;
  } finally {
    journalOpenPending = false;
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
    lanternJournalStatus ||
      (playerController.getAuthenticatedUserId()
        ? "Signed in: Journal entries sync with this account."
        : "Guest Journal: entries stay on this device."),
    projectLanternJournal(lanternJournal)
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
      getRun: () => run,
      togglePause,
      announce,
      journalDialog: elements.journalDialog,
      practiceDialog: elements.practiceDialog,
      workshopButton: elements.workshopButton,
      setReopenJournal: (/** @type {boolean} */ reopen) => {
        reopenJournalAfterPractice = reopen;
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
  const objective = projectLanternJournal(lanternJournal).bands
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
    const hasPractice = projectLanternJournal(lanternJournal).bands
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
  if (!lanternJournalUiPromise) {
    const retrying = lanternJournalUiRetry;
    /** @type {Promise<typeof import("./learning/lantern-journal-ui.js")>} */
    let journalUiModule;
    if (retrying) {
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      journalUiModule = import("./learning/lantern-journal-ui.js?retry=1");
    } else {
      journalUiModule = import("./learning/lantern-journal-ui.js");
    }
    lanternJournalUiRetry = true;
    lanternJournalUiPromise = journalUiModule.catch((error) => {
      lanternJournalUiPromise = null;
      lanternJournalUiFailedTwice ||= retrying;
      throw error;
    });
  }
  return lanternJournalUiPromise;
}

function reportLanternJournalUnavailable() {
  const message = lanternJournalUiFailedTwice
    ? "Lantern Journal is temporarily unavailable. Reload to try again."
    : "Lantern Journal is temporarily unavailable. Try again.";
  elements.journalStatus.textContent = message;
  announce(message);
  showEvent(message);
}

function recordCurrentSkip() {
  if (run.challenge?.question && !activeFirstLight) {
    recordLearningOutcome(run.challenge.question, "skip");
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
    const record = runRecords[Number(button.dataset.recordIndex)];
    if (!record?.replay) {
      announce(
        "This Trail is missing or corrupt. Play This Seed is still available."
      );
      return;
    }
    const resumeRun = resumeAfterRecords;
    resumeAfterRecords = false;
    elements.recordsDialog.close();
    await openRunReplay(record, elements.recordsButton, resumeRun);
    return;
  }

  if (button.dataset.recordAction === "replay") {
    const record = runRecords[Number(button.dataset.recordIndex)];
    await startRecordedLabyrinth(
      button.dataset.level ?? "trail-scout",
      Number(button.dataset.labyrinth ?? 1),
      button.dataset.seed,
      {
        atlasRegionId: button.dataset.region,
        revision: button.dataset.ruleset
      },
      record?.questId
    );
    return;
  }

  if (button.dataset.recordAction === "copy") {
    const view = await loadRunRecordsView();
    if (view) {
      await view.copyRecordShareLink(button, announce);
    }
  }
});
elements.freshRun.addEventListener("click", () => {
  if (resultCardStartPending) {
    return;
  }
  if (activeDaily) {
    startDailyRun();
    return;
  }
  if (activeFirstLight) {
    if (run.status === "won") {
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
  const target = playSeedTarget;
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
  if (resultCardStartPending) {
    return;
  }
  const buttons = [elements.replay, elements.freshRun, elements.resultPlaySeed];
  resultCardStartPending = true;
  for (const button of buttons) {
    button.disabled = true;
  }
  try {
    await start();
  } finally {
    resultCardStartPending = false;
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
  if (activeFirstLight) {
    announce("First Light uses one fixed practice seed and has no share link.");
    return;
  }
  /** @type {Promise<void> | null} */
  let dailyWrite = null;
  try {
    // Start the Daily write before any await: WebKit drops the click's user activation.
    dailyWrite = activeDaily ? writeDailyLink() : null;
    dailyWrite?.catch(() => {});
    const { copySeedLink } = await import("./game/echo-postcard.js");
    await copySeedLink({
      dailyWrite,
      run,
      levelId: currentLevel.id,
      labyrinthNumber: currentLabyrinthNumber,
      announce,
      showEvent
    });
  } catch {
    const failed = `Echo Postcard copy failed. Current seed ${run.seed}.`;
    if (dailyWrite) {
      await announceCopyResult(
        dailyWrite,
        { copied: DAILY_COPY_MESSAGES.copied, failed },
        announce
      );
    } else {
      announce(failed);
    }
  }
});

canvas.addEventListener("pointerdown", (event) => {
  touchStart = { x: event.clientX, y: event.clientY };
  try {
    canvas.setPointerCapture(event.pointerId);
  } catch {
    // Synthetic pointer events and older browsers may not expose capture.
  }
});
canvas.addEventListener("pointerup", (event) => {
  if (!touchStart) {
    return;
  }
  const deltaX = event.clientX - touchStart.x;
  const deltaY = event.clientY - touchStart.y;
  touchStart = null;
  if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < 24) {
    canvas.focus();
    return;
  }
  move(Math.abs(deltaX) > Math.abs(deltaY)
    ? deltaX > 0 ? "right" : "left"
    : deltaY > 0 ? "down" : "up");
});

// One observer on the board frame covers the window, the layout and the Neatline margin. One frame coalesces the bursts.
let boardFrameRepaint = 0;
function scheduleBoardRepaint() {
  if (boardFrameRepaint) return;
  boardFrameRepaint = requestAnimationFrame(() => {
    boardFrameRepaint = 0;
    renderer.render(run);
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
void renderer.loadFonts().catch(() => {}).then(() => renderer.render(run));

window.addEventListener("online", () => {
  void loadOfflineContinuityBridge()
    .then((bridge) => bridge.online())
    .catch(() => null)
    .then(() => loadQuestContinuityController("online"))
    .then((controller) => controller?.retry(loadQuestProgress()) ?? false)
    .catch(() => {});
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden && run.status === "active") {
    togglePause();
  }
});

async function loadActiveRunRecoveryModule() {
  if (!activeRunRecoveryModulePromise) {
    activeRunRecoveryModulePromise = import(
      "./game/active-run-recovery.js"
    ).catch(() => null);
  }
  const module = await activeRunRecoveryModulePromise;
  if (module && !activeRunRecoveryController) {
    activeRunRecoveryController =
      module.createActiveRunRecoveryController();
  }
  return module;
}

/** @type {Promise<Record<string, any> | null> | undefined} */
let classExpeditionPlayPromise;

function syncTrailCompass() {
  trailCompassActive =
    document.documentElement.dataset.accessCompass === "trail";
  const modeLabel = document.getElementById("trail-compass-mode");
  if (modeLabel) {
    modeLabel.textContent =
      document.documentElement.dataset.accessQuiet === "on"
        ? "Quiet Expedition"
        : "Trail Compass";
  }
  if (!trailCompassActive) {
    trailCompassController?.hide();
    return;
  }
  trailCompassController?.show();
  trailCompassPromise ??= import("./game/trail-compass.js")
    .then((module) => {
      if (!trailCompassActive) {
        trailCompassPromise = undefined;
        return null;
      }
      trailCompassController = module.createTrailCompass({
        getRun: () => run,
        announce,
        playCue: playAudio
      });
      return trailCompassController;
    })
    .catch(() => {
      trailCompassPromise = undefined;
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
  classExpeditionPlayPromise ??= import(
    "./classroom/class-expedition-play.js"
  )
    .then((module) =>
      module.createClassExpeditionPlay({
        playerController,
        announce,
        onFailClose: async () => {
          // Stop the assigned Run and delete only its local recovery.
          // Personal Run Replays are unrelated memories and stay.
          activeRunLocator = null;
          clearActiveRunLocator();
          await loadActiveRunRecoveryModule();
          if (activeRunRecoveryController?.clear().status[0] !== "c") {
            reportActiveRunRecoveryScrubFailed();
          }
        }
      })
    )
    .catch(() => {
      // A failed chunk load must not be cached forever: the next start
      // retries instead of stranding Class Play behind one bad fetch.
      classExpeditionPlayPromise = undefined;
      return null;
    });
  return classExpeditionPlayPromise;
}

/**
 * @param {boolean} [force]
 * @param {string} [prefix] The action status to speak in the same call.
 */
function reportActiveRunRecoveryUnavailable(force = false, prefix = "") {
  if (activeRunRecoveryUnavailableReported && !force) {
    return;
  }
  activeRunRecoveryUnavailableReported = true;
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
  activeRunRecoveryUnavailableReported = false;
  if (!module || !activeRunRecoveryController) {
    reportActiveRunRecoveryUnavailable();
    return;
  }
  const recovery = activeRunRecoveryController.begin(locator, {
    clearStored: true
  });
  if (recovery.status === "unavailable") {
    reportActiveRunRecoveryUnavailable();
  }
}

/** @param {Parameters<typeof startRun>[0]} locator */
async function loadRecoveredRun(locator) {
  const module = await loadActiveRunRecoveryModule();
  if (!module || !activeRunRecoveryController) {
    reportActiveRunRecoveryUnavailable();
    return null;
  }
  const recovery = activeRunRecoveryController.load(locator);
  if (recovery.status === "recovered" && recovery.run) {
    activeRunRecoveryUnavailableReported = false;
    return recovery.run;
  }
  if (
    recovery.status === "invalid" ||
    recovery.status === "unavailable"
  ) {
    reportActiveRunRecoveryUnavailable();
  }
  const nextRecovery = activeRunRecoveryController.begin(locator, {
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
  campfireResumeView ??= module.createCampfireResumeView({
    onContinue: () => {
      lastTick = performance.now();
      if (run.status === "paused") {
        transition({ type: "pause" });
        canvas.focus({ preventScroll: true });
      } else {
        hintVisible = Boolean(run.challenge?.hintRevealed);
        syncChallengeDialog();
      }
      announce("Campfire checkpoint continued.");
      showEvent("Campfire checkpoint continued.");
    },
    onRestart: async () => {
      const cleared = activeRunRecoveryController?.clear();
      if (cleared?.status === "unavailable") {
        reportActiveRunRecoveryUnavailable();
      }
      await startFreshRun(true);
      if (activeRunRecoveryUnavailableReported) {
        reportActiveRunRecoveryUnavailable(true);
      }
    }
  });
  campfireResumeView.show(run, {
    levelName: currentLevel.name,
    learningDeckName: currentLearningDeckOption().label,
    labyrinthNumber: currentLabyrinthNumber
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
 * @param {ReturnType<typeof createDailyContract> | null} [daily]
 * @param {ReturnType<typeof createRun> | null} [recoveredRun]
 */
async function startRun(locator, daily = null, recoveredRun = null) {
  if (!daily) {
    await loadRegionTheme();
  }
  activeFirstLight = false;
  offlineContinuityActive = false;
  activeDaily = daily;
  runResultState = null;
  dailyQuestionIndex = 0;
  document.body.dataset.runMode = daily ? "daily" : "quest";
  completedQuestIdle = false;
  currentLevel = getQuestLevel(locator.levelId);
  currentLabyrinthNumber = locator.labyrinthNumber;
  const ruleset = daily
    ? getClassicRunRuleset(currentLabyrinthNumber)
    : normalizeRunRuleset(
        rulesetIdentityFromLocator(locator),
        currentLabyrinthNumber
      );
  if (!ruleset) {
    throw new Error("Run ruleset identity is invalid.");
  }
  run =
    recoveredRun ??
    createRun(
      locator.seed,
      {
        ...getLabyrinthConfig(currentLevel.id, currentLabyrinthNumber),
        ruleset
      }
    );
  runActionLog = createRunActionLog();
  runActionLogOverflowed = false;
  pendingRunReplay = null;
  if (!daily && !recoveredRun) {
    const fingerprint = labyrinthFingerprint(run);
    if (!questProgress.usedMapFingerprints.includes(fingerprint)) {
      questProgress = saveQuestProgress(rememberMap(questProgress, fingerprint));
    }
    activeRunLocator = saveActiveRunLocator({
      ...locator,
      pending: false
    });
  }
  lastTick = performance.now();
  questionRequestKey = "";
  runFinished = false;
  storyEntries = [];
  hideSkipWarning();
  addStory(
    recoveredRun
      ? `Campfire checkpoint found in Labyrinth ${currentLabyrinthNumber}. The Run is paused until you choose.`
      : daily
      ? `${daily.date} UTC Daily begins. Recover every Echo; your Quest stays unchanged.`
      : `Labyrinth ${currentLabyrinthNumber} of ${QUEST_LABYRINTH_COUNT} begins. Recover every Echo.`,
    "start"
  );
  const questIIStorylet =
    !daily &&
    getQuestContentPackId(questProgress.questId) === QUEST_II_CONTENT_PACK_ID
      ? questIIStoryletFor(currentLabyrinthNumber)
      : null;
  if (questIIStorylet?.eventKind === "region-arrival") {
    addStory(getQuestIIStoryletLogEntry(currentLabyrinthNumber), "region");
  }
  if (elements.resultDialog.open) {
    elements.resultDialog.close();
  }
  if (elements.recordsDialog.open) {
    elements.recordsDialog.close();
  }
  if (elements.challengeDialog.open) {
    elements.challengeDialog.close();
  }
  if (elements.dailyDialog.open) {
    elements.dailyDialog.close();
  }
  dailyOpener = null;
  resumeAfterDaily = false;
  updateInterface();
  if (recoveredRun) {
    announce("Campfire checkpoint found. Choose Continue Run or Restart Run.");
    showEvent("Campfire checkpoint found. The Run remains paused.");
    return;
  }
  canvas.focus({ preventScroll: true });
  announce(
    daily
      ? `Today’s shared Labyrinth for ${daily.date} UTC. ${echoesRemain(run.echoes.length)}`
      : `${currentLevel.name}, Labyrinth ${currentLabyrinthNumber} of ${QUEST_LABYRINTH_COUNT}. ${echoesRemain(run.echoes.length)}`
  );
  showEvent(
    daily
      ? "Today’s Daily is ready. Find the Echoes."
      : `Labyrinth ${currentLabyrinthNumber} ready. Find the Echoes.`
  );
  if (lifetimeReturnConfirmed) {
    lifetimeReturnConfirmed = false;
    announce("Lifetime access unlocked. Your saved Run is ready.");
    showEvent("Lifetime access unlocked. Your saved Run is ready.");
  }
  if (!daily && activeRunRecoveryUnavailableReported) {
    reportActiveRunRecoveryUnavailable(true);
  }
}

function startFirstLight() {
  firstLightEntryPending = false;
  firstLightHandoff = false;
  deferredCloudQuest = null;
  activeFirstLight = true;
  activeDaily = null;
  runResultState = null;
  mustChooseLevel = false;
  completedQuestIdle = false;
  document.body.dataset.runMode = "first-light";
  currentLevel = getQuestLevel("bright-start");
  currentLabyrinthNumber = 1;
  run = createFirstLightRun();
  runActionLog = createRunActionLog();
  runActionLogOverflowed = false;
  pendingRunReplay = null;
  lastTick = performance.now();
  questionRequestKey = "";
  runFinished = false;
  hintVisible = false;
  storyEntries = [];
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
  resumeAfterDaily = false;
  updateInterface();
  canvas.focus({ preventScroll: true });
  announce(
    "First Light. One Echo and one Warden stand between you and the Gate."
  );
  showEvent("First Light is ready. Follow the passage to the Echo.");
}

function openFirstLightOffer() {
  if (!elements.firstLightDialog.open) {
    elements.firstLightDialog.showModal();
  }
  requestAnimationFrame(() => {
    elements.firstLightTitle.focus({ preventScroll: true });
  });
}

/** @param {boolean} [skipLifetimeReturn] true after a Lifetime view that never loaded */
async function initializeRunEntry(skipLifetimeReturn = false) {
  if (dailyRequest.status === "current") {
    startDailyRun();
    return;
  }
  if (dailyRequest.status === "expired") {
    document.body.dataset.runMode = "daily";
    updateInterface();
    openDailyDialog();
    return;
  }
  // The kept Checkout Session waits for the next Unlock, so Run entry must not confirm it again.
  if (!skipLifetimeReturn && !(await resolveLifetimeReturn())) {
    firstLightEntryPending = false;
    return;
  }
  if (lifetimeReturnConfirmed && activeRunLocator !== null) {
    await resumePendingRun();
    return;
  }
  if (locationSeed !== null || activeRunLocator !== null) {
    const locator = activeRunLocator;
    if (new URL(window.location.href).searchParams.get("postcard") === "1") {
      const { parseEchoPostcard } = await import("./game/echo-postcard.js");
      echoPostcardRequest = parseEchoPostcard(new URL(window.location.href));
    }
    const sharedParametersNeedNotice =
      locationSeed !== null && hasInvalidSharedParameters();
    await startSharedRun(
      normalizedLocationSeed ?? locator?.seed ?? run.seed,
      currentLevel.id,
      currentLabyrinthNumber,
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
      completedQuestIdle = true;
      updateInterface();
      announce("Quest complete. Your restored Echo Atlas has all five Sigils.");
      showEvent("Quest complete. Open the Atlas or start a New Quest.");
      return;
    }
    await startFreshRun();
    return;
  }
  if (mustChooseLevel) {
    if (firstLightEntryPending) {
      openFirstLightOffer();
      return;
    }
    await openLevelPicker(true);
  }
}

function currentDailyContract() {
  return createDailyContract(utcDateKey());
}

function startDailyRun() {
  const daily = currentDailyContract();
  const locator = /** @type {{
   *   version: 2,
   *   runId: string,
   *   pending: boolean,
   *   seed: string,
   *   levelId: string,
   *   labyrinthNumber: number
   * }} */ ({
    version: 2,
    runId: `daily-${daily.date}`,
    pending: false,
    seed: daily.seed,
    levelId: daily.levelId,
    labyrinthNumber: daily.labyrinthNumber
  });
  window.history.replaceState(
    {},
    "",
    `/play?daily=${encodeURIComponent(daily.date)}`
  );
  void startRun(locator, daily);
}

/** @param {HTMLElement | null} [opener] */
function openDailyDialog(opener) {
  if (!elements.dailyDialog.open) {
    const active = document.activeElement;
    dailyOpener =
      opener ??
      (active instanceof HTMLElement && !elements.dailyDialog.contains(active)
        ? active
        : null);
  }
  const currentDaily = currentDailyContract();
  resumeAfterDaily = run.status === "active";
  if (resumeAfterDaily) {
    togglePause();
  }
  const record = loadDailyRecord(currentDaily.date);
  elements.dailyDate.textContent = `${currentDaily.date} UTC`;
  elements.dailyBoardDate.textContent = currentDaily.date;
  elements.dailyRecord.textContent = record?.completed
    ? `Personal Best ${formatTime(record.bestElapsedMs ?? 0)} · ${record.bestMoves} moves. Stored only on this device.`
    : "No Daily escape recorded today. Results stay only on this device.";
  const expiredRequest =
    dailyRequest.status === "expired" && activeDaily === null;
  const expiredActive =
    activeDaily !== null && !isDailyCurrent(activeDaily);
  const expiredDate = expiredActive
    ? activeDaily?.date ?? null
    : dailyRequest.requestedDate;
  elements.dailyExpired.hidden = !expiredRequest && !expiredActive;
  elements.dailyExpired.textContent = expiredRequest || expiredActive
    ? expiredDate
      ? `${expiredDate} has expired. Daily links change at the UTC date boundary; today is ${currentDaily.date}.`
      : `That Daily link has an invalid date. Today’s UTC Daily is ${currentDaily.date}.`
    : "";
  elements.dailyStart.textContent = activeDaily && !expiredActive
    ? "Restart today’s Daily"
    : "Start today’s Daily";
  elements.dailyClose.textContent =
    expiredRequest || expiredActive ? "Return to Quest" : "Close";
  void refreshVerifiedDailyBoard(currentDaily);
  void refreshDailyConstellation(currentDaily, record?.completed === true);
  if (!elements.dailyDialog.open) {
    elements.dailyDialog.showModal();
  }
  requestAnimationFrame(() => {
    elements.dailyTitle?.focus?.({ preventScroll: true });
  });
}

/**
 * The Constellation is a post-escape surface: it is reached only from the
 * Daily dialog, and only once this device has a recorded escape for today's
 * Daily. No URL opens it, so there is no pre-escape path to it.
 *
 * @param {ReturnType<typeof createDailyContract>} daily
 * @param {boolean} escaped
 */
async function refreshDailyConstellation(daily, escaped) {
  const requestId = ++dailyConstellationRequestId;
  elements.dailyConstellation.hidden = !escaped;
  elements.dailyConstellationRetry.hidden = true;
  if (!escaped) {
    return;
  }
  const board = await loadDailyConstellationBoard();
  if (!board) {
    if (requestId === dailyConstellationRequestId) {
      elements.dailyConstellationMap.hidden = true;
      elements.dailyConstellationStatus.dataset.state = "error";
      elements.dailyConstellationStatus.textContent = dailyConstellationBoardFailures > 1
        ? "The Constellation is unavailable. Reload to try again."
        : "The Constellation could not be loaded. Your Daily result is unaffected.";
      elements.dailyConstellationRetry.hidden = dailyConstellationBoardFailures > 1;
    }
    return;
  }
  await board.refreshDailyConstellation(
    {
      map: elements.dailyConstellationMap,
      status: elements.dailyConstellationStatus,
      retry: elements.dailyConstellationRetry,
      load: () => playerController.getDailyConstellation(),
      errorStatus,
      sizeFor: (/** @type {typeof daily} */ current) =>
        getLabyrinthConfig(current.levelId, current.labyrinthNumber).size
    },
    daily,
    () => requestId !== dailyConstellationRequestId
  );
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
  offlineContinuityBridgePromise ??= import(
    "./game/offline-continuity-bridge.js"
  )
    .then(({ createOfflineContinuityBridge }) =>
      createOfflineContinuityBridge(
        playerController,
        elements.challengeSource,
        () =>
          activeRunLocator
            ? { ...activeRunLocator, questId: questProgress.questId }
            : null,
        () => run,
        () => activeFirstLight,
        () => activeDaily !== null,
        () => navigator.onLine,
        announce,
        showEvent,
        updateInterface,
        transition,
        () => campfireResumeView?.close(),
        () => {
          if (elements.resultDialog.open) {
            elements.resultDialog.close();
          }
        },
        loadChallengeQuestion,
        (question, ordinal, key) => {
          if (
            run.status !== "challenge" ||
            !run.challenge ||
            questionRequestKey !== key
          ) {
            return;
          }
          questProgress = saveQuestProgress(
            rememberQuestion(questProgress, question.id, ordinal)
          );
          transition({ type: "provide-question", question });
        },
        () => canvas.focus({ preventScroll: true }),
        (active) => {
          if (active) {
            questionRequestKey = "";
          }
          offlineContinuityActive = active;
        },
        clearOfflineActiveRun
      )
    )
    .catch((error) => {
      offlineContinuityBridgePromise = null;
      throw error;
    });
  return offlineContinuityBridgePromise;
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
          : questProgress.questId
    })
  );
}

function clearOfflineActiveRun() {
  activeRunLocator = null;
  clearActiveRunLocator();
}

function closeDailyDialog() {
  if (
    dailyRequest.status === "expired" && activeDaily === null ||
    activeDaily !== null && !isDailyCurrent(activeDaily)
  ) {
    returnToQuest();
    return;
  }
  elements.dailyDialog.close();
  if (dailyOpener?.isConnected) {
    dailyOpener.focus();
  }
  dailyOpener = null;
  if (resumeAfterDaily && run.status === "paused") {
    togglePause();
  }
  resumeAfterDaily = false;
}

function returnToQuest() {
  window.location.assign("/play");
}

/** @param {boolean} [replaceRunIdentity] */
async function startFreshRun(replaceRunIdentity = false) {
  const levelId = questProgress.levelId;
  const labyrinthNumber = questProgress.labyrinthNumber;
  let locator;
  if (
    activeRunLocator?.levelId === levelId &&
    activeRunLocator.labyrinthNumber === labyrinthNumber
  ) {
    const storedRuleset = normalizeRunRuleset(
      rulesetIdentityFromLocator(activeRunLocator),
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
              ...activeRunLocator,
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
          : activeRunLocator
      ),
      questId: questProgress.questId
    };
  } else {
    locator = {
      ...createFreshLocator(levelId, labyrinthNumber),
      questId: questProgress.questId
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
    (activeRunLocator?.version === 2 || activeRunLocator?.version === 3) &&
    activeRunLocator.pending === false &&
    activeRunLocator.runId === runId;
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
    questId: questProgress.questId
  };
  // A share link without the player's own run ID keeps its legacy revision.
  const ownRun =
    typeof runId === "string" &&
    activeRunLocator?.runId === runId &&
    activeRunLocator.seed === seed &&
    activeRunLocator.levelId === levelId &&
    activeRunLocator.labyrinthNumber === labyrinthNumber;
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
    const savedLocator = activeRunLocator;
    if (await startFreshRun(true)) {
      // The v1 share URL would reject the v2 locator on the next reload.
      window.history.replaceState({}, "", "/play");
      const notice =
        "This saved Run used an older Windway layout that could trap the Explorer. A fresh Run started.";
      announce(notice);
      showEvent(notice);
      if (activeRunRecoveryUnavailableReported) {
        reportActiveRunRecoveryUnavailable(true);
      }
      return true;
    }
    // A refused replacement keeps the admitted legacy Run and its checkpoint.
    if (!savedLocator || !canRecover) return false;
    activeRunLocator = saveActiveRunLocator(savedLocator);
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
  if (echoPostcardRequest) {
    announce(
      "Echo Postcard opened. This is normal play from a seed-only invitation."
    );
    showEvent(
      "Echo Postcard opened. No Explorer identity, result, or route was shared."
    );
  }
  if (activeRunRecoveryUnavailableReported) {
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
    ...questProgress.usedMapFingerprints,
    labyrinthFingerprint(run)
  ]);
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const seed = createSeed();
    if (seed === run.seed) {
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
        questId: questProgress.questId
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
        questId: questProgress.questId
      });
    }
  }

  throw new Error("Could not create a fresh Labyrinth for this Quest.");
}

const LEVEL_DIALOG_STEP_COUNT = 3;

/**
 * The level dialog is one decision per step (HM-01): Practice Intention,
 * Learning Deck, then Quest Level. `data-step` on the dialog drives which
 * step's markup is visible (see daylight.css); this also moves the
 * accessible name and keyboard focus to the step becoming visible, since a
 * screen-reader user gets no other signal that the view changed under them.
 *
 * @param {number} step
 */
function setLevelDialogStep(step) {
  elements.levelDialog.dataset.step = String(step);
  // `level-dialog-progress` stays `aria-hidden` so a screen reader reading
  // the dialog's own content doesn't hit it a second time as a stray
  // paragraph; referencing it here still folds "Step X of 3" into the
  // dialog's spoken name, which aria-labelledby computes from an
  // aria-hidden element's text by design.
  elements.levelDialog.setAttribute(
    "aria-labelledby",
    `level-dialog-progress level-title-${step}`
  );
  elements.levelDialogProgress.textContent = `Step ${step} of ${LEVEL_DIALOG_STEP_COUNT}`;
  requestAnimationFrame(() => {
    const heading = elements.levelDialog.querySelector(
      `.level-dialog__step[data-step="${step}"] h2`
    );
    if (heading instanceof HTMLElement) {
      heading.focus({ preventScroll: true });
    }
  });
}

function renderLearningDeckOptions() {
  void import("./player/deck-picker.js")
    .then((module) =>
      module.renderLearningDeckOptions(
        elements.learningDeckOptions,
        questProgress?.learningDeckId
      )
    )
    .catch(() => {});
}

function selectedPracticeIntention() {
  const selected = elements.practiceIntentionOptions.querySelector(
    "input[name='practice-intention']:checked"
  );
  if (!(selected instanceof HTMLInputElement)) {
    return DEFAULT_PRACTICE_INTENTION;
  }
  return selected.value || DEFAULT_PRACTICE_INTENTION;
}

function renderPracticeIntentionGuidance() {
  const intention = selectedPracticeIntention();
  const currentQuestLevel = getQuestLevel(questProgress.levelId);
  const currentDeck = learningDeckForNewQuest(questProgress);
  const guidance =
    intention === "review"
      ? `Review keeps ${currentQuestLevel.name} and ${currentDeck.label} selected as you continue.`
      : intention === "challenge"
        ? currentQuestLevel.number >= HIGHEST_PUBLISHED_QUEST_LEVEL_NUMBER
          ? `Challenge is unavailable: no higher Quest Level is published than ${currentQuestLevel.name}. Choose Explore or Review.`
          : `Challenge requires a Quest Level above ${currentQuestLevel.name}. Choose it ahead; nothing changes automatically.`
        : "Explore leaves the reviewed Quest Level and Learning Deck choices open. Choose both ahead.";
  const label =
    intention === "review"
      ? "Review"
      : intention === "challenge"
        ? "Challenge"
        : "Explore";
  elements.practiceIntentionGuidance.textContent = guidance;
  elements.practiceIntentionStatus.dataset.state = "";
  elements.practiceIntentionStatus.textContent = `${label} selected. ${guidance}`;
}

function resetPracticeIntention() {
  const neutral = elements.practiceIntentionOptions.querySelector(
    `input[name='practice-intention'][value='${DEFAULT_PRACTICE_INTENTION}']`
  );
  if (neutral instanceof HTMLInputElement) {
    neutral.checked = true;
  }
  renderPracticeIntentionGuidance();
}

function selectedLearningDeckOption() {
  const selected = elements.learningDeckOptions.querySelector(
    "input[name='learning-deck']:checked"
  );
  if (!(selected instanceof HTMLInputElement)) {
    return getDefaultLearningDeckOption();
  }
  const learningDeck = getPublishedLearningDeckOption(
    selected.value,
    selected.dataset.revision
  );
  if (!learningDeck) {
    throw new Error("Selected Learning Deck is unavailable.");
  }
  return learningDeck;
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
    if (localStorage.getItem(MIXED_FALLBACK_KEY) === questProgress.questId) {
      return "";
    }
    localStorage.setItem(MIXED_FALLBACK_KEY, questProgress.questId);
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
    questProgress.learningDeckId
  );
  if (!learningDeck) {
    throw new Error("Current Quest Learning Deck is unavailable.");
  }
  return learningDeck;
}

/**
 * @param {string} levelId
 * @param {string} [seed]
 * @param {{ deckId: string, label: string, revisionId: string }} [learningDeck]
 * @param {string} [practiceIntention]
 */
async function startNewQuest(
  levelId,
  seed,
  learningDeck = getDefaultLearningDeckOption(),
  practiceIntention = DEFAULT_PRACTICE_INTENTION
) {
  const { validatePracticeIntention } = await import(
    "./player/practice-intention.js"
  );
  const selectedLevel = getQuestLevel(levelId);
  const currentQuestLevel = getQuestLevel(questProgress.levelId);
  const currentDeck = learningDeckForNewQuest(questProgress);
  const intentionValidation = validatePracticeIntention({
    intention: practiceIntention,
    selectedLevelNumber: selectedLevel.number,
    currentLevelNumber: currentQuestLevel.number,
    selectedDeckId: learningDeck.deckId,
    currentDeckId: currentDeck.deckId,
    highestPublishedLevelNumber: HIGHEST_PUBLISHED_QUEST_LEVEL_NUMBER
  });
  if (!intentionValidation.valid) {
    elements.practiceIntentionStatus.dataset.state = "error";
    elements.practiceIntentionStatus.textContent = intentionValidation.message;
    announce(intentionValidation.message);
    return false;
  }
  const nextProgress = createQuestProgress(
    selectedLevel.id,
    1,
    createQuestId(getNextQuestContentPackId(questProgress)),
    learningDeck
  );
  const ruleset = getQuestRunRuleset(nextProgress.labyrinthNumber);
  const locator = seed
    ? {
        ...withRunAccessId({
          version: 3,
          runId: createRunAccessId(),
          pending: false,
          seed,
          levelId: nextProgress.levelId,
          labyrinthNumber: nextProgress.labyrinthNumber,
          atlasRegionId: ruleset.atlasRegionId,
          rulesetRevision: ruleset.revision
        }),
        questId: nextProgress.questId
      }
    : {
        ...createFreshLocator(
          nextProgress.levelId,
          nextProgress.labyrinthNumber
        ),
        questId: nextProgress.questId
      };
  if (!(await authorizeRunLocator(locator))) {
    return false;
  }
  if (firstLightHandoff) {
    deferredCloudQuest = null;
    firstLightHandoff = false;
  }
  questProgress = saveQuestProgress(nextProgress);
  void loadQuestContinuityController("new-quest").then((controller) =>
    controller?.queueBoundary(questProgress) ?? false
  );
  currentLabyrinthNumber = questProgress.labyrinthNumber;
  window.history.replaceState({}, "", "/play");
  await beginActiveRunRecovery(locator);
  await startRun(locator);
  return true;
}

/**
 * @param {string} levelId
 * @param {number} labyrinthNumber
 * @param {string} seed
 * @param {{ atlasRegionId?: string, revision?: string }} [rulesetIdentity]
 * @param {string} [recordQuestId]
 */
async function startRecordedLabyrinth(
  levelId,
  labyrinthNumber,
  seed,
  rulesetIdentity,
  recordQuestId
) {
  const ruleset = normalizeRunRuleset(rulesetIdentity, labyrinthNumber);
  if (!ruleset) {
    throw new Error("Run ruleset identity is invalid.");
  }
  const nextProgress = createQuestProgress(
    levelId,
    labyrinthNumber,
    createQuestId(
      typeof recordQuestId === "string"
        ? getQuestContentPackId(recordQuestId)
        : getQuestContentPackId(questProgress.questId)
    ),
    learningDeckForNewQuest(questProgress)
  );
  const locator = {
    ...withRunAccessId({
      version: 3,
      runId: createRunAccessId(),
      pending: false,
      seed,
      levelId,
      labyrinthNumber,
      atlasRegionId: ruleset.atlasRegionId,
      rulesetRevision: ruleset.revision
    }),
    questId: nextProgress.questId
  };
  if (!(await authorizeRunLocator(locator))) {
    return false;
  }
  questProgress = saveQuestProgress(nextProgress);
  void loadQuestContinuityController("new-quest").then((controller) =>
    controller?.queueBoundary(questProgress) ?? false
  );
  window.history.replaceState({}, "", "/play");
  await beginActiveRunRecovery(locator);
  await startRun(locator);
  return true;
}

/** @param {boolean} [requireChoice] */
async function openLevelPicker(requireChoice = false) {
  if (!(await canOpenStartChoice())) {
    return false;
  }
  if (activeFirstLight) {
    firstLightHandoff = true;
    deferredCloudQuest = null;
    activeFirstLight = false;
    document.body.dataset.runMode = "quest";
    if (run.status === "active") {
      run = applyAction(run, { type: "pause" });
    }
  }
  mustChooseLevel = requireChoice;
  renderLearningDeckOptions();
  resetPracticeIntention();
  if (elements.firstLightDialog.open) {
    elements.firstLightDialog.close();
  }
  if (elements.recordsDialog.open) {
    elements.recordsDialog.close();
  }
  if (elements.resultDialog.open) {
    elements.resultDialog.close();
  }
  if (!elements.levelDialog.open) {
    elements.levelDialog.showModal();
  }
  setLevelDialogStep(1);
  return true;
}

/** @param {{ runId: string, seed: string, levelId: string, labyrinthNumber: number } & Record<string, unknown>} locator */
async function authorizeRunLocator(locator) {
  const resumingAdmittedRun = isAdmittedRunResume(
    activeRunLocator,
    locator
  );
  activeRunLocator = saveActiveRunLocator(
    /** @type {Parameters<typeof saveActiveRunLocator>[0]} */ ({
      ...locator,
      pending: !resumingAdmittedRun
    })
  );
  return canStartAnotherLabyrinth(locator, resumingAdmittedRun);
}

async function canOpenStartChoice() {
  if (
    !demoAccessPending ||
    !requiresDemoAccount(playerController.hasAuthenticatedUser())
  ) {
    demoAccessPending = false;
    return true;
  }
  const signedIn =
    playerController.hasAuthenticatedUser() ||
    await playerController.isAuthenticated();
  if (signedIn) {
    clearPendingGuestDemo();
    demoAccessPending = false;
    return true;
  }
  showDemoAccountGate();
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
    announce("Run access could not be checked. Try again.");
    showEvent("Run access could not be checked. Your Run was not consumed.");
    return false;
  }
  const signedIn =
    playerController.hasAuthenticatedUser() ||
    await playerController.isAuthenticated();
  if (demoAccessPending && !signedIn && requiresDemoAccount(false)) {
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
        demoAccessPending = false;
        return true;
      }
      markGuestDemoComplete();
      demoAccessPending = true;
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
  if (demoAccessPending) {
    clearPendingGuestDemo();
    demoAccessPending = false;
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
    latestRunAccess = {
      freeRunsRemaining: Number(access.freeRunsRemaining ?? 0),
      state: String(access.state ?? "")
    };
    if (latestRunAccess.state === "free" && latestRunAccess.freeRunsRemaining <= 1) {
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
    announce("Run access could not be checked. Try again.");
    showEvent("Run access could not be checked. Your Run was not consumed.");
    return false;
  }
}

/** @param {{ state: string, freeRunsRemaining: number }} access */
function showRunAccessGate(access) {
  if (access.state !== "membership-blocked") {
    if (elements.levelDialog.open) {
      elements.levelDialog.close();
    }
    if (elements.recordsDialog.open) {
      elements.recordsDialog.close();
    }
    if (elements.resultDialog.open) {
      elements.resultDialog.close();
    }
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
  if (elements.levelDialog.open) {
    elements.levelDialog.close();
  }
  if (!elements.resultDialog.open) {
    elements.resultDialog.showModal();
  }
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
    view?.renderRunRecords(elements.runRecords, runRecords, {
      formatTime,
      formatRunRulesetLabel,
      announce
    }) ?? false
  );
}

let dailyBoardRequest = 0;

// The board copy lives in index.html so it shows before the board chunk loads.
function renderDailyBoardNote() {
  dailyBoardElements.note.textContent =
    dailyBoardElements.note.dataset[
      playerController.hasAuthenticatedUser() ? "signedIn" : "guest"
    ] ?? "";
}

/**
 * @param {"loading" | "error"} state
 */
function setDailyBoardStatus(state) {
  dailyBoardElements.list.replaceChildren();
  dailyBoardElements.retry.hidden = state !== "error";
  dailyBoardElements.status.dataset.state = state;
  dailyBoardElements.status.textContent =
    dailyBoardElements.status.dataset[state] ?? "";
}

/** @param {ReturnType<typeof createDailyContract>} daily */
async function refreshVerifiedDailyBoard(daily) {
  const request = ++dailyBoardRequest;
  renderDailyBoardNote();
  setDailyBoardStatus("loading");
  dailyBoardElements.list.parentElement?.setAttribute("aria-busy", "true");
  const board = await loadVerifiedDailyBoard();
  if (
    request !== dailyBoardRequest ||
    dailyBoardElements.date.textContent !== daily.date
  ) {
    return;
  }
  dailyBoardElements.list.parentElement?.removeAttribute("aria-busy");
  if (!board) {
    setDailyBoardStatus("error");
    return;
  }
  await board.refreshVerifiedDailyBoard(
    dailyBoardElements,
    {
      load: () => playerController.getVerifiedDailyLeaderboard(),
      errorStatus
    },
    daily.date
  );
}

/**
 * @template T
 * @param {(view: NonNullable<typeof loadedLifetimeView>) => T | Promise<T>} use
 * @param {T} fallback
 * @param {string} [note] text after "Try again" when a Run is at stake
 * @returns {Promise<T>}
 */
async function withLifetimeView(use, fallback, note) {
  const view = await loadLifetimeView(note);
  if (!view) {
    return fallback;
  }
  loadedLifetimeView = view;
  return use(view);
}

async function openLifetimeCheckout() {
  if (pendingLifetimeSessionId) {
    await confirmLifetimeSession(pendingLifetimeSessionId);
    pendingLifetimeSessionId = "";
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
  lifetimeUnlockResumed = activeRunLocator !== null;
  lifetimeView.close();
  if (!lifetimeUnlockResumed) {
    return;
  }
  let started = false;
  try {
    started = await resumePendingRun();
  } finally {
    if (!started) {
      lifetimeUnlockResumed = false;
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
    pendingLifetimeSessionId = sessionId;
    await confirmLifetimeSession(sessionId);
    pendingLifetimeSessionId = "";
    removeCheckoutParameters(url);
    lifetimeReturnConfirmed = activeRunLocator !== null;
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
  const offerFirstLight = firstLightEntryPending;
  const enter = (/** @type {boolean} */ keepSession) => {
    // The close event is queued, so a dialog that reopened since then wins.
    if (lifetimeUnlockResumed || elements.lifetimeDialog.open) {
      return;
    }
    elements.lifetimeDialog.removeEventListener("close", enterOnClose);
    // A view that never loaded was not dismissed, so the next Unlock may retry the confirm.
    if (!keepSession) {
      pendingLifetimeSessionId = "";
      removeCheckoutParameters(new URL(window.location.href));
    }
    firstLightEntryPending = offerFirstLight;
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
  if (!activeRunLocator) {
    lifetimeReturnConfirmed = false;
    return false;
  }
  lifetimeReturnConfirmed = true;
  try {
    return await startSharedRun(
      activeRunLocator.seed,
      activeRunLocator.levelId,
      activeRunLocator.labyrinthNumber,
      false,
      activeRunLocator.runId,
      rulesetIdentityFromLocator(activeRunLocator)
    );
  } finally {
    // A Campfire resume or a failed start returns before startRun reads the flag.
    lifetimeReturnConfirmed = false;
  }
}

function showDemoAccountGate() {
  // A gate without an end card on screen belongs to no finished Run, so a late sign-in restores no art.
  if (!elements.resultDialog.open) {
    runResultState = null;
  }
  elements.resultKicker.textContent = "Demo complete";
  elements.resultTitle.textContent = "Create an account for three free Runs.";
  elements.resultSummary.textContent =
    "You completed your Guest Run. Create an account to start three more Runs and continue your Quest.";
  clearResultCard();
  elements.replay.dataset.resultAction = "create-account";
  elements.replay.textContent = "Create account for three Runs";
  elements.freshRun.hidden = true;
  if (elements.levelDialog.open) {
    elements.levelDialog.close();
  }
  if (elements.recordsDialog.open) {
    elements.recordsDialog.close();
  }
  if (!elements.resultDialog.open) {
    elements.resultDialog.showModal();
  }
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
  if (activeDaily) {
    return;
  }
  if (!signedIn) {
    demoAccessPending = demoAccessPending || requiresDemoAccount(false);
    return;
  }
  if (elements.replay.dataset.resultAction !== "create-account") {
    return;
  }
  demoAccessPending = false;
  if (runResultState) {
    elements.resultDialog.dataset.resultState = runResultState;
  }
  const questComplete = questProgress.complete;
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
    renderDailyBoardNote();
  }
  const userId = signedIn ? playerController.getAuthenticatedUserId() : null;
  if (playerController.auth() && hasRunReplayOwnerMismatch(userId)) {
    void clearActiveRunRecoveryForIdentityChange().catch(() => {});
  }
  runRecords = loadRunRecords(undefined, userId);
  bestEscapeRecord = bestEscape(runRecords);
  if (elements.recordsDialog.open) {
    void renderRunRecords();
  }
  if (signedIn || loadedAccessSettingsContinuity) {
    void (
      loadedAccessSettingsContinuity
        ? Promise.resolve(loadedAccessSettingsContinuity)
        : loadAccessSettingsContinuity()
    ).then(async (continuity) => {
      if (!continuity) {
        return;
      }
      loadedAccessSettingsContinuity = continuity;
      const nextUserId = userId ?? "";
      syncedAccessSettingsUserId = nextUserId;
      const record = await continuity.selectUser(nextUserId);
      loadedAccessSettingsOpener?.replaceSavedSettings(record.settings);
    });
  } else {
    syncedAccessSettingsUserId = "";
    const local = loadAccessSettings();
    applyAccessSettings(local);
    renderer.render(run);
    syncTrailCompass();
    loadedAccessSettingsOpener?.replaceSavedSettings(local);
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
        runRecords = loadRunRecords();
        bestEscapeRecord = bestEscape(runRecords);
        if (elements.recordsDialog.open) {
          void renderRunRecords();
        }
      },
      recovery: activeRunRecoveryController,
      report: reportActiveRunRecoveryScrubFailed,
      setActive: (active) => {
        offlineContinuityActive = active;
      },
      announce,
      showEvent
    })
  );
}

/**
 * @param {"initial" | "new-quest" | "terminal" | "online"} [loadKind]
 * @returns {Promise<QuestContinuityController | null>}
 */
function loadQuestContinuityController(loadKind = "initial") {
  if (questContinuityControllerPromise) {
    if (loadKind === questContinuityLoadKind || loadKind === "initial") {
      return questContinuityControllerPromise;
    }
    return questContinuityControllerPromise.then((controller) =>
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
  questContinuityLoadKind = loadKind;
  const loading = controllerModule.then(({
      createQuestContinuityController
    }) => {
      questContinuityController = createQuestContinuityController({
        loadCloud: () => playerController.getCloudQuestProgress(),
        saveCloud: (progress, revision) =>
          playerController.saveCloudQuestProgress(progress, revision),
        onConflict: showQuestConflict,
        onProgress: receiveCloudQuestProgress,
        onStatus: renderQuestSyncStatus,
        fossils: playerController
      });
      return questContinuityController;
    }).catch(() => {
      failedQuestContinuityLoads.add(loadKind);
      if (questContinuityControllerPromise === loading) {
        questContinuityControllerPromise = null;
        questContinuityLoadKind = null;
      }
      renderQuestSyncStatus("offline");
      return null;
    });
  questContinuityControllerPromise = loading;
  return questContinuityControllerPromise;
}

/**
 * @param {{ local: typeof questProgress, cloud: { progress: typeof questProgress, revision: number, updatedAt?: string } }} conflict
 */
function showQuestConflict(conflict) {
  if (
    firstLightEntryPending ||
    activeFirstLight ||
    firstLightHandoff
  ) {
    return;
  }
  const trigger =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const pauseActiveRun = run.status === "active";
  resumeAfterQuestConflict ||= pauseActiveRun;
  if (pauseActiveRun) {
    togglePause();
  }
  if (elements.levelDialog.open) {
    elements.levelDialog.close();
  }
  const retrying = questConflictViewRetry;
  if (!questConflictViewPromise) {
    const viewModule = retrying
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      ? import("./player/quest-conflict-view.js?retry=1")
      : import("./player/quest-conflict-view.js");
    questConflictViewRetry = true;
    questConflictViewPromise = viewModule.then(({ createQuestConflictView }) =>
      createQuestConflictView({ onChoose: resolveQuestConflictChoice })
    );
  }
  const loading = questConflictViewPromise;
  void loading
    .then((questConflictView) => questConflictView.show(conflict, trigger))
    .catch(() => {
      if (questConflictViewPromise === loading) {
        questConflictViewPromise = null;
      }
      if (resumeAfterQuestConflict && run.status === "paused") {
        togglePause();
      }
      resumeAfterQuestConflict = false;
      announce(
        retrying
          ? "Cloud Quest choice is unavailable. Reload to try again."
          : "Cloud Quest choice is unavailable. Your device Quest is safe."
      );
    });
}

/** @param {"local" | "cloud"} choice */
function resolveQuestConflictChoice(choice) {
  void loadQuestContinuityController().then((controller) =>
    controller?.resolveConflict(choice) ?? false
  ).then((resolved) => {
    if (
      resolved &&
      resumeAfterQuestConflict &&
      run.status === "paused"
    ) {
      togglePause();
    }
    if (resolved) {
      resumeAfterQuestConflict = false;
    }
  }).catch(() => {
    // The choice failed to install, so the conflict stays open and the run
    // stays paused rather than stranding the Explorer on a dead dialog.
    announce("Cloud Quest choice is unavailable. Your device Quest is safe.");
  });
}

/**
 * @param {typeof questProgress} progress
 * @param {"cloud" | "merged"} source
 */
function receiveCloudQuestProgress(progress, source) {
  if (
    dailyRequest.status !== "none" ||
    activeDaily !== null ||
    firstLightEntryPending ||
    activeFirstLight ||
    firstLightHandoff ||
    (activeRunLocator !== null &&
      !runFinished &&
      ["active", "paused", "challenge"].includes(run.status))
  ) {
    deferredCloudQuest = { progress, source };
    return;
  }
  if (runFinished || run.status === "won" || run.status === "lost") {
    installCloudQuestProgress(progress, false);
    if (run.status === "won") {
      saveNextBoundaryLocator();
    }
    return;
  }
  installCloudQuestProgress(progress);
}

function applyDeferredCloudQuest() {
  if (!deferredCloudQuest) {
    return;
  }
  const deferred = deferredCloudQuest.progress;
  deferredCloudQuest = null;
  if (
    deferred.questId === questProgress.questId &&
    !isSameQuestIdentity(questProgress, deferred)
  ) {
    // Never merge two Learning Deck identities behind the Explorer's back.
    // The next sync reconciles this pair and opens the Quest conflict choice.
    announce(
      "Cloud Quest uses a different Learning Deck. Your device Quest is safe."
    );
    installCloudQuestProgress(questProgress, false);
    return;
  }
  installCloudQuestProgress(
    selectDeferredQuestProgress(questProgress, deferred),
    false
  );
}

/**
 * @param {typeof questProgress} progress
 * @param {boolean} [startRecoveredRun]
 */
function installCloudQuestProgress(progress, startRecoveredRun = true) {
  questProgress = saveQuestProgress(progress);
  currentLevel = getQuestLevel(questProgress.levelId);
  currentLabyrinthNumber = questProgress.labyrinthNumber;
  mustChooseLevel = false;

  if (!startRecoveredRun) {
    return;
  }
  activeRunLocator = null;
  clearActiveRunLocator();
  if (elements.levelDialog.open) {
    elements.levelDialog.close();
  }
  if (questProgress.complete) {
    completedQuestIdle = true;
    updateInterface();
    announce("Cloud Quest restored. Your Echo Atlas is complete.");
    showEvent("Cloud Quest restored. Start a New Quest when ready.");
    return;
  }
  void startFreshRun();
}

function saveNextBoundaryLocator() {
  activeRunLocator = questProgress.complete
    ? null
    : saveActiveRunLocator(
        createFreshLocator(
          questProgress.levelId,
          questProgress.labyrinthNumber
        )
      );
  if (questProgress.complete) {
    clearActiveRunLocator();
  }
}

/**
 * @param {"local" | "syncing" | "saved" | "offline" | "conflict"} status
 */
function renderQuestSyncStatus(status) {
  if (activeFirstLight) {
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
    completedQuestIdle ||
    !direction ||
    run.status !== "active"
  ) {
    return;
  }
  transition({ type: "move", direction });
}

/** @param {{ viaKeyboard?: boolean }} [options] */
function usePulse({ viaKeyboard = false } = {}) {
  if (
    activeFirstLight ||
    isDemoBlocked() ||
    completedQuestIdle ||
    run.status !== "active"
  ) {
    return;
  }
  // The engine holds a Pulse until pulseExpiresAt clears, so a second one only wastes a charge.
  if (run.pulseExpiresAt !== null) {
    if (viaKeyboard) {
      announce("The Pulse is still active.");
    }
    return;
  }
  transition({ type: "pulse" });
}

function ringBell() {
  if (
    activeFirstLight ||
    isDemoBlocked() ||
    completedQuestIdle ||
    run.status !== "active"
  ) {
    return;
  }
  const shouldRestoreFocus = document.activeElement === elements.bell;
  transition({ type: "ring-bell" });
  if (shouldRestoreFocus && run.status === "active") {
    canvas.focus();
  }
}

function togglePause() {
  if (
    isDemoBlocked() ||
    completedQuestIdle ||
    !activeFirstLight && activeDaily === null && activeRunLocator?.pending ||
    (run.status !== "active" && run.status !== "paused")
  ) {
    return;
  }
  transition({ type: "pause" });
}

function isDemoBlocked() {
  return demoAccessPending && activeDaily === null && !activeFirstLight;
}

// The motion chunk loads on first play and never when motion is reduced.
const playMotion = createMotionPlayer(() => import("./looks/popup/motion.js"));

/** @param {Parameters<typeof applyAction>[1]} action */
function transition(action) {
  const previous = run;
  const previousWardenMode = summarizeWardenMode(previous);
  run = applyAction(run, action);
  const recoveryResult =
    !activeFirstLight && activeDaily === null
      ? activeRunRecoveryController?.record(previous, action, run)
      : null;
  if (activeDaily && !runActionLogOverflowed) {
    const nextLog = tryAppendRunAction(runActionLog, previous, action, run);
    if (nextLog) {
      runActionLog = nextLog;
    } else {
      runActionLogOverflowed = true;
    }
  }
  offlineContinuityBridgePromise?.then((bridge) =>
    bridge.recordTransition(previous, action, run)
  )
    .catch(() => {});
  const eventType = run.event.type;
  const eventMessage = activeFirstLight
    ? run.event.message.replace(/\s+You earned [^.]+\.$/, "")
    : run.event.message;
  const wardenMode = summarizeWardenMode(run);
  const eventChanged =
    eventType !== previous.event.type || run.moves !== previous.moves;

  if (eventChanged && eventType === "pulse") {
    playMotion("flapRipple", elements.canvasFrame, run);
  }
  if (!previous.gate.open && run.gate.open) {
    playMotion("gatePopUp", elements.canvasFrame, run);
  }
  if (eventChanged && eventType === "escaped") {
    playMotion("paperConfetti", elements.canvasFrame, run);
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
      !activeFirstLight &&
      activeDaily === null &&
      getQuestContentPackId(questProgress.questId) === QUEST_II_CONTENT_PACK_ID
        ? questIIStoryletFor(currentLabyrinthNumber)
        : null;
    if (
      !activeFirstLight &&
      activeDaily === null &&
      getQuestContentPackId(questProgress.questId) === QUEST_II_CONTENT_PACK_ID &&
      questIIStorylet &&
      isQuestIIStoryletTriggered(
        questIIStorylet,
        eventType,
        run.event.message
      )
    ) {
      addStory(getQuestIIStoryletLogEntry(currentLabyrinthNumber), "region");
    }
  }
  let actionAnnouncement = "";
  if (trailCompassActive && trailCompassController) {
    // Trail Compass owns the one polite status per player action, and derives
    // Warden mode from the Run itself so this path stays a single status.
    trailCompassController.onTransition(run, previous, action);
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
    recoveryResult?.status === "unavailable" && !activeRunRecoveryUnavailableReported;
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
    pendingRunReplay = recoveryResult.replay ?? null;
  }
  if (!runFinished && (run.status === "won" || run.status === "lost")) {
    void finishRun();
  }
}

/** @type {Promise<unknown> | undefined} */
let questionNarrationPromise;

function syncChallengeDialog() {
  if (run.status === "challenge") {
    questionNarrationPromise ??= import(
      "./learning/question-narration.js"
    )
      .then((module) => module.ensureQuestionNarration())
      .catch(() => null);
  }
  if (run.status !== "challenge" || !run.challenge) {
    stagedGateWardenId = null;
    gateStagingComplete = false;
    elements.gateStagingSkip.hidden = true;
    hintVisible = false;
    hideSkipWarning();
    if (elements.challengeDialog.open) {
      elements.challengeDialog.close();
      canvas.focus({ preventScroll: true });
    }
    return;
  }

  if (!elements.challengeDialog.open) {
    elements.challengeDialog.showModal();
  }

  const isGateWarden = run.challenge.kind === "gate-warden";
  if (isGateWarden && stagedGateWardenId !== run.challenge.wardenId) {
    stagedGateWardenId = run.challenge.wardenId;
    gateStagingComplete = false;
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

  const { question, feedback } = run.challenge;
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
    hintVisible = false;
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
    elements.skipQuestion.hidden = activeFirstLight;
    elements.challengeSource.textContent = "Opening the question scroll…";
    if (
      deferChallengeQuestionForLens &&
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
    if (isGateWarden && !gateStagingComplete) {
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

  deferChallengeQuestionForLens = false;
  clearPostAnswerEchoLens();
  elements.challengeQuestion.textContent = question.prompt;
  elements.hintButton.disabled = false;
  elements.hintButton.textContent =
    run.challenge.hintRevealed && hintVisible ? "Hide Hint" : "Show Hint";
  elements.hintButton.setAttribute(
    "aria-expanded",
    String(run.challenge.hintRevealed && hintVisible)
  );
  elements.questionHint.hidden = !run.challenge.hintRevealed || !hintVisible;
  elements.questionHint.textContent =
    run.challenge.hintRevealed && hintVisible
    ? question.hint
    : "";
  const firstLightNeedsHint =
    activeFirstLight && !run.challenge.hintRevealed;
  elements.skipQuestion.hidden = activeFirstLight;
  elements.skipQuestion.disabled = activeFirstLight;
  elements.skipQuestion.textContent = run.freeQuestionSkipAvailable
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
  echoLensRequestId += 1;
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
  const requestId = ++echoLensRequestId;
  if (!echoLensViewPromise) {
    echoLensViewPromise = import("./learning/echo-lens-view.js").catch(() => null);
  }
  const view = await echoLensViewPromise;
  if (requestId !== echoLensRequestId) {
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
  if (run.status !== "challenge" || !run.challenge?.question) {
    return;
  }
  elements.skipWarningText.textContent =
    run.explorer.vitality === 1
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
  if (run.status !== "challenge" || !run.challenge) {
    return;
  }
  if (activeFirstLight) {
    const key = [
      "first-light",
      run.seed,
      run.challenge.wardenId,
      run.challenge.attempt
    ].join(":");
    if (questionRequestKey === key) {
      return;
    }
    questionRequestKey = key;
    const question = getFirstLightQuestion(run.challenge);
    elements.challengeSource.textContent =
      "First Light uses one reviewed question card from the game.";
    transition({ type: "provide-question", question });
    return;
  }
  const challengeSnapshot = {
    questId: questProgress.questId,
    levelId: currentLevel.id,
    seed: run.seed,
    wardenId: run.challenge.wardenId,
    attempt: run.challenge.attempt,
    challengeKind: /** @type {"warden" | "gate-warden"} */ (
      run.challenge.kind === "gate-warden" ? "gate-warden" : "warden"
    ),
    labyrinthNumber: currentLabyrinthNumber,
    questionOrdinal: questProgress.nextQuestionOrdinal
  };
  const key = questionRequestIdentifier(challengeSnapshot);
  if (questionRequestKey === key) {
    return;
  }
  questionRequestKey = key;

  if (offlineContinuityActive) {
    offlineContinuityBridgePromise?.then((bridge) =>
      bridge.loadQuestion(challengeSnapshot, key, questProgress.usedQuestionIds)
    )
      .catch(() => {});
    return;
  }

  if (activeDaily) {
    const question = getDailyQuestion(activeDaily, dailyQuestionIndex);
    dailyQuestionIndex += 1;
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
          questId: questProgress.questId,
          learningDeckId: questProgress.learningDeckId,
          learningDeckRevision: questProgress.learningDeckRevision,
          usedQuestionIds: questProgress.usedQuestionIds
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
        questProgress.learningDeckId === getDefaultLearningDeckOption().deckId
          ? "mixed"
          : "mixed-fallback";
    }

    if (!questProgress.usedQuestionIds.includes(question.id)) {
      acceptedQuestion = question;
      acceptedOrdinal = request.questionOrdinal;
      acceptedSource = source;
      acceptedDeckSource = deckSource ?? "mixed";
      break;
    }
  }

  if (
    run.status !== "challenge" ||
    !run.challenge ||
    challengeSnapshot.seed !== run.seed ||
    challengeSnapshot.levelId !== currentLevel.id ||
    challengeSnapshot.labyrinthNumber !== currentLabyrinthNumber ||
    challengeSnapshot.wardenId !== run.challenge.wardenId ||
    challengeSnapshot.attempt !== run.challenge.attempt ||
    questionRequestKey !== key ||
    offlineContinuityActive
  ) {
    return;
  }
  if (!acceptedQuestion) {
    elements.challengeSource.textContent =
      "No fresh question card was available. Start a new Quest to reset the Question deck.";
    return;
  }

  questProgress = saveQuestProgress(
    rememberQuestion(questProgress, acceptedQuestion.id, acceptedOrdinal)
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
    run.ruleset.atlasRegionId,
    !activeFirstLight && run.status === "active" && !document.hidden
  );
  renderer.render(run);
  canvas.setAttribute(
    "aria-label",
    activeFirstLight
      ? "First Light maze. Use arrow keys, WASD, or the touch movement controls to move."
      : run.signalBells.length > 0
        ? `Interactive maze with ${
          run.signalBells.filter((bell) => !bell.spent).length
        } unspent visible Signal Bells. Ring Bell appears only while adjacent and Lures revealed ordinary Wardens for one action. Hidden and Gate Wardens are unaffected. Use arrow keys or WASD to move.`
      : run.tideDoors.length > 0
        ? `Interactive maze with visible Tide Doors currently ${
          run.tideDoors[0]?.open ? "open" : "sealed"
        }. Explorer and Wardens share this phase for the action; each successful Move or Pulse changes the next phase. Tide Doors remain visible through Fog. Use arrow keys or WASD to move. Press Q or Space to use Pulse.`
      : run.echoBridges.length > 0
        ? `Interactive maze with matching numbered Echo and Echo Bridge marks. ${
          run.echoBridges
            .map((bridge) =>
              `Pair ${bridge.echoIndex + 1} ${
                bridge.open ? "open" : "sealed"
              }`
            )
            .join(", ")
        }. Each Bridge is visible through Fog and works for Explorer and Warden. Use arrow keys or WASD to move. Press Q or Space to use Pulse.`
      : run.windways.length > 0
        ? "Interactive maze with directional Windway source and destination marks. Use arrow keys or WASD to move. Press Q or Space to use Pulse."
        : "Interactive maze. Use arrow keys or WASD to move. Press Q or Space to use Pulse."
  );
  const collected = run.echoes.filter((echo) => echo.collected).length;
  const difficultyBand = getDifficultyBand(currentLabyrinthNumber);
  if (activeDaily || activeFirstLight) {
    elements.questLevelName.textContent = activeDaily
      ? `Daily · ${activeDaily.date} UTC`
      : "First Light";
  } else {
    // The Quest Level prefix is the part narrow screens drop. Keeping it in
    // its own element hides it visually there while the announced name stays
    // the whole Quest identity.
    const questLevelPrefix = document.createElement("span");
    questLevelPrefix.dataset.questLabelPrefix = "";
    questLevelPrefix.textContent = `Quest Level ${currentLevel.number} · `;
    const contentPackLabel = getQuestContentPackLabel(questProgress.questId);
    elements.questLevelName.replaceChildren(
      questLevelPrefix,
      document.createTextNode(
        `${contentPackLabel}${currentLevel.name} · ${currentLearningDeckOption().label}`
      )
    );
  }
  elements.questStage.textContent = activeDaily
    ? `${currentLevel.name} · Labyrinth ${currentLabyrinthNumber} · ${difficultyBand.label}`
    : activeFirstLight
      ? "One Echo · One Warden · One Gate"
      : `Labyrinth ${currentLabyrinthNumber} of ${QUEST_LABYRINTH_COUNT} · ${formatRunRulesetLabel(run.ruleset, currentLabyrinthNumber)}`;
  elements.questHeadline.textContent = activeDaily
    ? `Today’s shared Labyrinth: find ${run.echoes.length} Echoes and outsmart ${run.config.wardenCount} ${run.config.wardenCount === 1 ? "Warden" : "Wardens"}.`
    : activeFirstLight
      ? "First Light: recover one Echo, outsmart one Warden, and reach the Gate."
      : `Labyrinth ${currentLabyrinthNumber}: find ${run.echoes.length} Echoes and outsmart ${run.config.wardenCount} ${run.config.wardenCount === 1 ? "Warden" : "Wardens"}.`;
  elements.seedValue.textContent = run.seed;
  elements.seedCopyHint.textContent = activeDaily
    ? "Copy Daily Link"
    : activeFirstLight
      ? "Practice seed"
      : "Copy Echo Postcard";
  elements.seedCopy.disabled = activeFirstLight;
  elements.time.textContent = formatTime(run.elapsedMs);
  elements.moves.textContent = String(run.moves).padStart(3, "0");
  elements.echoCount.textContent = `${collected} / ${run.echoes.length}`;
  elements.vitalityCount.textContent =
    `${run.explorer.vitality} / ${run.explorer.maxVitality}`;
  elements.pulseCount.textContent = String(run.pulses);
  playerController.updateScore(activeFirstLight ? 0 : run.score);
  elements.pulse.disabled =
    run.pulses === 0 || run.status !== "active" || run.pulseExpiresAt !== null;
  const adjacentBell = run.signalBells.find(
    (bell) =>
      !bell.spent &&
      Math.abs(bell.row - run.explorer.row) +
        Math.abs(bell.col - run.explorer.col) === 1
  );
  elements.bell.hidden = !adjacentBell;
  elements.bell.disabled = run.status !== "active";
  elements.dailyButton.disabled =
    terminalPresentationPending || run.status === "challenge" || activeFirstLight;
  elements.atlasButton.disabled =
    terminalPresentationPending ||
    run.status === "challenge" ||
    activeDaily !== null ||
    activeFirstLight;
  elements.journalButton.disabled =
    terminalPresentationPending || run.status === "challenge" || activeFirstLight;
  elements.recordsButton.disabled =
    terminalPresentationPending ||
    run.status === "challenge" ||
    activeDaily !== null ||
    activeFirstLight;
  elements.settingsButton.disabled =
    terminalPresentationPending || run.status === "challenge";
  elements.newRun.disabled = terminalPresentationPending;
  elements.newRun.textContent = activeDaily
    ? "Return to Quest"
    : activeFirstLight
      ? "Choose Quest"
      : "New Quest";
  elements.pause.textContent = completedQuestIdle
    ? "Quest complete"
    : run.status === "paused"
      ? "Resume"
      : "Pause";
  elements.pause.disabled = run.status === "challenge" || completedQuestIdle;
  elements.pause.setAttribute("aria-pressed", String(run.status === "paused"));
  elements.runState.textContent = completedQuestIdle
    ? "Quest complete"
    : {
        active: run.gate.open
          ? run.gate.sealed
            ? "Gate sealed"
            : "Gate open"
          : "Exploring",
        paused: "Paused",
        challenge: "Brain battle",
        won: "Escaped",
        lost: "Light lost"
      }[run.status];
  const wardenMode = summarizeWardenMode(run);
  elements.wardenState.textContent = wardenModeLabel(wardenMode);
  elements.wardenReadout.dataset.mode = wardenMode;
  elements.wardenGuild.textContent = regionTheme
    ? `${regionTheme.wardenGuild} · ${regionTheme.ambientLabel} is optional.`
    : "Universal Warden marks";
  elements.echoBridgeLegend.hidden = run.echoBridges.length === 0;
  elements.tideDoorLegend.hidden = run.tideDoors.length === 0;
  elements.signalBellLegend.hidden = run.signalBells.length === 0;
  elements.windwayLegend.hidden = run.windways.length === 0;
  elements.fieldNote.textContent = run.event.message;
  renderPips(elements.echoMeter, run.echoes.length, collected, "echo-pip");
  renderPips(
    elements.vitalityMeter,
    run.explorer.maxVitality,
    run.explorer.vitality,
    "vitality-pip"
  );
  if (activeFirstLight) {
    elements.best.textContent =
      "First Light saves no scores, records, Atlas marks, Journal notes, or Quest progress.";
    renderQuestSyncStatus("local");
  } else if (activeDaily) {
    const dailyRecord = loadDailyRecord(activeDaily.date);
    elements.best.textContent = dailyRecord?.completed
      ? `Daily Personal Best ${formatTime(dailyRecord.bestElapsedMs ?? 0)} / ${dailyRecord.bestMoves} moves / stored on this device`
      : "Today’s Daily has no escape yet. Your Quest and Run Records stay unchanged.";
  } else {
    elements.best.textContent = bestEscapeRecord
      ? `Best ${formatTime(bestEscapeRecord.elapsedMs)} / ${bestEscapeRecord.moves} moves / ${bestEscapeRecord.seed}`
      : runRecords.length > 0
        ? `${runRecords.length} ${runRecords.length === 1 ? "attempt" : "attempts"} saved. First escape sets the pace.`
        : "No finished run yet. Escape or defeat saves an attempt.";
  }
  renderStory();
}

/** @param {boolean} pending */
function setTerminalPresentationPending(pending) {
  terminalPresentationPending = pending;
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

async function finishRun() {
  runFinished = true;
  const won = run.status === "won";
  if (activeFirstLight) {
    finishFirstLight(won);
    return;
  }
  elements.resultAtlas.hidden = false;
  elements.freshRun.textContent = "New Quest";
  if (activeDaily) {
    finishDailyRun(activeDaily, won);
    return;
  }
  const finishedLabyrinthNumber = currentLabyrinthNumber;
  // A cloud Quest response can replace currentLevel during the awaits below.
  const finishedLevel = currentLevel;
  const runId = activeRunLocator?.runId;
  const echoesCollected = run.echoes.filter((echo) => echo.collected).length;
  const runReplayOwnerId = playerController.getAuthenticatedUserId();
  let classroom = false;
  const classPlayLoading = loadClassExpeditionPlay();
  if (classPlayLoading && activeRunLocator) {
    const classPlay = await classPlayLoading;
    const verdict = (await classPlay?.recordOutcome(
      activeRunLocator.runId,
      finishedLabyrinthNumber,
      won
    )) ?? "skipped";
    classroom = verdict !== "skipped";
    if (verdict === "removed") {
      // Authoritative Membership removal: stop here and persist no Class
      // result. Personal Play remains untouched.
      pendingRunReplay = null;
      updateInterface();
      return;
    }
  }
  const wasOffline = offlineContinuityActive;
  await offlineContinuityBridgePromise
    ?.then((bridge) => bridge.terminal(wasOffline ? undefined : runId))
    .catch(() => null);
  runRecords = saveRunRecord({
    elapsedMs: run.elapsedMs,
    moves: run.moves,
    seed: run.seed,
    outcome: won ? "escaped" : "defeated",
    echoesCollected,
    echoTotal: run.echoes.length,
    questId: questProgress.questId,
    questLevelId: finishedLevel.id,
    labyrinthNumber: finishedLabyrinthNumber,
    atlasRegionId: run.ruleset.atlasRegionId,
    rulesetRevision: run.ruleset.revision,
    ...(pendingRunReplay
      ? {
          replay: pendingRunReplay,
          ...(runReplayOwnerId
            ? { replayOwnerId: runReplayOwnerId }
            : {})
        }
      : {})
  }, undefined, runReplayOwnerId);
  pendingRunReplay = null;
  bestEscapeRecord = bestEscape(runRecords);
  if (!wasOffline) {
    if (won) {
      void playerController.submitEscapedRun(
        {
          seed: run.seed,
          moves: run.moves,
          elapsedMs: run.elapsedMs,
          score: run.score,
          wardensDefeated: run.wardensDefeated,
          echoesCollected,
          atlasRegionId: run.ruleset.atlasRegionId,
          rulesetRevision: run.ruleset.revision
        },
        finishedLevel.id,
        finishedLabyrinthNumber
      );
      questProgress = saveQuestProgress(advanceQuest(questProgress));
    } else {
      activeRunLocator = null;
      clearActiveRunLocator();
    }
    applyDeferredCloudQuest();
    if (won) {
      saveNextBoundaryLocator();
    }
  }
  window.history.replaceState({}, "", "/play");

  const terminal = {
    run,
    progress: questProgress,
    levelId: finishedLevel.id,
    levelName: finishedLevel.name,
    labyrinthNumber: finishedLabyrinthNumber,
    echoesCollected,
    standing: resultStanding(),
    regionTheme: activeRegionTheme(),
    oneFreeRunRemaining:
      latestRunAccess?.state === "free" &&
      latestRunAccess.freeRunsRemaining === 1
  };
  void loadQuestContinuityController("terminal").then((controller) =>
    controller?.queueTerminal(
      questProgress,
      classroom,
      !wasOffline,
      run.seed
    ) ?? false
  );
  const questComplete = won && terminal.progress.complete;
  const sigilMilestone =
    won &&
    isGateWardenMilestone(terminal.labyrinthNumber) &&
    terminal.regionTheme !== null;
  setTerminalPresentationPending(true);

  /** @type {boolean | undefined} */
  let playCeremony;
  try {
  let atlasModule = null;
  let atlasSummaryModule = null;
  try {
    [atlasModule, atlasSummaryModule] = await Promise.all([
      import("./game/quest-atlas.js"),
      import("./game/quest-atlas-summary.js")
    ]);
  } catch {
    // The terminal record is already saved; presentation falls back below.
  }
  if (run !== terminal.run || !runFinished) {
    return;
  }

  let ceremonyModule = null;
  if (sigilMilestone) {
    try {
      ceremonyModule = await import("./game/region-ceremony.js");
    } catch {
      // A ceremony is presentation only; the compact milestone remains usable.
    }
  }
  if (run !== terminal.run || !runFinished) {
    return;
  }
  let sigilCeremony = false;
  try {
    sigilCeremony =
      ceremonyModule?.claimRegionCeremony(
        terminal.progress.questId,
        terminal.run.ruleset.atlasRegionId
      ) === "full";
  } catch {
    // Storage access cannot strand the saved terminal result.
  }
  playCeremony = sigilCeremony;
  runResultState = sigilMilestone ? "sigil" : won ? "gate" : "defeat";
  elements.resultDialog.dataset.resultState = runResultState;
  elements.resultKicker.textContent = questComplete
    ? "Quest complete"
    : sigilCeremony
      ? `${terminal.regionTheme?.name ?? "Region"} Sigil ceremony`
    : sigilMilestone
      ? `${terminal.regionTheme?.name ?? "Region"} milestone`
    : won
      ? `Labyrinth ${terminal.labyrinthNumber} of ${QUEST_LABYRINTH_COUNT} complete`
      : `Labyrinth ${terminal.labyrinthNumber} ended`;
  elements.resultTitle.textContent = questComplete
    ? "You mastered all twenty Labyrinths."
    : sigilCeremony
      ? `The ${terminal.regionTheme?.sigilName ?? "Sigil"} returns.`
    : sigilMilestone
      ? `The ${terminal.regionTheme?.sigilName ?? "Sigil"} remains restored.`
    : won
      ? "You brought these Echoes home."
      : "The maze light needs a rest.";
  elements.resultSummary.textContent = questComplete
    ? `${terminal.levelName} is complete. Every Warden Question in this Quest stayed unique.`
    : sigilCeremony
      ? "The restored Atlas landmark is the only lasting result. No currency, inventory, or gameplay reward is created."
    : sigilMilestone
      ? "Compact result: the Atlas landmark is already restored. No additional gameplay reward is created."
    : won
      ? `Next: Labyrinth ${terminal.progress.labyrinthNumber} · ${getDifficultyBand(terminal.progress.labyrinthNumber).label}. Its paths and Questions will be harder.`
      : `You found ${terminal.echoesCollected} of ${terminal.run.echoes.length} Echoes. Try Labyrinth ${terminal.labyrinthNumber} again with a fresh path and full Vitality.`;
  if (atlasModule && atlasSummaryModule) {
    atlasSummaryModule.renderQuestAtlasSummary(
      elements.resultAtlas,
      atlasModule.projectQuestAtlas(terminal.progress),
      { finishedLabyrinthNumber: terminal.labyrinthNumber, won }
    );
  } else {
    elements.resultAtlas.textContent =
      "Atlas summary unavailable. Quest progress is saved.";
  }
  elements.resultAccessNote.hidden = !terminal.oneFreeRunRemaining;
  elements.resultAccessNote.textContent = elements.resultAccessNote.hidden
    ? ""
    : "One free Run remains.";
  elements.replay.dataset.resultAction = questComplete
    ? "new-quest"
    : won
      ? "continue"
      : "retry";
  elements.replay.textContent = questComplete
    ? "New Quest"
    : sigilCeremony
      ? "Skip ceremony · Continue Quest"
    : won
      ? "Continue Quest"
      : "Retry Labyrinth";
  elements.freshRun.hidden = questComplete;
  const canPlaySeed =
    elements.replay.dataset.resultAction === "retry" &&
    playerController.hasAuthenticatedUser();
  playSeedTarget = canPlaySeed
    ? {
        seed: terminal.run.seed,
        levelId: terminal.levelId,
        labyrinthNumber: terminal.labyrinthNumber,
        ruleset: {
          atlasRegionId: terminal.run.ruleset.atlasRegionId,
          revision: terminal.run.ruleset.revision
        }
      }
    : null;
  elements.resultPlaySeed.hidden = !canPlaySeed;
  if (!playerController.hasAuthenticatedUser()) {
    markGuestDemoPendingAuthentication();
    demoAccessPending = true;
    if (!sigilMilestone) {
      showDemoAccountGate();
    }
    void playerController.isAuthenticated().then((authenticated) => {
      if (authenticated) {
        clearPendingGuestDemo();
        syncDemoAccountAction(true);
        return;
      }
      markGuestDemoComplete();
      demoAccessPending = true;
    });
  }
  elements.resultTime.textContent = formatTime(terminal.run.elapsedMs);
  elements.resultMoves.textContent = String(terminal.run.moves).padStart(3, "0");
  elements.resultEchoes.textContent = `${terminal.echoesCollected} of ${terminal.run.echoes.length}`;
  elements.resultSeed.textContent = terminal.run.seed;
  elements.resultRank.textContent = terminal.standing;
  } finally {
    setTerminalPresentationPending(false);
    updateInterface();
  }
  if (!elements.resultDialog.open) {
    elements.resultDialog.showModal();
  }
  if (playCeremony) {
    playMotion("ceremonyPopUp", elements.resultDialog);
  }
}

/**
 * First Light and Daily results: Gate or defeat art, Echoes cell, no Play This Seed.
 * @param {boolean} won
 */
function setSimpleResultCard(won) {
  runResultState = won ? "gate" : "defeat";
  elements.resultDialog.dataset.resultState = runResultState;
  const collected = run.echoes.filter((echo) => echo.collected).length;
  elements.resultEchoes.textContent = `${collected} of ${run.echoes.length}`;
  clearPlaySeed();
}

function clearPlaySeed() {
  playSeedTarget = null;
  elements.resultPlaySeed.hidden = true;
}

/** Access and demo gates show no end-card art. */
function clearResultCard() {
  delete elements.resultDialog.dataset.resultState;
  clearPlaySeed();
}

/** @param {boolean} won */
function finishFirstLight(won) {
  if (won) {
    markFirstLightSeen();
  }
  elements.resultAtlas.hidden = true;
  elements.resultAccessNote.hidden = true;
  elements.resultAccessNote.textContent = "";
  elements.resultPractice.hidden = true;
  elements.resultKicker.textContent = won
    ? "Lesson complete"
    : "Free practice retry";
  elements.resultTitle.textContent = won
    ? "First Light complete."
    : "Your First Light can begin again.";
  elements.resultSummary.textContent = won
    ? "You recovered an Echo, used knowledge to defeat a Warden, and reached the Gate with normal Quest rules. Choose a Quest Level when you are ready."
    : "Wrong answers used your Vitality exactly as they do in a Quest. Retry with full Vitality, or choose a Quest Level.";
  elements.replay.dataset.resultAction = won
    ? "first-light-levels"
    : "first-light-retry";
  elements.replay.textContent = won
    ? "Choose Quest Level"
    : "Retry First Light";
  elements.freshRun.hidden = false;
  elements.freshRun.textContent = won
    ? "Replay First Light"
    : "Choose Quest Level";
  elements.resultTime.textContent = formatTime(run.elapsedMs);
  elements.resultMoves.textContent = String(run.moves).padStart(3, "0");
  setSimpleResultCard(won);
  elements.resultSeed.textContent = "Practice";
  elements.resultRank.textContent = "Not saved";
  updateInterface();
  if (!elements.resultDialog.open) {
    elements.resultDialog.showModal();
  }
  requestAnimationFrame(() => {
    elements.resultTitle.focus({ preventScroll: true });
  });
  announce(
    won
      ? "First Light complete. Choose a Quest Level when you are ready."
      : "First Light ended. Retry for free with full Vitality."
  );
}

/**
 * @param {ReturnType<typeof createDailyContract>} daily
 * @param {boolean} won
 */
function finishDailyRun(daily, won) {
  if (!isDailyCurrent(daily)) {
    elements.resultKicker.textContent = "UTC date changed";
    elements.resultTitle.textContent = "This Daily has expired.";
    elements.resultSummary.textContent =
      "The UTC date changed before this Run ended, so the result was not saved. Today’s current Daily is ready, and your Quest remains unchanged.";
    elements.resultAtlas.hidden = true;
    elements.resultAccessNote.hidden = true;
    elements.resultAccessNote.textContent = "";
    elements.replay.dataset.resultAction = "daily-return";
    elements.replay.textContent = "Return to Quest";
    elements.freshRun.hidden = false;
    elements.freshRun.textContent = "Start current Daily";
    elements.resultTime.textContent = formatTime(run.elapsedMs);
    elements.resultMoves.textContent = String(run.moves).padStart(3, "0");
    setSimpleResultCard(won);
    elements.resultSeed.textContent = daily.seed;
    elements.resultRank.textContent = "Expired";
    updateInterface();
    if (!elements.resultDialog.open) {
      elements.resultDialog.showModal();
    }
    return;
  }
  const previous = loadDailyRecord(daily.date);
  const { record, persisted } = saveDailyResult(daily, {
    outcome: won ? "escaped" : "defeated",
    elapsedMs: run.elapsedMs,
    moves: run.moves
  });
  const newBest =
    won &&
    (!previous?.completed ||
      previous.bestElapsedMs === null ||
      run.elapsedMs < previous.bestElapsedMs ||
      run.elapsedMs === previous.bestElapsedMs &&
        (previous.bestMoves === null || run.moves < previous.bestMoves));

  elements.resultKicker.textContent = persisted
    ? "Casual Daily · stored locally"
    : "Casual Daily · storage unavailable";
  elements.resultTitle.textContent = won
    ? "Daily Labyrinth complete."
    : "Today’s Daily ended.";
  const resultSummary = won
    ? "You escaped today’s shared maze. Your Quest, Atlas, Run Access, and Global Scoreboard did not change."
    : "You can try today’s shared maze again. Your Quest, Atlas, Run Access, and Global Scoreboard did not change.";
  elements.resultSummary.textContent = persisted
    ? resultSummary
    : `${resultSummary} This result could not be saved on this device.`;
  elements.resultAtlas.hidden = true;
  elements.resultAccessNote.hidden = true;
  elements.resultAccessNote.textContent = "";
  elements.replay.dataset.resultAction = "daily-return";
  elements.replay.textContent = "Return to Quest";
  elements.freshRun.hidden = false;
  elements.freshRun.textContent = "Play Daily again";
  elements.resultTime.textContent = formatTime(run.elapsedMs);
  elements.resultMoves.textContent = String(run.moves).padStart(3, "0");
  setSimpleResultCard(won);
  elements.resultSeed.textContent = daily.seed;
  elements.resultRank.textContent = !persisted
    ? "Not saved"
    : won
      ? newBest
        ? "Personal Best"
        : `Best ${formatTime(record.bestElapsedMs ?? 0)}`
      : "Not complete";
  updateInterface();
  if (!elements.resultDialog.open) {
    elements.resultDialog.showModal();
  }
  if (won) {
    void submitVerifiedDailyRun(daily);
  }
}

/** @param {ReturnType<typeof createDailyContract>} daily */
async function submitVerifiedDailyRun(daily) {
  const submittedLog = runActionLog;
  const localKicker = elements.resultKicker.textContent ?? "";
  const localSummary = elements.resultSummary.textContent ?? "";
  const localRank = elements.resultRank.textContent ?? "";
  if (runActionLogOverflowed) {
    elements.resultKicker.textContent =
      `${localKicker} · replay limit reached`;
    elements.resultSummary.textContent =
      `${localSummary} This long Run stayed playable, but its replay was too long for the verified board.`;
    elements.resultRank.textContent = localRank;
    announce("Daily replay limit reached. Your local result is unchanged.");
    return;
  }
  const { createVerifiedDailySubmission, describeVerifiedDailyOutcome } =
    await import("./player/daily-submission.js");
  const submission = createVerifiedDailySubmission(daily, submittedLog, run);
  if (playerController.hasAuthenticatedUser()) {
    elements.resultKicker.textContent = "Checking Daily replay";
    elements.resultRank.textContent = "Checking";
  }
  const result = await playerController.submitVerifiedDaily(submission);
  if (activeDaily?.date !== daily.date || runActionLog !== submittedLog) {
    return;
  }
  const outcome = describeVerifiedDailyOutcome(result);
  elements.resultRank.textContent = outcome?.verified
    ? `${localRank} · Verified`
    : localRank;
  if (outcome) {
    elements.resultKicker.textContent = `${localKicker} · ${outcome.kicker}`;
    elements.resultSummary.textContent = `${localSummary} ${outcome.summary}`;
    announce(outcome.say);
  }
}

/** @param {number} now */
function tick(now) {
  const deltaMs = Math.min(1000, now - lastTick);
  lastTick = now;
  if (!isDemoBlocked() && run.status === "active") {
    run = applyAction(run, { type: "tick", deltaMs });
    elements.time.textContent = formatTime(run.elapsedMs);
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
  storyEntries = [...storyEntries, { message, kind }].slice(-4);
}

function renderStory() {
  const wasAtEnd =
    elements.storyLog.scrollTop + elements.storyLog.clientHeight >=
    elements.storyLog.scrollHeight - 1;
  elements.storyLog.replaceChildren(
    ...storyEntries.map((entry) => {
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
  window.clearTimeout(eventTimer);
  elements.eventRibbon.textContent = message;
  elements.eventRibbon.classList.add("is-visible");
  eventTimer = window.setTimeout(() => {
    elements.eventRibbon.classList.remove("is-visible");
  }, 2800);
}

/** @param {string} message */
function announce(message) {
  announceInto(elements.liveRegion, message);
}

/** @param {unknown} error */
function errorStatus(error) {
  return error &&
    typeof error === "object" &&
    "status" in error &&
    typeof error.status === "number"
    ? error.status
    : 0;
}

/** @param {number} elapsedMs */
function formatTime(elapsedMs) {
  const totalSeconds = Math.floor(elapsedMs / 1000);
  return `${String(Math.floor(totalSeconds / 60)).padStart(2, "0")}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

function createSeed() {
  const first = ["ASH", "CINDER", "EMBER", "LANTERN", "MOSS", "RUNE", "STONE"];
  const second = ["CHOIR", "HOLLOW", "KEEP", "PASSAGE", "VAULT", "WATCH"];
  const bytes = new Uint16Array(3);
  crypto.getRandomValues(bytes);
  return `${first[bytes[0] % first.length]}-${second[bytes[1] % second.length]}-${String(bytes[2] % 100).padStart(2, "0")}`;
}

/** @param {typeof run} gameRun */
function labyrinthFingerprint(gameRun) {
  return gameRun.labyrinth.map((row) => row.join("")).join("/");
}

/** Starts the clipboard write inside the click: WebKit drops the activation after an await. */
async function writeDailyLink() {
  await navigator.clipboard.writeText(createDailyShareLink(currentDailyContract()));
}

/** @param {ReturnType<typeof createDailyContract>} daily */
function createDailyShareLink(daily) {
  const url = new URL("/play", window.location.origin);
  url.searchParams.set("daily", daily.date);
  return url.toString();
}

function seedFromLocation() {
  return new URL(window.location.href).searchParams.get("seed");
}

function hasInvalidSharedParameters() {
  const url = new URL(window.location.href);
  const seed = url.searchParams.get("seed");
  const levelId = url.searchParams.get("level");
  const labyrinthNumber = Number(url.searchParams.get("labyrinth"));
  const ruleset = rulesetFromLocation(labyrinthNumber);
  const hasRegion = url.searchParams.has("region");
  const hasRules = url.searchParams.has("rules");
  return (
    !seed ||
    !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(seed) ||
    !["bright-start", "trail-scout", "maze-master"].includes(levelId ?? "") ||
    !Number.isInteger(labyrinthNumber) ||
    labyrinthNumber < 1 ||
    labyrinthNumber > QUEST_LABYRINTH_COUNT ||
    hasRegion !== hasRules ||
    (hasRegion && ruleset === null)
  );
}

/** @param {number} labyrinthNumber */
function rulesetFromLocation(labyrinthNumber) {
  if (
    !Number.isInteger(labyrinthNumber) ||
    labyrinthNumber < 1 ||
    labyrinthNumber > QUEST_LABYRINTH_COUNT
  ) {
    return null;
  }
  const url = new URL(window.location.href);
  const atlasRegionId = url.searchParams.get("region");
  const revision = url.searchParams.get("rules");
  if (atlasRegionId === null && revision === null) {
    return getClassicRunRuleset(labyrinthNumber);
  }
  if (!atlasRegionId || !revision) {
    return null;
  }
  return normalizeRunRuleset(
    { atlasRegionId, revision },
    labyrinthNumber
  );
}

/**
 * @param {{ atlasRegionId?: string, rulesetRevision?: string }} locator
 */
function rulesetIdentityFromLocator(locator) {
  return locator.atlasRegionId === undefined &&
    locator.rulesetRevision === undefined
    ? undefined
    : {
        atlasRegionId: locator.atlasRegionId,
        revision: locator.rulesetRevision
      };
}

/**
 * @param {{ revision: string, label: string }} ruleset
 * @param {number} labyrinthNumber
 */
function formatRunRulesetLabel(ruleset, labyrinthNumber) {
  const region = getDifficultyBand(labyrinthNumber);
  return ruleset.revision === CLASSIC_RULESET_REVISION
    ? `Atlas Region: ${region.label} · Classic Rules`
    : `Atlas Region: ${region.label} · Trail Twist: ${ruleset.label}`;
}

function levelFromLocation() {
  return new URL(window.location.href).searchParams.get("level") ?? "trail-scout";
}

function labyrinthFromLocation() {
  const rawValue = new URL(window.location.href).searchParams.get("labyrinth");
  if (rawValue === null) {
    return null;
  }
  const labyrinthNumber = Number(rawValue);
  return Number.isInteger(labyrinthNumber) &&
    labyrinthNumber >= 1 &&
    labyrinthNumber <= QUEST_LABYRINTH_COUNT
    ? labyrinthNumber
    : null;
}

/** @param {"patrol" | "hunt" | "intercept" | "lured" | "cleared"} mode */
function wardenModeLabel(mode) {
  return {
    cleared: "Path clear",
    lured: "Lured to Bell",
    intercept: "Intercept active",
    hunt: "Hunt active",
    patrol: "Patrol"
  }[mode];
}

function resultStanding() {
  const index = runRecords.findIndex(
    (record) =>
      record.seed === run.seed &&
      (record.questLevelId ?? "trail-scout") === currentLevel.id &&
      (record.labyrinthNumber ?? 1) === currentLabyrinthNumber &&
      (record.atlasRegionId ?? run.ruleset.atlasRegionId) ===
        run.ruleset.atlasRegionId &&
      (record.rulesetRevision ?? "classic-v1") === run.ruleset.revision
  );
  if (index === -1) {
    return "Outside top 5";
  }

  const record = runRecords[index];
  const outcome = run.status === "won" ? "escaped" : "defeated";
  return (
    record.elapsedMs === run.elapsedMs &&
    record.moves === run.moves &&
    record.outcome === outcome
  )
    ? run.status === "won"
      ? `Personal #${index + 1}`
      : `Attempt #${index + 1}`
    : "Seed best kept";
}

/** @param {ReturnType<typeof loadRunRecords>} records */
function bestEscape(records) {
  return records.find((record) => record.outcome === "escaped") ?? null;
}

/** @param {EventTarget | null} target */
function isNativeControl(target) {
  return (
    target instanceof HTMLElement &&
    target.matches("a, button, input, textarea, select, [contenteditable='true']")
  );
}

/**
 * @template {Element} T
 * @param {string} id
 * @param {new () => T} type
 * @returns {T}
 */
function requiredElement(id, type) {
  const element = document.getElementById(id);
  if (!element || !(element instanceof type)) {
    throw new Error(`Missing required element #${id}`);
  }
  return element;
}

/** @param {number} count */
function echoesRemain(count) {
  return `${count} ${count === 1 ? "Echo remains" : "Echoes remain"}.`;
}
