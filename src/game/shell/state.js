/**
 * @typedef {ReturnType<typeof import("../../player/quest-continuity-controller.js").createQuestContinuityController>} QuestContinuityController
 * @typedef {ReturnType<typeof import("../active-run-recovery.js").createActiveRunRecoveryController>} ActiveRunRecoveryController
 * @typedef {ReturnType<typeof import("../active-run-recovery.js").createCampfireResumeView>} CampfireResumeView
 * @typedef {ReturnType<typeof import("../offline-continuity-bridge.js").createOfflineContinuityBridge>} OfflineContinuityBridge
 * @typedef {InstanceType<typeof import("../audio.js").EchoAudio>} EchoAudio
 * @typedef {typeof import("../region-theme.js").getRegionTheme} RegionThemeLookup
 * @typedef {ReturnType<typeof import("../engine-gen1/game-session.js").createRun>} GameRun
 * @typedef {import("../quest-progress.js").QuestProgress} QuestProgress
 * @typedef {ReturnType<typeof import("../../questions/quest-levels.js").getQuestLevel>} QuestLevel
 * @typedef {ReturnType<typeof import("../run-action-log.js").createRunActionLog>} RunActionLog
 * @typedef {ReturnType<typeof import("../storage.js").loadRunRecords>} RunRecordList
 * @typedef {RunRecordList[number]} RunRecord
 */

/** Central mutable shell state for `src/main.js`. */
export const shellState = {
  // Audio, theme, and frame loop (S1b)
  audio: /** @type {EchoAudio | null} */ (null),
  audioPromise: /** @type {Promise<EchoAudio> | null} */ (null),
  soundPreference: false,
  ambientRegionId: "",
  ambientActive: false,
  regionThemeLookup: /** @type {RegionThemeLookup | null} */ (null),
  regionThemePromise: /** @type {Promise<RegionThemeLookup | null> | null} */ (
    null
  ),
  regionThemeRetry: false,
  touchStart: /** @type {{ x: number, y: number } | null} */ (null),
  themeChoice: /** @type {"light" | "dark" | "system"} */ ("system"),
  boardFrameRepaint: 0,

  // Active Run and engine loop (S1c)
  activeRunLocator:
    /** @type {ReturnType<typeof import("../active-run-locator.js").loadActiveRunLocator>} */ (
      null
    ),
  questProgress: /** @type {QuestProgress} */ (
    /** @type {unknown} */ (null)
  ),
  currentLevel: /** @type {QuestLevel} */ (/** @type {unknown} */ (null)),
  currentLabyrinthNumber: 1,
  run: /** @type {GameRun} */ (/** @type {unknown} */ (null)),
  runActionLog: /** @type {RunActionLog} */ (/** @type {unknown} */ (null)),
  runActionLogOverflowed: false,
  lastTick: 0,
  eventTimer: 0,
  questionRequestKey: "",
  questionRequestSeq: 0,
  runFinished: false,
  terminalPresentationPending: false,
  hintVisible: false,
  stagedGateWardenId: /** @type {number | null} */ (null),
  gateStagingComplete: false,
  storyEntries: /** @type {{ message: string, kind: string }[]} */ ([]),

  // Lazy views, continuity, dialogs, and pending gates (S1d)
  lanternJournalUiPromise:
    /** @type {Promise<typeof import("../../learning/lantern-journal-ui.js")> | null} */ (
      null
    ),
  lanternJournalUiRetry: false,
  lanternJournalUiFailedTwice: false,
  echoLensViewPromise:
    /** @type {Promise<typeof import("../../learning/echo-lens-view.js") | null> | null} */ (
      null
    ),
  echoLensRequestId: 0,
  deferChallengeQuestionForLens: false,
  dailyRequest: /** @type {{ status: string, requestedDate: string | null }} */ ({
    status: "none",
    requestedDate: null
  }),
  echoPostcardRequest:
    /** @type {{ seed: string, levelId: string, labyrinthNumber: number, atlasRegionId: string, rulesetRevision: string } | null} */ (
      null
    ),
  lanternJournal:
    /** @type {ReturnType<typeof import("../../learning/lantern-journal.js").createLanternJournal>} */ (
      /** @type {unknown} */ (null)
    ),
  lanternJournalStatus: "",
  questContinuityController: /** @type {QuestContinuityController | null} */ (
    null
  ),
  questContinuityControllerPromise:
    /** @type {Promise<QuestContinuityController | null> | null} */ (null),
  questContinuityLoadKind:
    /** @type {"initial" | "new-quest" | "terminal" | "online" | null} */ (
      null
    ),
  trailCompassController: /** @type {Record<string, any> | null} */ (null),
  trailCompassPromise: /** @type {Promise<unknown> | undefined} */ (undefined),
  trailCompassActive: false,
  loadedAccessSettingsContinuity:
    /** @type {ReturnType<typeof import("../../player/access-settings-continuity.js").createAccessSettingsContinuity> | null} */ (
      null
    ),
  syncedAccessSettingsUserId: "",
  accessSettingsAuthEpoch: 0,
  accessSettingsSelectPromise: /** @type {Promise<void> | null} */ (null),
  loadedLifetimeView:
    /** @type {ReturnType<typeof import("../../player/lifetime-view.js").createLifetimeView> | null} */ (
      null
    ),
  loadedAccessSettingsOpener:
    /** @type {typeof import("./access-settings-opener.js") | null} */ (null),
  loadedDailyShell:
    /** @type {ReturnType<typeof import("./daily-shell.js").createDailyShell> | null} */ (
      null
    ),
  runRecords: /** @type {RunRecordList} */ ([]),
  bestEscapeRecord: /** @type {RunRecord | null} */ (null),
  resumeAfterRecords: false,
  reopenJournalAfterPractice: false,
  journalOpenPending: false,
  levelPickerOpenPending: false,
  dailyActionPending: false,
  runRecordReplayPending: false,
  modalLoadCount: 0,
  resultDialogOpener: /** @type {HTMLElement | null} */ (null),
  questSyncAuthEpoch: 0,
  previousAuthUserId: /** @type {string | null} */ (null),
  pendingQuestSyncEvent:
    /** @type {{ kind: "conflict" | "progress", ownerId: string | null, authEpoch: number, conflict?: any, progress?: any, source?: "cloud" | "merged" } | null} */ (
      null
    ),
  terminalOutcomePromise:
    /** @type {Promise<import("./run-finish-shell.js").PersistedTerminalOutcome> | null} */ (
      null
    ),
  terminalOutcomeRemoved: false,
  boundaryLocatorSave: /** @type {Promise<void> | null} */ (null),
  deferredCloudQuest:
    /** @type {{ progress: QuestProgress, source: "cloud" | "merged" } | null} */ (
      null
    ),
  activeDaily: /** @type {import("./daily-shell.js").DailyContract | null} */ (
    null
  ),
  offlineContinuityBridgePromise:
    /** @type {Promise<OfflineContinuityBridge> | null} */ (null),
  offlineContinuityActive: false,
  demoAccessPending: false,
  playSeedTarget:
    /** @type {{ seed: string, levelId: string, labyrinthNumber: number, ruleset: { atlasRegionId: string, revision: string } } | null} */ (
      null
    ),
  resultCardStartPending: false,
  runResultState: /** @type {"gate" | "sigil" | "defeat" | null} */ (null),
  activeFirstLight: false,
  firstLightEntryPending: false,
  firstLightHandoff: false,
  completedQuestIdle: false,
  activeRunRecoveryModulePromise:
    /** @type {Promise<typeof import("../active-run-recovery.js") | null> | null} */ (
      null
    ),
  activeRunRecoveryController:
    /** @type {ActiveRunRecoveryController | null} */ (null),
  campfireResumeView: /** @type {CampfireResumeView | null} */ (null),
  activeRunRecoveryUnavailableReported: false,
  pendingRunReplay:
    /** @type {import("../run-replay-contract.js").RunReplay | null} */ (null),
  pendingRunActionLogV2:
    /** @type {import("../run-action-log-v2.js").RunActionLogV2 | null} */ (null),
  latestRunAccess:
    /** @type {{ freeRunsRemaining: number, state: string } | null} */ (null),
  lifetimeReturnConfirmed: false,
  lifetimeUnlockResumed: false,
  pendingLifetimeSessionId: "",
  mustChooseLevel: false,
  classExpeditionPlayPromise:
    /** @type {Promise<Record<string, any> | null> | undefined} */ (undefined),
  questionNarrationPromise: /** @type {Promise<unknown> | undefined} */ (
    undefined
  )
};

/**
 * Reads a required field from `shellState`, throwing if uninitialized.
 *
 * @template {keyof typeof shellState} K
 * @param {K} key
 * @returns {NonNullable<(typeof shellState)[K]>}
 */
export function readRequired(key) {
  const value = shellState[key];
  if (value === null || value === undefined) {
    throw new Error(
      `Required shell state "${String(key)}" is not initialized.`
    );
  }
  return value;
}
