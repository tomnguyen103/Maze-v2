import {
  QUEST_LABYRINTH_COUNT,
  getDifficultyBand,
  isGateWardenMilestone
} from "../../questions/quest-levels.js";

/**
 * @typedef {{
 *   kind: "first-light",
 *   run: any,
 *   won: boolean
 * } | {
 *   kind: "daily",
 *   run: any,
 *   activeDaily: any,
 *   won: boolean
 * } | {
 *   kind: "removed",
 *   run: any,
 *   won: boolean
 * } | {
 *   kind: "quest",
 *   run: any,
 *   won: boolean,
 *   progress: any,
 *   levelId: import("../quest-progress.js").QuestLevelId,
 *   levelName: string,
 *   labyrinthNumber: number,
 *   echoesCollected: number,
 *   regionTheme: any,
 *   oneFreeRunRemaining: boolean
 * }} PersistedTerminalOutcome
 * @typedef {{
 *   elements: Record<string, any>,
 *   playerController: {
 *     hasAuthenticatedUser: () => boolean,
 *     isAuthenticated: () => Promise<boolean>
 *   },
 *   getRun: () => any,
 *   isRunFinished: () => boolean,
 *   markFirstLightSeen: () => void,
 *   clearPendingGuestDemo: () => void,
 *   markGuestDemoComplete: () => void,
 *   markGuestDemoPendingAuthentication: () => void,
 *   getRunRecords: () => any[],
 *   ensureDailyShell: (trigger?: HTMLElement | null) => Promise<any>,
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
 *   showEvent: (message: string) => void,
 *   playMotion: (name: string, target: HTMLElement, ...rest: any[]) => void
 * }} RunFinishShellDependencies
 */

/**
 * Coordinates lazy Run summary, milestone/ceremony presentation, and
 * First Light / Daily result card routing for a persisted terminal outcome.
 *
 * @param {RunFinishShellDependencies} deps
 */
export function createRunFinishShell(deps) {
  const {
    elements,
    playerController,
    getRun,
    isRunFinished,
    markFirstLightSeen,
    clearPendingGuestDemo,
    markGuestDemoComplete,
    markGuestDemoPendingAuthentication,
    getRunRecords,
    ensureDailyShell,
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
    showEvent,
    playMotion
  } = deps;

  /**
   * @param {any} run
   * @param {string} levelId
   * @param {number} labyrinthNumber
   */
  function resultStandingFor(run, levelId, labyrinthNumber) {
    const runRecords = getRunRecords();
    const index = runRecords.findIndex(
      (record) =>
        record.seed === run.seed &&
        (record.questLevelId ?? "trail-scout") === levelId &&
        (record.labyrinthNumber ?? 1) === labyrinthNumber &&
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

  /** @param {PersistedTerminalOutcome} persisted */
  async function finishRun(persisted) {
    if (persisted.kind === "removed") {
      return;
    }
    if (persisted.kind === "first-light") {
      finishFirstLight(persisted.won);
      return;
    }
    elements.resultAtlas.hidden = false;
    elements.freshRun.textContent = "New Quest";
    if (persisted.kind === "daily") {
      const dailyShell = await ensureDailyShell();
      if (!dailyShell) {
        showEvent("Run summary is unavailable. Try again.");
        return;
      }
      dailyShell.finishDailyRun(persisted.activeDaily, persisted.won);
      return;
    }

    const won = persisted.won;
    const terminal = {
      run: persisted.run,
      progress: persisted.progress,
      levelId: persisted.levelId,
      levelName: persisted.levelName,
      labyrinthNumber: persisted.labyrinthNumber,
      echoesCollected: persisted.echoesCollected,
      standing: resultStandingFor(
        persisted.run,
        persisted.levelId,
        persisted.labyrinthNumber
      ),
      regionTheme: persisted.regionTheme,
      oneFreeRunRemaining: persisted.oneFreeRunRemaining
    };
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
