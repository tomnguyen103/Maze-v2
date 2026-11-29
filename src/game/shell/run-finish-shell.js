import { advanceQuest, saveQuestProgress } from "../quest-progress.js";
import {
  QUEST_LABYRINTH_COUNT,
  getDifficultyBand,
  isGateWardenMilestone
} from "../../questions/quest-levels.js";
import { saveRunRecord } from "../storage.js";

/**
 * @typedef {{
 *   elements: Record<string, any>,
 *   playerController: {
 *     hasAuthenticatedUser: () => boolean,
 *     getAuthenticatedUserId: () => string | null,
 *     isAuthenticated: () => Promise<boolean>,
 *     submitEscapedRun: (
 *       summary: {
 *         seed: string,
 *         moves: number,
 *         elapsedMs: number,
 *         score: number,
 *         wardensDefeated: number,
 *         echoesCollected: number,
 *         atlasRegionId: string,
 *         rulesetRevision: string
 *       },
 *       levelId: string,
 *       labyrinthNumber: number
 *     ) => Promise<unknown>
 *   },
 *   getRun: () => any,
 *   isRunFinished: () => boolean,
 *   getCurrentLevel: () => { id: import("../quest-progress.js").QuestLevelId, name: string },
 *   getCurrentLabyrinthNumber: () => number,
 *   getActiveRunLocator: () => any,
 *   clearActiveRunLocatorRef: () => void,
 *   clearActiveRunLocator: () => void,
 *   markFirstLightSeen: () => void,
 *   clearPendingGuestDemo: () => void,
 *   markGuestDemoComplete: () => void,
 *   markGuestDemoPendingAuthentication: () => void,
 *   getQuestProgress: () => any,
 *   setQuestProgress: (progress: any) => void,
 *   getOfflineContinuityActive: () => boolean,
 *   getOfflineContinuityBridgePromise: () => Promise<any> | null,
 *   getPendingRunReplay: () => any,
 *   clearPendingRunReplay: () => void,
 *   getRunRecords: () => any[],
 *   setRunRecords: (records: any[]) => void,
 *   setBestEscapeRecord: (record: any) => void,
 *   bestEscape: (records: any[]) => any,
 *   getLatestRunAccess: () => { state: string, freeRunsRemaining: number } | null,
 *   isFirstLightActive: () => boolean,
 *   getActiveDaily: () => any,
 *   ensureDailyShell: (trigger?: HTMLElement | null) => Promise<any>,
 *   loadClassExpeditionPlay: () => Promise<any> | null,
 *   applyDeferredCloudQuest: () => Promise<void> | void,
 *   saveNextBoundaryLocator: () => void,
 *   loadQuestContinuityController: (kind?: "initial" | "new-quest" | "terminal" | "online") => Promise<any>,
 *   activeRegionTheme: () => any,
 *   setTerminalPresentationPending: (pending: boolean) => void,
 *   setRunResultState: (state: "gate" | "defeat" | "sigil" | null) => void,
 *   setPlaySeedTarget: (target: any) => void,
 *   setDemoAccessPending: (pending: boolean) => void,
 *   setSimpleResultCard: (won: boolean) => void,
 *   showDemoAccountGate: () => void,
 *   syncDemoAccountAction: (signedIn: boolean) => void,
 *   updateInterface: () => void,
 *   formatTime: (elapsedMs: number) => string,
 *   announce: (message: string) => void,
 *   playMotion: (name: string, target: HTMLElement, ...rest: any[]) => void
 * }} RunFinishShellDependencies
 */

/**
 * Coordinates lazy Run finish persistence, milestone/ceremony presentation, and
 * First Light / Daily result card routing.
 *
 * @param {RunFinishShellDependencies} deps
 */
export function createRunFinishShell(deps) {
  const {
    elements,
    playerController,
    getRun,
    isRunFinished,
    getCurrentLevel,
    getCurrentLabyrinthNumber,
    getActiveRunLocator,
    clearActiveRunLocatorRef,
    clearActiveRunLocator,
    markFirstLightSeen,
    clearPendingGuestDemo,
    markGuestDemoComplete,
    markGuestDemoPendingAuthentication,
    getQuestProgress,
    setQuestProgress,
    getOfflineContinuityActive,
    getOfflineContinuityBridgePromise,
    getPendingRunReplay,
    clearPendingRunReplay,
    setRunRecords,
    getRunRecords,
    setBestEscapeRecord,
    bestEscape,
    getLatestRunAccess,
    isFirstLightActive,
    getActiveDaily,
    ensureDailyShell,
    loadClassExpeditionPlay,
    applyDeferredCloudQuest,
    saveNextBoundaryLocator,
    loadQuestContinuityController,
    activeRegionTheme,
    setTerminalPresentationPending,
    setRunResultState,
    setPlaySeedTarget,
    setDemoAccessPending,
    setSimpleResultCard,
    showDemoAccountGate,
    syncDemoAccountAction,
    updateInterface,
    formatTime,
    announce,
    playMotion
  } = deps;

  function resultStanding() {
    const run = getRun();
    const currentLevel = getCurrentLevel();
    const currentLabyrinthNumber = getCurrentLabyrinthNumber();
    const runRecords = getRunRecords();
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
    return record.elapsedMs === run.elapsedMs &&
      record.moves === run.moves &&
      record.outcome === outcome
      ? run.status === "won"
        ? `Personal #${index + 1}`
        : `Attempt #${index + 1}`
      : "Seed best kept";
  }

  /** @param {boolean} won */
  function finishFirstLight(won) {
    const run = getRun();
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

  async function finishRun() {
    const run = getRun();
    const won = run.status === "won";
    if (isFirstLightActive()) {
      finishFirstLight(won);
      return;
    }
    elements.resultAtlas.hidden = false;
    elements.freshRun.textContent = "New Quest";
    const activeDaily = getActiveDaily();
    if (activeDaily) {
      const dailyShell = await ensureDailyShell();
      dailyShell?.finishDailyRun(activeDaily, won);
      return;
    }
    const finishedLabyrinthNumber = getCurrentLabyrinthNumber();
    // A cloud Quest response can replace currentLevel during the awaits below.
    const finishedLevel = getCurrentLevel();
    const activeRunLocator = getActiveRunLocator();
    const runId = activeRunLocator?.runId;
    const echoesCollected = run.echoes.filter(
      (/** @type {{ collected: boolean }} */ echo) => echo.collected
    ).length;
    const runReplayOwnerId = playerController.getAuthenticatedUserId();
    let classroom = false;
    const classPlayLoading = loadClassExpeditionPlay();
    if (classPlayLoading && activeRunLocator) {
      const classPlay = await classPlayLoading;
      const verdict =
        (await classPlay?.recordOutcome(
          activeRunLocator.runId,
          finishedLabyrinthNumber,
          won
        )) ?? "skipped";
      classroom = verdict !== "skipped";
      if (verdict === "removed") {
        // Authoritative Membership removal: stop here and persist no Class
        // result. Personal Play remains untouched.
        clearPendingRunReplay();
        updateInterface();
        return;
      }
    }
    const wasOffline = getOfflineContinuityActive();
    await getOfflineContinuityBridgePromise()
      ?.then((bridge) => bridge.terminal(wasOffline ? undefined : runId))
      .catch(() => null);
    const pendingRunReplay = getPendingRunReplay();
    const currentProgress = getQuestProgress();
    const savedRecords = saveRunRecord(
      {
        elapsedMs: run.elapsedMs,
        moves: run.moves,
        seed: run.seed,
        outcome: won ? "escaped" : "defeated",
        echoesCollected,
        echoTotal: run.echoes.length,
        questId: currentProgress.questId,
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
      },
      undefined,
      runReplayOwnerId ?? undefined
    );
    clearPendingRunReplay();
    setRunRecords(savedRecords);
    setBestEscapeRecord(bestEscape(savedRecords));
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
        setQuestProgress(saveQuestProgress(advanceQuest(getQuestProgress())));
      } else {
        clearActiveRunLocatorRef();
        clearActiveRunLocator();
      }
      await applyDeferredCloudQuest();
      if (won) {
        saveNextBoundaryLocator();
      }
    }
    window.history.replaceState({}, "", "/play");

    const updatedProgress = getQuestProgress();
    const latestRunAccess = getLatestRunAccess();
    const terminal = {
      run,
      progress: updatedProgress,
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
    void loadQuestContinuityController("terminal").then(
      (controller) =>
        controller?.queueTerminal(
          updatedProgress,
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
          import("../quest-atlas.js"),
          import("../quest-atlas-summary.js")
        ]);
      } catch {
        // The terminal record is already saved; presentation falls back below.
      }
      if (getRun() !== terminal.run || !isRunFinished()) {
        return;
      }

      let ceremonyModule = null;
      if (sigilMilestone) {
        try {
          ceremonyModule = await import("../region-ceremony.js");
        } catch {
          // A ceremony is presentation only; the compact milestone remains usable.
        }
      }
      if (getRun() !== terminal.run || !isRunFinished()) {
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
      const resultState = sigilMilestone ? "sigil" : won ? "gate" : "defeat";
      setRunResultState(resultState);
      elements.resultDialog.dataset.resultState = resultState;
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
      setPlaySeedTarget(
        canPlaySeed
          ? {
              seed: terminal.run.seed,
              levelId: terminal.levelId,
              labyrinthNumber: terminal.labyrinthNumber,
              ruleset: {
                atlasRegionId: terminal.run.ruleset.atlasRegionId,
                revision: terminal.run.ruleset.revision
              }
            }
          : null
      );
      elements.resultPlaySeed.hidden = !canPlaySeed;
      if (!playerController.hasAuthenticatedUser()) {
        markGuestDemoPendingAuthentication();
        setDemoAccessPending(true);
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
          setDemoAccessPending(true);
        });
      }
      elements.resultTime.textContent = formatTime(terminal.run.elapsedMs);
      elements.resultMoves.textContent = String(terminal.run.moves).padStart(
        3,
        "0"
      );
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

  return { finishRun };
}
