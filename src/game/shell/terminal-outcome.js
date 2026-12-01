import { advanceQuest, saveQuestProgress } from "../quest-progress.js";
import { GUEST_REPLAY_OWNER_ID, saveRunRecord } from "../storage.js";

/** The Run whose Run Record and Quest progress are already written. */
let progressWrittenRun = /** @type {object | null} */ (null);

/**
 * Writes a finished Run's local and server records. It lives in its own chunk
 * because only a won or lost Run reaches it, long after `data-game-ready`.
 *
 * The shell modules arrive as `shell`, so this chunk imports no module that only the game chunk holds;
 * a direct import would pull those modules into a shared chunk and hide their bytes from the game row.
 *
 * @param {typeof import("./state.js").shellState["run"]} currentRun The Run that ended, read when the outcome was requested.
 * @param {Pick<typeof import("./state.js").shellState, "activeFirstLight" | "activeDaily" | "currentLabyrinthNumber" | "currentLevel" | "questProgress" | "activeRunLocator"> & { replayOwnerId: string | null }} finished
 *   The finished Run's context, read when the outcome was requested.
 * @param {Record<string, any> & { shellState: typeof import("./state.js").shellState }} shell
 * @returns {Promise<import("./run-finish-shell.js").PersistedTerminalOutcome>}
 */
export async function persistOutcome(currentRun, finished, shell) {
  const {
    applyPendingDeferredCloudQuest, bestEscape, clearActiveRunLocator, clearPendingGuestDemo,
    ensureDailyShell, formatStorageSaveWarning, loadClassExpeditionPlay, loadQuestContinuityController,
    markFirstLightSeen, markGuestDemoComplete, markGuestDemoPendingAuthentication, playerController,
    activeRegionTheme, runLoopDeps, saveNextBoundaryLocator, shellState
  } = shell;
  const won = currentRun.status === "won";
  if (finished.activeFirstLight) {
    if (won) {
      markFirstLightSeen();
    }
    return /** @type {const} */ ({
      kind: "first-light",
      run: currentRun,
      won
    });
  }
  if (finished.activeDaily) {
    const dailyShell = shellState.loadedDailyShell ?? (await ensureDailyShell());
    const dailyOutcome =
      dailyShell?.persistDailyOutcome(finished.activeDaily, won) ?? null;
    return /** @type {const} */ ({
      kind: "daily",
      run: currentRun,
      activeDaily: finished.activeDaily,
      won,
      dailyOutcome
    });
  }

  const finishedLabyrinthNumber = finished.currentLabyrinthNumber;
  const finishedLevel = finished.currentLevel;
  const currentProgress = finished.questProgress;
  const locator = finished.activeRunLocator;
  const runId = locator?.runId;
  const echoesCollected = currentRun.echoes.filter(
    (echo) => echo.collected
  ).length;
  const runReplayOwnerId = finished.replayOwnerId;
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
  // A retry after a later failure must not store a second Run Record or advance the Quest twice.
  const alreadyWritten = progressWrittenRun === currentRun;
  const recordSave = alreadyWritten
    ? { saved: true, records: shellState.runRecords }
    : saveRunRecord(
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
      if (!alreadyWritten) {
        questSave = saveQuestProgress(advanceQuest(currentProgress));
        shellState.questProgress = questSave.progress;
      }
    } else {
      shellState.activeRunLocator = null;
      clearActiveRunLocator();
    }
  }
  progressWrittenRun = currentRun;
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
    void playerController.isAuthenticated().then((/** @type {boolean} */ authenticated) => {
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
    (/** @type {any} */ controller) =>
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
}
