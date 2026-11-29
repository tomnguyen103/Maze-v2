import { getDifficultyBand } from "../../questions/quest-levels.js";
import { elements } from "./elements.js";
import {
  announce,
  lazyShellView,
  loadShellWithFeedback,
  openDialog,
  showEvent,
  updateInterface
} from "./hud.js";
import { playerController, recordLearningOutcome } from "./player.js";
import { replayPendingQuestSyncEvent } from "./quest-sync-bridge.js";
import { togglePause } from "./run-loop.js";
import { readRequired, shellState } from "./state.js";

/** @type {ReturnType<typeof import("./journal-workshop-shell.js").createJournalWorkshopShell> | null} */
let loadedJournalWorkshopShell = null;

const createLoadedJournalWorkshopShell = (
  /** @type {typeof import("./journal-workshop-shell.js")} */ {
    createJournalWorkshopShell
  }
) => {
  const shell = createJournalWorkshopShell({
    elements,
    shellState,
    readRequired,
    playerController,
    recordLearningOutcome,
    togglePause,
    announce,
    openDialog,
    updateInterface,
    lazyShellView,
    loadLanternJournalUi,
    reportLanternJournalUnavailable
  });
  loadedJournalWorkshopShell = shell;
  return shell;
};

const loadJournalWorkshopShell = lazyShellView(
  () =>
    import("./journal-workshop-shell.js").then(
      createLoadedJournalWorkshopShell
    ),
  () =>
    import(
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      "./journal-workshop-shell.js?retry=1"
    ).then(createLoadedJournalWorkshopShell),
  "Journal and Workshop"
);

/**
 * @param {HTMLElement | null} trigger
 * @param {string} label
 */
async function ensureJournalWorkshopShell(trigger, label) {
  return (
    loadedJournalWorkshopShell ??
    (await loadShellWithFeedback(trigger, loadJournalWorkshopShell, label))
  );
}

/**
 * @param {HTMLElement} trigger
 * @param {{ resumePausedRun?: boolean }} [options]
 */
async function showQuestAtlas(trigger, options) {
  const shell = await ensureJournalWorkshopShell(trigger, "Echo Atlas");
  await shell?.showQuestAtlas(trigger, options);
}

/**
 * @param {typeof shellState.runRecords[number]} record
 * @param {HTMLElement} trigger
 * @param {boolean} resumeRun
 */
async function openRunReplay(record, trigger, resumeRun) {
  const shell = await ensureJournalWorkshopShell(trigger, "This Trail");
  if (!shell) {
    if (resumeRun && shellState.run.status === "paused") {
      togglePause();
    }
    return;
  }
  await shell.openRunReplay(record, trigger, resumeRun);
}

async function renderLanternJournal() {
  const shell = await ensureJournalWorkshopShell(
    elements.journalButton,
    "Lantern Journal"
  );
  await shell?.renderLanternJournal();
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

function reportLanternJournalUnavailable() {
  const message = shellState.lanternJournalUiFailedTwice
    ? "Lantern Journal is temporarily unavailable. Reload to try again."
    : "Lantern Journal is temporarily unavailable. Try again.";
  elements.journalStatus.textContent = message;
  announce(message);
  showEvent(message);
}

function initJournalWorkshopListeners() {
  elements.atlasButton.addEventListener("click", () => {
    if (shellState.pendingQuestSyncEvent) {
      void replayPendingQuestSyncEvent();
    }
    void showQuestAtlas(elements.atlasButton);
  });
  elements.workshopButton.addEventListener("click", async () => {
    const clickedSeed = shellState.run.seed;
    const clickedFirstLight = shellState.activeFirstLight;
    const levelId = shellState.currentLevel.id;
    const difficultyBand = getDifficultyBand(shellState.currentLabyrinthNumber).id;
    const shell = await ensureJournalWorkshopShell(
      elements.workshopButton,
      "Lantern Trail Workshop"
    );
    if (
      !shell ||
      shellState.run.seed !== clickedSeed ||
      shellState.activeFirstLight !== clickedFirstLight ||
      shellState.currentLevel.id !== levelId
    ) {
      return;
    }
    await shell.openWorkshop({
      levelId,
      difficultyBand,
      origin: "play",
      trigger: elements.workshopButton
    });
  });
  elements.journalButton.addEventListener("click", async () => {
    const shell = await ensureJournalWorkshopShell(
      elements.journalButton,
      "Lantern Journal"
    );
    await shell?.openLanternJournal();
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
  elements.journalBands.addEventListener("click", async (event) => {
    const button =
      event.target instanceof Element
        ? event.target.closest("button[data-practice-question]")
        : null;
    if (!(button instanceof HTMLButtonElement)) return;
    const learningObjectiveId = button.dataset.objective ?? "";
    const shell = await ensureJournalWorkshopShell(
      button,
      "Lantern Trail Workshop"
    );
    await shell?.openWorkshop({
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
  elements.resultPractice.addEventListener("click", async () => {
    const shell = await ensureJournalWorkshopShell(
      elements.resultPractice,
      "Lantern Trail Workshop"
    );
    await shell?.openFirstPractice();
  });
}

export {
  initJournalWorkshopListeners,
  openRunReplay,
  renderLanternJournal,
  reportLanternJournalUnavailable,
  showQuestAtlas,
  syncPracticeOffer
};
