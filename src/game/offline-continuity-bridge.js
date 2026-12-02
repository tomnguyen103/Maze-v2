import { clearOfflineAccountState } from "./offline-account-cleanup.js";

/** @typedef {Parameters<typeof import("./offline-continuity-runtime.js").createOfflineContinuityRuntime>[0]} RuntimeDependencies */
/** @typedef {ReturnType<typeof import("./offline-continuity-runtime.js").createOfflineContinuityRuntime>} OfflineContinuityRuntime */

/**
 * @param {RuntimeDependencies["playerController"]} playerController
 * @param {RuntimeDependencies["elements"]["challengeSource"]} challengeSource
 * @param {RuntimeDependencies["getActiveRunLocator"]} getActiveRunLocator
 * @param {RuntimeDependencies["getRun"]} getRun
 * @param {RuntimeDependencies["isFirstLight"]} isFirstLight
 * @param {RuntimeDependencies["isDaily"]} isDaily
 * @param {RuntimeDependencies["isOnline"]} isOnline
 * @param {RuntimeDependencies["announce"]} announce
 * @param {RuntimeDependencies["showEvent"]} showEvent
 * @param {RuntimeDependencies["updateInterface"]} updateInterface
 * @param {RuntimeDependencies["transition"]} transition
 * @param {RuntimeDependencies["closeCampfire"]} closeCampfire
 * @param {RuntimeDependencies["closeResult"]} closeResult
 * @param {RuntimeDependencies["loadChallengeQuestion"]} loadChallengeQuestion
 * @param {RuntimeDependencies["applyOfflineQuestion"]} applyOfflineQuestion
 * @param {RuntimeDependencies["focusCanvas"]} focusCanvas
 * @param {RuntimeDependencies["setActive"]} setActive
 * @param {() => void} clearActiveRun
 */
export function createOfflineContinuityBridge(
  playerController,
  challengeSource,
  getActiveRunLocator,
  getRun,
  isFirstLight,
  isDaily,
  isOnline,
  announce,
  showEvent,
  updateInterface,
  transition,
  closeCampfire,
  closeResult,
  loadChallengeQuestion,
  applyOfflineQuestion,
  focusCanvas,
  setActive,
  clearActiveRun
) {
  /** @param {string} id @returns {HTMLElement} */
  function requiredElement(id) {
    const element = document.getElementById(id);
    if (!element) {
      throw new Error(`Missing Offline Continuity element: ${id}`);
    }
    return element;
  }

  const elements = /** @type {RuntimeDependencies["elements"]} */ ({
    challengeSource,
    offlineContinuity: requiredElement("offline-continuity"),
    offlineContinuityLabel: requiredElement("offline-continuity-label"),
    offlineContinuityNote: requiredElement("offline-continuity-note"),
    offlineContinue: /** @type {HTMLButtonElement} */ (
      requiredElement("offline-continue")
    )
  });
  const dependencies = {
    elements,
    playerController,
    getActiveRunLocator,
    getRun,
    isFirstLight,
    isDaily,
    isOnline,
    announce,
    showEvent,
    updateInterface,
    transition,
    closeCampfire,
    closeResult,
    loadChallengeQuestion,
    applyOfflineQuestion,
    focusCanvas,
    setActive,
    clearActiveRun
  };
  function reportSignOutFailure() {
    const message =
      "Clear this site's data before another player uses this device.";
    announce(message);
    showEvent(message);
  }
  /** @type {Promise<OfflineContinuityRuntime> | null} */
  let runtimePromise = null;

  function loadRuntime() {
    runtimePromise ??= import("./offline-continuity-runtime.js")
      .then(({ createOfflineContinuityRuntime }) =>
        createOfflineContinuityRuntime(dependencies)
      )
      .catch((error) => {
        runtimePromise = null;
        throw error;
      });
    return runtimePromise;
  }

  /**
   * @template {keyof OfflineContinuityRuntime} K
   * @param {K} method
   * @returns {OfflineContinuityRuntime[K]}
   */
  const forward = (method) =>
    /** @type {OfflineContinuityRuntime[K]} */ (
      /** @param {unknown[]} args */
      (...args) =>
        loadRuntime().then((runtime) =>
          /** @type {Function} */ (runtime[method])(...args)
        )
    );

  const continueRun = forward("continueRun");
  elements.offlineContinue.onclick = () => {
    void continueRun().catch(() => {});
  };

  /** @returns {ReturnType<OfflineContinuityRuntime["signOut"]>} */
  function signOut() {
    return loadRuntime()
      .then((runtime) => runtime.signOut())
      .then((result) => {
        if (/** @type {{ ok?: boolean }} */ (result).ok !== true) {
          reportSignOutFailure();
        }
        return result;
      }, reportSignOutFailure)
      .finally(() => {
        runtimePromise = null;
      });
  }

  /** @param {Omit<Parameters<typeof clearOfflineAccountState>[0], "signOut">} deps */
  function clearState(deps) {
    return clearOfflineAccountState({
      ...deps,
      signOut: () => signOut()
    });
  }

  return {
    renderFromDevice: forward("renderFromDevice"),
    boot: forward("boot"),
    reconcile: forward("reconcile"),
    online: forward("online"),
    signOut,
    prepare: forward("prepare"),
    continueRun,
    recordTransition: forward("recordTransition"),
    selectQuestion: forward("selectQuestion"),
    loadQuestion: forward("loadQuestion"),
    cancelPreparation: forward("cancelPreparation"),
    setAccountScope: forward("setAccountScope"),
    clearState,
    startRun: forward("startRun"),
    startFirstLight: forward("startFirstLight"),
    /** @param {string | undefined} onlineRunId */
    terminal: (onlineRunId = undefined) =>
      loadRuntime().then((runtime) => runtime.terminal(onlineRunId))
  };
}
