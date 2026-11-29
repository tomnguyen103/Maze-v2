/**
 * Lazy-loaded Journal, Workshop, Quest Atlas, and Run Replay shell views.
 *
 * @param {{
 *   elements: typeof import("./elements.js").elements,
 *   shellState: typeof import("./state.js").shellState,
 *   readRequired: typeof import("./state.js").readRequired,
 *   playerController: ReturnType<typeof import("../../player/player-controller.js").createPlayerController>,
 *   recordLearningOutcome: (question: { id: string, topicId: string, learningObjectiveId: string, difficultyBand: string }, outcome: "correct" | "wrong" | "hint" | "skip") => void,
 *   togglePause: () => void,
 *   announce: (message: string) => void,
 *   openDialog: (dialog: HTMLDialogElement) => void,
 *   showEvent: (message: string) => void,
 *   lazyShellView: typeof import("./hud.js").lazyShellView
 * }} deps
 */
export function createJournalWorkshopShell(deps) {
  const {
    elements,
    shellState,
    readRequired,
    playerController,
    recordLearningOutcome,
    togglePause,
    announce,
    openDialog,
    showEvent,
    lazyShellView
  } = deps;

  const loadQuestAtlasOpener = lazyShellView(
    () => import("./quest-atlas-opener.js"),
    // @ts-expect-error Vite treats the query as a distinct retry chunk.
    () => import("./quest-atlas-opener.js?retry=1"),
    "Echo Atlas"
  );

  const loadRunReplayOpener = lazyShellView(
    () => import("./run-replay-opener.js"),
    // @ts-expect-error Vite treats the query as a distinct retry chunk.
    () => import("./run-replay-opener.js?retry=1"),
    "This Trail"
  );

  const loadLanternJournalRender = lazyShellView(
    () => import("./lantern-journal-render.js"),
    // @ts-expect-error Vite treats the query as a distinct retry chunk.
    () => import("./lantern-journal-render.js?retry=1"),
    "Lantern Journal",
    // The open flow announces once, so this only sets the copy it uses.
    (retrying) => {
      shellState.lanternJournalUiFailedTwice ||= retrying;
    }
  );

  const loadWorkshopOpener = lazyShellView(
    () => import("./workshop-opener.js"),
    // @ts-expect-error Vite treats the query as a distinct retry chunk.
    () => import("./workshop-opener.js?retry=1"),
    "Lantern Trail Workshop"
  );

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
      /** @type {Promise<typeof import("../../learning/lantern-journal-ui.js")>} */
      let journalUiModule;
      if (retrying) {
        // @ts-expect-error Vite treats the query as a distinct retry chunk.
        journalUiModule = import("../../learning/lantern-journal-ui.js?retry=1");
      } else {
        journalUiModule = import("../../learning/lantern-journal-ui.js");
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

  return {
    openFirstPractice,
    openLanternJournal,
    openRunReplay,
    openWorkshop,
    renderLanternJournal,
    reportLanternJournalUnavailable,
    showQuestAtlas,
    syncPracticeOffer
  };
}
