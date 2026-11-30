import { clearActiveRunLocator, saveActiveRunLocator } from "../active-run-locator.js";
import { elements } from "./elements.js";
import { ensureNewRunEngine } from "./engine-load.js";
import {
  announce,
  lazyShellView,
  renderQuestSyncStatus,
  showEvent,
  updateInterface,
  warnStorageSaveFailed
} from "./hud.js";
import { playerController } from "./player.js";
import { readRequired, shellState } from "./state.js";

/** @typedef {ReturnType<typeof import("../../player/quest-continuity-controller.js").createQuestContinuityController>} QuestContinuityController */

const failedQuestContinuityLoads = new Set();

/**
 * @type {{
 *   togglePause: () => void,
 *   startFreshRun: (replaceRunIdentity?: boolean) => Promise<boolean>,
 *   createFreshLocator: typeof import("./run-loop.js").createFreshLocator
 * }}
 */
const questSyncHandlers = {
  togglePause: () => {},
  startFreshRun: async () => false,
  createFreshLocator: () => /** @type {any} */ (null)
};

/** @param {typeof questSyncHandlers} handlers */
function bindQuestSyncHandlers(handlers) {
  Object.assign(questSyncHandlers, handlers);
}

const createLoadedQuestSyncShell = (
  /** @type {typeof import("./quest-sync-shell.js")} */ {
    createQuestSyncShell
  }
) =>
  createQuestSyncShell({
    elements,
    getRun: () => readRequired("run"),
    isRunFinished: () => shellState.runFinished,
    getQuestProgress: () => readRequired("questProgress"),
    setQuestProgress: (progress) => {
      shellState.questProgress = progress;
    },
    setCurrentLevel: (level) => {
      shellState.currentLevel = level;
    },
    setCurrentLabyrinthNumber: (num) => {
      shellState.currentLabyrinthNumber = num;
    },
    setMustChooseLevel: (choose) => {
      shellState.mustChooseLevel = choose;
    },
    clearActiveRunLocatorRef: () => {
      shellState.activeRunLocator = null;
    },
    clearActiveRunLocator,
    setCompletedQuestIdle: (idle) => {
      shellState.completedQuestIdle = idle;
    },
    getDeferredCloudQuest: () => shellState.deferredCloudQuest,
    setDeferredCloudQuest: (deferred) => {
      shellState.deferredCloudQuest = deferred;
    },
    isFirstLightActiveOrPending: () =>
      shellState.firstLightEntryPending || shellState.activeFirstLight || shellState.firstLightHandoff,
    isDailyActiveOrRequested: () =>
      shellState.dailyRequest.status !== "none" || shellState.activeDaily !== null,
    isTerminalPresentationPending: () =>
      shellState.terminalPresentationPending ||
      (shellState.runFinished && !shellState.terminalOutcomeRemoved && !elements.resultDialog.open),
    isSyncSessionCurrent: (
      /** @type {number} */ authEpoch,
      /** @type {string | null} */ ownerId
    ) =>
      authEpoch === shellState.questSyncAuthEpoch &&
      playerController.getAuthenticatedUserId() === ownerId,
    hasActiveRun: () => shellState.activeRunLocator !== null,
    togglePause: () => questSyncHandlers.togglePause(),
    updateInterface,
    announce,
    showEvent,
    warnStorageSaveFailed,
    startFreshRun: () => questSyncHandlers.startFreshRun(),
    saveNextBoundaryLocator,
    loadQuestContinuityController: () => loadQuestContinuityController()
  });

const loadQuestSyncShell = lazyShellView(
  () =>
    import("./quest-sync-shell.js").then(createLoadedQuestSyncShell),
  () =>
    import(
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      "./quest-sync-shell.js?retry=1"
    ).then(createLoadedQuestSyncShell),
  "Cloud Quest sync"
);

async function applyPendingDeferredCloudQuest() {
  if (!shellState.deferredCloudQuest) {
    return;
  }
  const activeRun = shellState.run;
  const syncShell = await loadQuestSyncShell();
  if (
    shellState.run !== activeRun ||
    shellState.activeFirstLight ||
    shellState.activeDaily
  ) {
    return;
  }
  syncShell?.applyDeferredCloudQuest();
}

/**
 * @param {{ kind: "conflict" | "progress", ownerId: string | null, authEpoch: number, conflict?: any, progress?: any, source?: "cloud" | "merged" }} event
 */
async function dispatchQuestSyncEvent(event) {
  const syncShell = await loadQuestSyncShell();
  if (
    event.authEpoch !== shellState.questSyncAuthEpoch ||
    playerController.getAuthenticatedUserId() !== event.ownerId
  ) {
    return;
  }
  if (!syncShell) {
    shellState.pendingQuestSyncEvent = event;
    announce("Cloud Quest sync is unavailable. Try again.");
    showEvent("Cloud Quest sync is unavailable. Try again.");
    return;
  }
  if (shellState.pendingQuestSyncEvent?.authEpoch === event.authEpoch) {
    shellState.pendingQuestSyncEvent = null;
  }
  if (event.kind === "conflict") {
    syncShell.showQuestConflict(event.conflict, {
      authEpoch: event.authEpoch,
      ownerId: event.ownerId
    });
    return;
  }
  syncShell.receiveCloudQuestProgress(event.progress, event.source ?? "cloud");
}

async function replayPendingQuestSyncEvent() {
  const event = shellState.pendingQuestSyncEvent;
  if (
    !event ||
    event.authEpoch !== shellState.questSyncAuthEpoch ||
    playerController.getAuthenticatedUserId() !== event.ownerId
  ) {
    return;
  }
  shellState.pendingQuestSyncEvent = null;
  await dispatchQuestSyncEvent(event);
}

/**
 * @param {"initial" | "new-quest" | "terminal" | "online"} [loadKind]
 * @returns {Promise<QuestContinuityController | null>}
 */
function loadQuestContinuityController(loadKind = "initial") {
  if (shellState.questContinuityControllerPromise) {
    if (loadKind === shellState.questContinuityLoadKind || loadKind === "initial") {
      return shellState.questContinuityControllerPromise;
    }
    return shellState.questContinuityControllerPromise.then((controller) =>
      controller ?? loadQuestContinuityController(loadKind)
    );
  }
  if (failedQuestContinuityLoads.has(loadKind)) {
    return Promise.resolve(null);
  }
  /** @type {Promise<typeof import("../../player/quest-continuity-controller.js")>} */
  let controllerModule;
  if (loadKind === "new-quest") {
    // @ts-expect-error Vite treats the query as a separate retryable chunk.
    controllerModule = import("../../player/quest-continuity-controller.js?retry=new-quest");
  } else if (loadKind === "terminal") {
    // @ts-expect-error Vite treats the query as a separate retryable chunk.
    controllerModule = import("../../player/quest-continuity-controller.js?retry=terminal");
  } else if (loadKind === "online") {
    // @ts-expect-error Vite treats the query as a separate retryable chunk.
    controllerModule = import("../../player/quest-continuity-controller.js?retry=online");
  } else {
    controllerModule = import("../../player/quest-continuity-controller.js");
  }
  shellState.questContinuityLoadKind = loadKind;
  const loading = controllerModule.then(({
      createQuestContinuityController
    }) => {
      shellState.questContinuityController = createQuestContinuityController({
        loadCloud: () => playerController.getCloudQuestProgress(),
        saveCloud: (progress, revision) =>
          playerController.saveCloudQuestProgress(progress, revision),
        onConflict: (/** @type {any} */ conflict) => {
          void dispatchQuestSyncEvent({
            kind: "conflict",
            ownerId: playerController.getAuthenticatedUserId(),
            authEpoch: shellState.questSyncAuthEpoch,
            conflict
          });
        },
        onProgress: (/** @type {any} */ progress, /** @type {"cloud" | "merged"} */ source) => {
          void dispatchQuestSyncEvent({
            kind: "progress",
            ownerId: playerController.getAuthenticatedUserId(),
            authEpoch: shellState.questSyncAuthEpoch,
            progress,
            source
          });
        },
        onStatus: renderQuestSyncStatus,
        fossils: playerController
      });
      return shellState.questContinuityController;
    }).catch(() => {
      failedQuestContinuityLoads.add(loadKind);
      if (shellState.questContinuityControllerPromise === loading) {
        shellState.questContinuityControllerPromise = null;
        shellState.questContinuityLoadKind = null;
      }
      renderQuestSyncStatus("offline");
      return null;
    });
  shellState.questContinuityControllerPromise = loading;
  return shellState.questContinuityControllerPromise;
}

// startFreshRun waits on shellState.boundaryLocatorSave, so a Continue tap cannot
// read activeRunLocator before this save writes it.
/** @returns {Promise<void>} */
function saveNextBoundaryLocator() {
  const saving = writeNextBoundaryLocator().finally(() => {
    if (shellState.boundaryLocatorSave === saving) {
      shellState.boundaryLocatorSave = null;
    }
  });
  shellState.boundaryLocatorSave = saving;
  return saving;
}

async function writeNextBoundaryLocator() {
  const finishedRun = shellState.run;
  const { complete, levelId, labyrinthNumber } = shellState.questProgress;
  // The next Run may use another engine generation than the finished Run.
  const ruleset = complete ? null : await ensureNewRunEngine(labyrinthNumber);
  if (!complete && !ruleset) {
    return;
  }
  // A newer Run replaced the finished Run during the engine load. Keep its locator.
  if (shellState.run !== finishedRun) {
    return;
  }
  shellState.activeRunLocator = ruleset
    ? saveActiveRunLocator(
        questSyncHandlers.createFreshLocator(levelId, labyrinthNumber, ruleset)
      )
    : null;
  if (complete) {
    clearActiveRunLocator();
  }
}

export {
  applyPendingDeferredCloudQuest,
  bindQuestSyncHandlers,
  dispatchQuestSyncEvent,
  loadQuestContinuityController,
  loadQuestSyncShell,
  replayPendingQuestSyncEvent,
  saveNextBoundaryLocator
};
