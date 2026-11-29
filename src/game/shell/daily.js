import { shellState } from "./state.js";

/** @typedef {ReturnType<typeof import("./daily-shell.js").createDailyShell>} DailyShell */

/**
 * @type {{
 *   loadDailyShell: () => Promise<DailyShell | null>,
 *   loadShellWithFeedback: <T>(trigger: HTMLElement | null, load: () => Promise<T | null>, label: string) => Promise<T | null>
 * }}
 */
const dailyDeps = {
  loadDailyShell: async () => null,
  loadShellWithFeedback: async (_trigger, load) => load()
};

/** @param {typeof dailyDeps} deps */
function bindDailyDeps(deps) {
  Object.assign(dailyDeps, deps);
}

const rawDailyParam = new URL(window.location.href).searchParams.get("daily");
/** @type {{ status: string, requestedDate: string | null }} */
shellState.dailyRequest = {
  status: rawDailyParam === null ? "none" : "pending",
  requestedDate: rawDailyParam
};

/** @param {HTMLElement | null} [trigger] */
async function ensureDailyShell(trigger = null) {
  let shell = shellState.loadedDailyShell;
  if (!shell) {
    shell = await dailyDeps.loadShellWithFeedback(
      trigger,
      () => dailyDeps.loadDailyShell(),
      "Daily Shared Labyrinth"
    );
    shellState.loadedDailyShell = shell ?? shellState.loadedDailyShell;
  }
  if (shell && shellState.dailyRequest.status === "pending" && rawDailyParam !== null) {
    shellState.dailyRequest = shell.resolveDailyRequest(rawDailyParam);
  }
  return shell;
}

export { bindDailyDeps, ensureDailyShell, rawDailyParam };
