import { announceCopyResult } from "./copy-result.js";
import { elements } from "./elements.js";
import { errorStatus, formatTime } from "./helpers.js";
import {
  announce,
  lazyShellView,
  loadShellWithFeedback,
  openDialog,
  returnToQuest,
  setSimpleResultCard,
  updateInterface
} from "./hud.js";
import { playerController } from "./player.js";
import { readRequired, shellState } from "./state.js";

/**
 * @type {{
 *   togglePause: () => void,
 *   startRun: typeof import("./run-loop.js").startRun
 * }}
 */
const dailyHandlers = {
  togglePause: () => {},
  startRun: async () => false
};

/** @param {typeof dailyHandlers} handlers */
function bindDailyHandlers(handlers) {
  Object.assign(dailyHandlers, handlers);
}

const dailyQueryValue = new URL(window.location.href).searchParams.get("daily");
const rawDailyParam =
  dailyQueryValue && /^\d{4}-\d{2}-\d{2}$/.test(dailyQueryValue)
    ? dailyQueryValue
    : null;
/** @type {{ status: string, requestedDate: string | null }} */
shellState.dailyRequest = {
  status: rawDailyParam === null ? "none" : "pending",
  requestedDate: rawDailyParam
};

const createLoadedDailyShell = (
  /** @type {typeof import("./daily-shell.js")} */ {
    createDailyShell
  }
) =>
  createDailyShell({
    elements,
    playerController,
    lazyShellView,
    openDialog,
    togglePause: () => dailyHandlers.togglePause(),
    updateInterface,
    startRun: (locator, daily) => dailyHandlers.startRun(locator, daily),
    returnToQuest,
    announce,
    announceCopyResult,
    formatTime,
    errorStatus,
    setSimpleResultCard,
    getRun: () => readRequired("run"),
    getActiveDaily: () => shellState.activeDaily,
    getDailyRequest: () => shellState.dailyRequest,
    getRunActionLog: () => readRequired("runActionLog"),
    isRunActionLogOverflowed: () => shellState.runActionLogOverflowed
  });

const loadDailyShell = lazyShellView(
  () => import("./daily-shell.js").then(createLoadedDailyShell),
  () =>
    // @ts-expect-error Vite treats the query as a distinct retry chunk.
    import("./daily-shell.js?retry=1").then(createLoadedDailyShell),
  "Daily Shared Labyrinth"
);

/** @param {HTMLElement | null} [trigger] */
async function ensureDailyShell(trigger = null) {
  let shell = shellState.loadedDailyShell;
  if (!shell) {
    shell = await loadShellWithFeedback(
      trigger,
      loadDailyShell,
      "Daily Shared Labyrinth"
    );
    shellState.loadedDailyShell = shell ?? shellState.loadedDailyShell;
  }
  if (shell && shellState.dailyRequest.status === "pending" && rawDailyParam !== null) {
    shellState.dailyRequest = shell.resolveDailyRequest(rawDailyParam);
  }
  return shell;
}

export { bindDailyHandlers, ensureDailyShell, loadDailyShell, rawDailyParam };
