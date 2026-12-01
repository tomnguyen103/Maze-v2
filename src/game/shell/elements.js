import { createCanvasRenderer } from "../canvas-renderer.js";
import { isBrightStartQuestRun } from "../../questions/quest-levels.js";
import { requiredElement } from "./helpers.js";
import { readRequired, shellState } from "./state.js";

const canvas = requiredElement("maze-canvas", HTMLCanvasElement);
const renderer = createCanvasRenderer(canvas, undefined, () =>
  isBrightStartQuestRun(readRequired("currentLevel").id, { daily: shellState.activeDaily !== null, firstLight: shellState.activeFirstLight })
);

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
  engineNotice: requiredElement("engine-notice", HTMLElement),
  engineRetryButton: requiredElement("engine-retry", HTMLButtonElement),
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
  rememberedLegend: requiredElement("remembered-legend", HTMLLIElement),
  telegraphLegend: requiredElement("telegraph-legend", HTMLLIElement),
  windwayLegend: requiredElement("windway-legend", HTMLLIElement)
};

export { canvas, elements, renderer };
