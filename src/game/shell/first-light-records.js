import {
  applyThemeChoice,
  nextThemeChoice,
  onThemeChoiceChange,
  readThemeChoice
} from "../../player/theme.js";
import { getQuestLevel } from "../../questions/quest-levels.js";
import { createFirstLightRun, FIRST_LIGHT_SUCCESSOR_ROW, markFirstLightSeen } from "../first-light.js";
import { offerFacts } from "../run-ruleset.js";
import { createRunActionLog } from "../run-action-log.js";
import { requestDemoAccount, showDemoAccountGate } from "./access-auth.js";
import {
  loadAudio,
  readSoundPreference,
  writeSoundPreference
} from "./audio.js";
import { clearPostAnswerEchoLens, hideSkipWarning } from "./challenge.js";
import { announceCopyResult } from "./copy-result.js";
import { ensureDailyShell, rawDailyParam } from "./daily.js";
import { canvas, elements } from "./elements.js";
import { ensureEngineOrShowNotice } from "./engine-load.js";
import { formatRunRulesetLabel, formatTime } from "./helpers.js";
import {
  addStory,
  announce,
  clearResultCard,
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
  scheduleTick,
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
    getPlaySeedTarget: () => shellState.playSeedTarget,
    runResultCardStart,
    startSharedRun,
    setSimpleResultCard,
    showDemoAccountGate,
    updateInterface,
    formatTime,
    announce,
    showEvent,
    playMotion,
    clearResultCard,
    setResultDialogOpener: (opener) => {
      shellState.resultDialogOpener = opener;
    }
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

const createLoadedRecordsShell = (
  /** @type {typeof import("./records-shell.js")} */ { createRecordsShell }
) =>
  createRecordsShell({
    canvas,
    elements,
    shellState,
    playerController,
    announce,
    formatTime,
    formatRunRulesetLabel,
    lazyShellView,
    loadShellWithFeedback,
    loadLevelPickerShell,
    openRunReplay,
    togglePause
  });

const loadRecordsShell = lazyShellView(
  () => import("./records-shell.js").then(createLoadedRecordsShell),
  () =>
    import(
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      "./records-shell.js?retry=1"
    ).then(createLoadedRecordsShell),
  "Records"
);

/** @returns {Promise<boolean>} */
async function renderRunRecords() {
  const shell = await loadRecordsShell();
  return shell ? shell.renderRunRecords() : false;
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

async function startFirstLight() {
  // N-07: Offer on starts the successor row, so its engine loads first.
  const { offer } = offerFacts();
  if (offer && !(await ensureEngineOrShowNotice(FIRST_LIGHT_SUCCESSOR_ROW.ruleset.revision))) {
    return;
  }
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
  shellState.run = createFirstLightRun({ offer });
  shellState.runActionLog = createRunActionLog();
  shellState.runActionLogOverflowed = false;
  shellState.pendingRunReplay = null;
  shellState.pendingRunActionLogV2 = null;
  shellState.lastTick = firstLightClock();
  shellState.questionRequestKey = "";
  shellState.runFinished = false;
  shellState.terminalOutcomePromise = null;
  shellState.terminalOutcomeRemoved = false;
  shellState.hintVisible = false;
  shellState.storyEntries = [];
  hideSkipWarning();
  clearPostAnswerEchoLens();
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
  scheduleTick();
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
          await dailyShell.startDailyRun();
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
  elements.dailyStart.addEventListener("click", async () => {
    if (shellState.dailyActionPending) {
      return;
    }
    shellState.dailyActionPending = true;
    try {
      const dailyShell = await ensureDailyShell(elements.dailyStart);
      await dailyShell?.startDailyRun();
    } finally {
      shellState.dailyActionPending = false;
    }
  });
  elements.firstLightDialog.addEventListener("cancel", (event) => {
    event.preventDefault();
  });
  elements.firstLightStart.addEventListener("click", () => {
    shellState.firstLightEntryPending = false;
    elements.firstLightDialog.close();
    void startFirstLight();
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
    void startFirstLight();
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
    const shell = await loadShellWithFeedback(
      elements.recordsButton,
      loadRecordsShell,
      "Records"
    );
    if (!shell) {
      return;
    }
    elements.recordsButton.setAttribute("aria-busy", "true");
    await shell
      .openRecords()
      .finally(() => elements.recordsButton.removeAttribute("aria-busy"));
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

  elements.resultDialog.addEventListener("close", () => {
    updateInterface();
    if (
      !shellState.runFinished ||
      (shellState.run.status !== "won" && shellState.run.status !== "lost") ||
      document.querySelector("dialog[open]")
    ) {
      shellState.resultDialogOpener = null;
      return;
    }
    const opener = shellState.resultDialogOpener;
    shellState.resultDialogOpener = null;
    if (
      opener instanceof HTMLElement &&
      opener !== canvas &&
      opener.isConnected &&
      !("disabled" in opener && opener.disabled)
    ) {
      opener.focus({ preventScroll: true });
    } else if (!elements.pause.disabled) {
      elements.pause.focus({ preventScroll: true });
    } else if (!elements.newRun.disabled) {
      elements.newRun.focus({ preventScroll: true });
    } else {
      canvas.focus({ preventScroll: true });
    }
  });
  elements.freshRun.addEventListener("click", async () => {
    if (elements.freshRun.dataset.resultAction === "dismiss-access") {
      elements.resultDialog.close();
      return;
    }
    if (shellState.resultCardStartPending) {
      return;
    }
    if (shellState.activeDaily) {
      // The Daily start awaits a config read, so the result card buttons stay locked until it ends.
      await runResultCardStart(async () =>
        (await ensureDailyShell(elements.freshRun))?.startDailyRun()
      );
      return;
    }
    if (shellState.activeFirstLight) {
      if (shellState.run.status === "won") {
        void startFirstLight();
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
      void startFirstLight();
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

  shellState.soundPreference = readSoundPreference();
  let soundTogglePending = false;
  /** @param {boolean} enabled */
  const syncSoundToggle = (enabled) => {
    elements.sound.textContent = enabled ? "Sound on" : "Sound off";
    elements.sound.setAttribute("aria-pressed", String(enabled));
  };
  syncSoundToggle(shellState.soundPreference);
  if (shellState.soundPreference) {
    /** @param {Event} event */
    const unlockSavedAudio = (event) => {
      if (
        event.target instanceof Node &&
        elements.sound.contains(event.target)
      ) {
        return;
      }
      document.removeEventListener("pointerdown", unlockSavedAudio, true);
      document.removeEventListener("keydown", unlockSavedAudio, true);
      if (!shellState.soundPreference) {
        return;
      }
      void loadAudio()
        .then(async (loadedAudio) => {
          if (!shellState.soundPreference) {
            return true;
          }
          return loadedAudio.enable();
        })
        .then((enabled) => {
          if (shellState.soundPreference && !enabled) {
            shellState.soundPreference = false;
            writeSoundPreference(false);
            syncSoundToggle(false);
          }
        })
        .catch(() => {});
    };
    document.addEventListener("pointerdown", unlockSavedAudio, true);
    document.addEventListener("keydown", unlockSavedAudio, true);
  }
  elements.sound.addEventListener("click", async () => {
    if (soundTogglePending) {
      return;
    }
    soundTogglePending = true;
    elements.sound.setAttribute("aria-busy", "true");
    const wantEnable = elements.sound.getAttribute("aria-pressed") !== "true";
    shellState.soundPreference = wantEnable;
    let enabled = false;
    let unavailable = false;
    try {
      if (wantEnable || shellState.audio) {
        const loadedAudio = await loadAudio();
        enabled = wantEnable
          ? await loadedAudio.enable(true)
          : await (loadedAudio.disable
              ? loadedAudio.disable()
              : loadedAudio.toggle());
        unavailable = wantEnable && !enabled && !loadedAudio.available;
      }
    } catch {
      enabled = false;
      unavailable = wantEnable;
    } finally {
      soundTogglePending = false;
      elements.sound.removeAttribute("aria-busy");
    }
    shellState.soundPreference = enabled;
    writeSoundPreference(enabled);
    syncSoundToggle(enabled);
    if (unavailable) {
      announce("Sound is unavailable in this browser.");
    }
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
  openFirstLightOffer,
  renderRunRecords,
  runResultCardStart,
  setFirstLightClock,
  showThemeChoice,
  startFirstLight
};
