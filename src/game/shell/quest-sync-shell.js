import {
  isSameQuestIdentity,
  selectDeferredQuestProgress
} from "../quest-continuity.js";
import { saveQuestProgress } from "../quest-progress.js";
import { getQuestLevel } from "../../questions/quest-levels.js";

/**
 * @typedef {import("../quest-progress.js").QuestProgress} QuestProgress
 * @typedef {{
 *   elements: Record<string, any>,
 *   getRun: () => any,
 *   isRunFinished: () => boolean,
 *   getQuestProgress: () => QuestProgress,
 *   setQuestProgress: (progress: QuestProgress) => void,
 *   setCurrentLevel: (level: ReturnType<typeof getQuestLevel>) => void,
 *   setCurrentLabyrinthNumber: (num: number) => void,
 *   setMustChooseLevel: (choose: boolean) => void,
 *   clearActiveRunLocatorRef: () => void,
 *   clearActiveRunLocator: () => void,
 *   setCompletedQuestIdle: (idle: boolean) => void,
 *   getDeferredCloudQuest: () => { progress: QuestProgress, source: "cloud" | "merged" } | null,
 *   setDeferredCloudQuest: (deferred: { progress: QuestProgress, source: "cloud" | "merged" } | null) => void,
 *   isFirstLightActiveOrPending: () => boolean,
 *   isDailyActiveOrRequested: () => boolean,
 *   isTerminalPresentationPending: () => boolean,
 *   isSyncSessionCurrent: (authEpoch: number, ownerId: string | null) => boolean,
 *   hasActiveRun: () => boolean,
 *   togglePause: () => void,
 *   updateInterface: () => void,
 *   announce: (message: string) => void,
 *   showEvent: (message: string) => void,
 *   warnStorageSaveFailed?: (reason: "quota" | "storage" | "invalid" | undefined, subject?: string) => void,
 *   startFreshRun: () => Promise<unknown>,
 *   saveNextBoundaryLocator: () => Promise<void> | void,
 *   loadQuestContinuityController: () => Promise<any>
 * }} QuestSyncShellDependencies
 */

/**
 * Coordinates lazy Quest conflict presentation and deferred cloud Quest sync.
 *
 * @param {QuestSyncShellDependencies} deps
 */
export function createQuestSyncShell(deps) {
  const {
    elements,
    getRun,
    isRunFinished,
    getQuestProgress,
    setQuestProgress,
    setCurrentLevel,
    setCurrentLabyrinthNumber,
    setMustChooseLevel,
    clearActiveRunLocatorRef,
    clearActiveRunLocator,
    setCompletedQuestIdle,
    getDeferredCloudQuest,
    setDeferredCloudQuest,
    isFirstLightActiveOrPending,
    isDailyActiveOrRequested,
    isTerminalPresentationPending,
    isSyncSessionCurrent,
    hasActiveRun,
    togglePause,
    updateInterface,
    announce,
    showEvent,
    warnStorageSaveFailed,
    startFreshRun,
    saveNextBoundaryLocator,
    loadQuestContinuityController
  } = deps;

  /** @type {Promise<ReturnType<typeof import("../../player/quest-conflict-view.js").createQuestConflictView>> | null} */
  let questConflictViewPromise = null;
  let questConflictViewRetry = false;
  let resumeAfterQuestConflict = false;

  /**
   * @param {{ local: QuestProgress, cloud: { progress: QuestProgress, revision: number, updatedAt?: string } }} conflict
   * @param {{ authEpoch: number, ownerId: string | null } | null} [session]
   */
  function showQuestConflict(conflict, session = null) {
    if (isFirstLightActiveOrPending()) {
      return;
    }
    const trigger =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const pauseActiveRun = getRun().status === "active";
    resumeAfterQuestConflict ||= pauseActiveRun;
    if (pauseActiveRun) {
      togglePause();
    }
    if (elements.levelDialog.open) {
      elements.levelDialog.close();
    }
    const retrying = questConflictViewRetry;
    if (!questConflictViewPromise) {
      const viewModule = retrying
        ? import(
            // @ts-expect-error Vite treats the query as a distinct retry chunk.
            "../../player/quest-conflict-view.js?retry=1"
          )
        : import("../../player/quest-conflict-view.js");
      questConflictViewRetry = true;
      questConflictViewPromise = viewModule.then(({ createQuestConflictView }) =>
        createQuestConflictView({ onChoose: resolveQuestConflictChoice })
      );
    }
    const loading = questConflictViewPromise;
    void loading
      .then((questConflictView) => {
        if (
          session &&
          !isSyncSessionCurrent(session.authEpoch, session.ownerId)
        ) {
          if (resumeAfterQuestConflict && getRun().status === "paused") {
            togglePause();
          }
          resumeAfterQuestConflict = false;
          return;
        }
        return questConflictView.show(conflict, trigger);
      })
      .catch(() => {
        if (questConflictViewPromise === loading) {
          questConflictViewPromise = null;
        }
        if (resumeAfterQuestConflict && getRun().status === "paused") {
          togglePause();
        }
        resumeAfterQuestConflict = false;
        announce(
          retrying
            ? "Cloud Quest choice is unavailable. Reload to try again."
            : "Cloud Quest choice is unavailable. Your device Quest is safe."
        );
      });
  }

  /** @param {"local" | "cloud"} choice */
  function resolveQuestConflictChoice(choice) {
    void loadQuestContinuityController()
      .then((controller) => controller?.resolveConflict(choice) ?? false)
      .then((resolved) => {
        if (
          resolved &&
          resumeAfterQuestConflict &&
          getRun().status === "paused"
        ) {
          togglePause();
        }
        if (resolved) {
          resumeAfterQuestConflict = false;
        }
      })
      .catch(() => {
        // The choice failed to install, so the conflict stays open and the run
        // stays paused rather than stranding the Explorer on a dead dialog.
        announce("Cloud Quest choice is unavailable. Your device Quest is safe.");
      });
  }

  /**
   * @param {QuestProgress} progress
   * @param {boolean} [startRecoveredRun]
   */
  function installCloudQuestProgress(progress, startRecoveredRun = true) {
    const questSave = saveQuestProgress(progress);
    const saved = questSave.progress;
    setQuestProgress(saved);
    setCurrentLevel(getQuestLevel(saved.levelId));
    setCurrentLabyrinthNumber(saved.labyrinthNumber);
    setMustChooseLevel(false);

    if (!startRecoveredRun) {
      if (!questSave.saved) {
        warnStorageSaveFailed?.(questSave.reason, "Cloud Quest local copy");
      }
      return;
    }
    clearActiveRunLocatorRef();
    clearActiveRunLocator();
    if (elements.levelDialog.open) {
      elements.levelDialog.close();
    }
    if (saved.complete) {
      setCompletedQuestIdle(true);
      updateInterface();
      announce("Cloud Quest restored. Your Echo Atlas is complete.");
      showEvent("Cloud Quest restored. Start a New Quest when ready.");
      if (!questSave.saved) {
        warnStorageSaveFailed?.(questSave.reason, "Cloud Quest local copy");
      }
      return;
    }
    void startFreshRun().finally(() => {
      if (!questSave.saved) {
        warnStorageSaveFailed?.(questSave.reason, "Cloud Quest local copy");
      }
    });
  }

  /**
   * @param {QuestProgress} progress
   * @param {"cloud" | "merged"} source
   */
  function receiveCloudQuestProgress(progress, source) {
    const run = getRun();
    if (
      isDailyActiveOrRequested() ||
      isFirstLightActiveOrPending() ||
      isTerminalPresentationPending() ||
      (hasActiveRun() &&
        !isRunFinished() &&
        ["active", "paused", "challenge"].includes(run.status))
    ) {
      setDeferredCloudQuest({ progress, source });
      return;
    }
    if (isRunFinished() || run.status === "won" || run.status === "lost") {
      installCloudQuestProgress(progress, false);
      if (run.status === "won") {
        Promise.resolve(saveNextBoundaryLocator()).catch((error) => {
          console.error("Echo Maze could not save the next Run locator.", error);
        });
      }
      return;
    }
    installCloudQuestProgress(progress);
  }

  function applyDeferredCloudQuest() {
    const deferredRecord = getDeferredCloudQuest();
    if (!deferredRecord) {
      return;
    }
    const deferred = deferredRecord.progress;
    setDeferredCloudQuest(null);
    const localProgress = getQuestProgress();
    if (
      deferred.questId === localProgress.questId &&
      !isSameQuestIdentity(localProgress, deferred)
    ) {
      // Never merge two Learning Deck identities behind the Explorer's back.
      // The next sync reconciles this pair and opens the Quest conflict choice.
      announce(
        "Cloud Quest uses a different Learning Deck. Your device Quest is safe."
      );
      installCloudQuestProgress(localProgress, false);
      return;
    }
    installCloudQuestProgress(
      selectDeferredQuestProgress(localProgress, deferred),
      false
    );
  }

  return {
    showQuestConflict,
    resolveQuestConflictChoice,
    receiveCloudQuestProgress,
    applyDeferredCloudQuest
  };
}
