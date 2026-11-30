import {
  getDefaultLearningDeckOption,
  getPublishedLearningDeckOption
} from "../../questions/learning-deck-catalog.js";
import { QUEST_LEVELS } from "../../questions/quest-levels.js";
import { createRunAccessId, withRunAccessId } from "../run-access.js";
import { authorizeRunLocator, canOpenStartChoice } from "./access-auth.js";
import { canvas, elements } from "./elements.js";
import {
  announce,
  closeDialogs,
  lazyShellView,
  loadShellWithFeedback,
  openDialog,
  showEvent,
  updateInterface,
  warnStorageSaveFailed
} from "./hud.js";
import { beginActiveRunRecovery } from "./offline.js";
import { learningDeckForNewQuest, readRunAccessConfig } from "./player.js";
import {
  applyPendingDeferredCloudQuest,
  loadQuestContinuityController
} from "./quest-sync-bridge.js";
import { ensureEngineOrShowNotice } from "./engine-load.js";
import { createFreshLocator, startRun, togglePause } from "./run-loop.js";
import { readRequired, shellState } from "./state.js";

const HIGHEST_PUBLISHED_QUEST_LEVEL_NUMBER = Math.max(
  ...QUEST_LEVELS.map(({ number }) => number)
);

const createLoadedLevelPickerShell = (
  /** @type {typeof import("./level-picker-shell.js")} */ {
    createLevelPickerShell
  }
) =>
  createLevelPickerShell({
    elements,
    canvas,
    highestPublishedLevelNumber: HIGHEST_PUBLISHED_QUEST_LEVEL_NUMBER,
    getDefaultLearningDeckOption,
    getPublishedLearningDeckOption,
    learningDeckForNewQuest,
    getQuestProgress: () => readRequired("questProgress"),
    setQuestProgress: (progress) => {
      shellState.questProgress = progress;
    },
    setCurrentLabyrinthNumber: (num) => {
      shellState.currentLabyrinthNumber = num;
    },
    setMustChooseLevel: (choose) => {
      shellState.mustChooseLevel = choose;
    },
    isFirstLightActive: () => shellState.activeFirstLight,
    clearActiveFirstLight: () => {
      shellState.activeFirstLight = false;
    },
    isFirstLightHandoff: () => shellState.firstLightHandoff,
    startFirstLightHandoff: () => {
      shellState.firstLightHandoff = true;
    },
    clearFirstLightHandoff: () => {
      shellState.firstLightHandoff = false;
    },
    applyDeferredCloudQuest: applyPendingDeferredCloudQuest,
    clearDeferredCloudQuest: () => {
      shellState.deferredCloudQuest = null;
    },
    getRun: () => readRequired("run"),
    setRun: (nextRun) => {
      shellState.run = nextRun;
    },
    togglePause,
    updateInterface,
    canOpenStartChoice,
    authorizeRunLocator,
    readRunAccessConfig,
    ensureEngine: ensureEngineOrShowNotice,
    createFreshLocator,
    createRunAccessId,
    withRunAccessId,
    beginActiveRunRecovery,
    startRun,
    loadQuestContinuityController,
    openDialog,
    closeDialogs,
    announce,
    showEvent,
    warnStorageSaveFailed
  });

const loadLevelPickerShell = lazyShellView(
  () =>
    import("./level-picker-shell.js").then(
      createLoadedLevelPickerShell
    ),
  () =>
    import(
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      "./level-picker-shell.js?retry=1"
    ).then(createLoadedLevelPickerShell),
  "Quest Level Picker"
);

/** @param {boolean} [requireChoice] @param {HTMLElement | null} [trigger] */
async function openLevelPicker(requireChoice = false, trigger = null) {
  if (shellState.levelPickerOpenPending) {
    return false;
  }
  shellState.levelPickerOpenPending = true;
  try {
    const shell = await loadShellWithFeedback(
      trigger,
      loadLevelPickerShell,
      "Quest Level Picker"
    );
    return shell ? await shell.openLevelPicker(requireChoice, trigger) : false;
  } finally {
    shellState.levelPickerOpenPending = false;
  }
}

export {
  HIGHEST_PUBLISHED_QUEST_LEVEL_NUMBER,
  loadLevelPickerShell,
  openLevelPicker
};
