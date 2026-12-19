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
 *   won: boolean,
 *   dailyOutcome: any
 * } | {
 *   kind: "removed",
 *   run: any,
 *   won: boolean
 * } | {
 *   kind: "stale",
 *   run: any,
 *   won: boolean
 * } | {
 *   kind: "quest",
 *   run: any,
 *   won: boolean,
 *   finishedProgress: any,
 *   progress: any,
 *   levelId: import("../quest-progress.js").QuestLevelId,
 *   levelName: string,
 *   labyrinthNumber: number,
 *   echoesCollected: number,
 *   regionTheme: any,
 *   oneFreeRunRemaining: boolean,
 *   scoreSubmitPromise?: Promise<{ submitted?: boolean, code?: string, message?: string } | null | void>,
 *   storageWarning?: string
 * }} PersistedTerminalOutcome
 * @typedef {{
 *   elements: Record<string, any>,
 *   playerController: {
 *     hasAuthenticatedUser: () => boolean
 *   },
 *   getRun: () => any,
 *   isRunFinished: () => boolean,
 *   markFirstLightSeen: () => void,
 *   getRunRecords: () => any[],
 *   ensureDailyShell: (trigger?: HTMLElement | null) => Promise<any>,
 *   setRunResultState: (state: "gate" | "defeat" | "sigil" | null) => void,
 *   setPlaySeedTarget: (target: any) => void,
 *   getPlaySeedTarget: () => any,
 *   runResultCardStart: (start: () => Promise<unknown>) => Promise<void>,
 *   startSharedRun: (...args: any[]) => Promise<unknown>,
 *   setSimpleResultCard: (won: boolean) => void,
 *   showDemoAccountGate: () => Promise<void> | void,
 *   updateInterface: () => void,
 *   formatTime: (elapsedMs: number) => string,
 *   announce: (message: string) => void,
 *   showEvent: (message: string) => void,
 *   playMotion: (name: string, target: HTMLElement, ...rest: any[]) => void,
 *   clearResultCard?: () => void,
 *   setResultDialogOpener?: (opener: HTMLElement | null) => void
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
    getRunRecords,
    ensureDailyShell,
    setRunResultState,
    setPlaySeedTarget,
    getPlaySeedTarget,
    runResultCardStart,
    startSharedRun,
    setSimpleResultCard,
    showDemoAccountGate,
    updateInterface,
    formatTime,
    announce,
    showEvent,
    playMotion
  } = deps;
  /** @type {WeakSet<Promise<unknown>>} */
  const observedSubmits = new WeakSet();
  /** @type {WeakMap<Promise<unknown>, string>} */
  const submitRefusals = new WeakMap();

  /**
   * @param {any} run
   * @param {string} levelId
   * @param {number} labyrinthNumber
   * @param {string} [questId]
   */
  function resultStandingFor(run, levelId, labyrinthNumber, questId) {
    const runRecords = getRunRecords();
    const index = runRecords.findIndex(
      (record) =>
        record.seed === run.seed &&
        (record.questLevelId ?? "trail-scout") === levelId &&
        (record.labyrinthNumber ?? 1) === labyrinthNumber &&
        (record.atlasRegionId ?? run.ruleset.atlasRegionId) ===
          run.ruleset.atlasRegionId &&
        (record.rulesetRevision ?? "classic-v1") === run.ruleset.revision &&
        (!questId || !record.questId || record.questId === questId)
    );
    if (index === -1) {
      return "Not in saved records";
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
    delete elements.freshRun.dataset.resultAction;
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
    if (persisted.kind === "stale" || persisted.run !== getRun() || !isRunFinished()) {
      return;
    }
    if (!elements.resultDialog.open) {
      const active = document.activeElement;
      deps.setResultDialogOpener?.(
        active instanceof HTMLElement && active !== document.body
          ? active
          : null
      );
    }
    if (persisted.kind === "removed") {
      deps.clearResultCard?.();
      elements.resultAtlas.hidden = true;
      elements.resultPlaySeed.hidden = true;
      elements.resultAccessNote.hidden = true;
      elements.resultAccessNote.textContent = "";
      elements.resultPractice.hidden = true;
      elements.resultKicker.textContent = "Class Expedition ended";
      elements.resultTitle.textContent = "Removed from this Class.";
      elements.resultSummary.textContent =
        "Your Class membership changed before this Run finished. No Class score was saved; your Personal Quest stays safe.";
      elements.resultTime.textContent = formatTime(persisted.run.elapsedMs);
      elements.resultMoves.textContent = String(persisted.run.moves).padStart(
        3,
        "0"
      );
      elements.resultEchoes.textContent = `${
        persisted.run.echoes.filter((/** @type {{ collected: boolean }} */ e) => e.collected).length
      } of ${persisted.run.echoes.length}`;
      elements.resultSeed.textContent = persisted.run.seed;
      elements.resultRank.textContent = "Not saved";
      elements.replay.textContent = "Return to Quest";
      elements.replay.dataset.resultAction = "daily-return";
      elements.freshRun.hidden = false;
      elements.freshRun.textContent = "Close";
      elements.freshRun.dataset.resultAction = "dismiss-access";
      if (!elements.resultDialog.open) {
        elements.resultDialog.showModal();
      }
      requestAnimationFrame(() => {
        elements.resultTitle.focus({ preventScroll: true });
      });
      announce(
        "Class Expedition ended. Removed from this Class. No Class score was saved."
      );
      return;
    }
    if (persisted.kind === "first-light") {
      finishFirstLight(persisted.won);
      return;
    }
    elements.resultAtlas.hidden = false;
    delete elements.freshRun.dataset.resultAction;
    elements.freshRun.textContent = "New Quest";
    if (persisted.kind === "daily") {
      const dailyShell = await ensureDailyShell();
      if (persisted.run !== getRun() || !isRunFinished()) return;
      if (!dailyShell) {
        showEvent("Run summary is unavailable. Try again.");
        return;
      }
      dailyShell.finishDailyRun(
        persisted.activeDaily,
        persisted.won,
        persisted.dailyOutcome ?? undefined
      );
      return;
    }

    const won = persisted.won;
    const finishedProgress = persisted.finishedProgress;
    const nextProgress = persisted.progress;
    const terminal = {
      run: persisted.run,
      finishedProgress,
      progress: nextProgress,
      levelId: persisted.levelId,
      levelName: persisted.levelName,
      labyrinthNumber: persisted.labyrinthNumber,
      echoesCollected: persisted.echoesCollected,
      standing: resultStandingFor(
        persisted.run,
        persisted.levelId,
        persisted.labyrinthNumber,
        finishedProgress.questId
      ),
      regionTheme: persisted.regionTheme,
      oneFreeRunRemaining: persisted.oneFreeRunRemaining,
      scoreSubmitPromise: persisted.scoreSubmitPromise,
      storageWarning: persisted.storageWarning ?? ""
    };
    const displayProgress =
      terminal.progress.questId === terminal.finishedProgress.questId
        ? terminal.progress
        : terminal.finishedProgress;
    const questComplete = won && displayProgress.complete;
    const sigilMilestone =
      won &&
      isGateWardenMilestone(terminal.labyrinthNumber) &&
      terminal.regionTheme !== null;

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
          terminal.finishedProgress.questId,
          terminal.run.ruleset.atlasRegionId
        ) === "full";
    } catch {
      // Storage access cannot strand the saved terminal result.
    }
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
            ? `Next: Labyrinth ${displayProgress.labyrinthNumber} · ${getDifficultyBand(displayProgress.labyrinthNumber).label}. Its paths and Questions will be harder.`
            : `You found ${terminal.echoesCollected} of ${terminal.run.echoes.length} Echoes. Try Labyrinth ${terminal.labyrinthNumber} again with a fresh path and full Vitality.`;
    if (atlasModule && atlasSummaryModule) {
      atlasSummaryModule.renderQuestAtlasSummary(
        elements.resultAtlas,
        atlasModule.projectQuestAtlas(terminal.finishedProgress),
        { finishedLabyrinthNumber: terminal.labyrinthNumber, won }
      );
    } else {
      elements.resultAtlas.textContent =
        "Atlas summary unavailable. Quest progress is saved.";
    }
    const accessNote = [
      terminal.storageWarning,
      terminal.oneFreeRunRemaining ? "One free Run remains." : ""
    ]
      .filter(Boolean)
      .join(" ");
    elements.resultAccessNote.hidden = !accessNote;
    elements.resultAccessNote.textContent = accessNote;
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
    if (!playerController.hasAuthenticatedUser() && !sigilMilestone) {
      await showDemoAccountGate();
    }
    elements.resultTime.textContent = formatTime(terminal.run.elapsedMs);
    elements.resultMoves.textContent = String(terminal.run.moves).padStart(
      3,
      "0"
    );
    elements.resultEchoes.textContent = `${terminal.echoesCollected} of ${terminal.run.echoes.length}`;
    elements.resultSeed.textContent = terminal.run.seed;
    elements.resultRank.textContent = terminal.standing;
    if (!elements.resultDialog.open) {
      elements.resultDialog.showModal();
    }
    const submitPromise = terminal.scoreSubmitPromise;
    if (submitPromise) {
      const showRefusal = (/** @type {string} */ message) => {
        const existing = elements.resultAccessNote.textContent ?? "";
        elements.resultAccessNote.hidden = false;
        elements.resultAccessNote.textContent = existing
          ? `${existing} ${message}`
          : message;
      };
      const settledRefusal = submitRefusals.get(submitPromise);
      if (settledRefusal) {
        // A reopened summary shows the note again but announces it only once.
        showRefusal(settledRefusal);
      } else if (!observedSubmits.has(submitPromise)) {
        observedSubmits.add(submitPromise);
        void submitPromise.then(
          (result) => {
            if (!result || result.submitted !== false || !result.message) {
              return;
            }
            submitRefusals.set(submitPromise, result.message);
            if (getRun() !== terminal.run || !isRunFinished()) {
              return;
            }
            showRefusal(result.message);
            showEvent(result.message);
            announce(result.message);
          },
          () => {}
        );
      }
    }
    requestAnimationFrame(() => {
      elements.resultTitle.focus({ preventScroll: true });
    });
    if (terminal.storageWarning) {
      showEvent(terminal.storageWarning);
    }
    announce(
      [
        elements.resultTitle.textContent ?? "",
        elements.resultSummary.textContent ?? "",
        terminal.storageWarning
      ]
        .filter(Boolean)
        .join(" ")
    );
    if (sigilCeremony) {
      playMotion("ceremonyPopUp", elements.resultDialog);
    }
  }

  elements.resultPlaySeed.addEventListener("click", async () => {
    const target = getPlaySeedTarget();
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

  return { finishRun };
}
