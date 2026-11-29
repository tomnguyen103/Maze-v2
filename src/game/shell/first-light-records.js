import {
  applyThemeChoice,
  nextThemeChoice,
  onThemeChoiceChange,
  readThemeChoice
} from "../../player/theme.js";
import { getQuestLevel } from "../../questions/quest-levels.js";
import { createFirstLightRun, markFirstLightSeen } from "../first-light.js";
import { createRunActionLog } from "../run-action-log.js";
import { requestDemoAccount, showDemoAccountGate } from "./access-auth.js";
import { loadAudio } from "./audio.js";
import { hideSkipWarning } from "./challenge.js";
import { announceCopyResult } from "./copy-result.js";
import { ensureDailyShell, rawDailyParam } from "./daily.js";
import { canvas, elements } from "./elements.js";
import { formatRunRulesetLabel, formatTime } from "./helpers.js";
import {
  addStory,
  announce,
  lazyShellView,
  loadShellWithFeedback,
  openDialog,
  returnToQuest,
  setSimpleResultCard,
  showEvent,
  updateInterface
} from "./hud.js";
import { openRunReplay } from "./journal-workshop.js";
import { loadLevelPickerShell, openLevelPicker } from "./level-picker-bridge.js";
import { playerController } from "./player.js";
import { replayPendingQuestSyncEvent } from "./quest-sync-bridge.js";
import {
  playMotion,
  startFreshRun,
  startSharedRun,
  togglePause
} from "./run-loop.js";
import { readRequired, shellState } from "./state.js";

/** @type {() => number} */
let firstLightClock = () => 0;

/** @param {() => number} now */
function setFirstLightClock(now) {
  firstLightClock = now;
}

const createLoadedRunFinishShell = (
  /** @type {typeof import("./run-finish-shell.js")} */ {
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
    import("./run-finish-shell.js").then(createLoadedRunFinishShell),
  () =>
    import(
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      "./run-finish-shell.js?retry=1"
    ).then(createLoadedRunFinishShell),
  "Run summary"
);

const loadRunRecordsView = lazyShellView(
  () => import("./run-records-view.js"),
  // @ts-expect-error Vite treats the query as a distinct retry chunk.
  () => import("./run-records-view.js?retry=1"),
  "Run Records"
);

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

function showThemeChoice() {
  elements.themeButton.dataset.choice = shellState.themeChoice;
  elements.themeButton.setAttribute(
    "aria-label",
    `Theme: ${shellState.themeChoice}. Switch to ${nextThemeChoice(shellState.themeChoice)}.`
  );
}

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
  shellState.lastTick = firstLightClock();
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

function initFirstLightAndRecordsListeners() {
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
  // Held in memory: blocked storage must not stall the cycle on its fallback.
  shellState.themeChoice = readThemeChoice();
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

  elements.recordsClose.addEventListener("click", () => {
    elements.recordsDialog.close();
  });
  elements.recordsDialog.addEventListener("close", () => {
    if (shellState.resumeAfterRecords && shellState.run.status === "paused") {
      togglePause();
    }
    shellState.resumeAfterRecords = false;
  });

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
      const { copySeedLink } = await import("../echo-postcard.js");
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
}

export {
  initFirstLightAndRecordsListeners,
  loadRunFinishShell,
  loadRunRecordsView,
  openFirstLightOffer,
  renderRunRecords,
  runResultCardStart,
  setFirstLightClock,
  showThemeChoice,
  startFirstLight
};
