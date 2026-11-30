import { loadEngineForRevision } from "../engine-handle.js";
import { SUCCESSOR_BY_REVISION } from "../engine-gen2/successor-revisions.js";
import { newRunRuleset } from "../run-ruleset.js";
import { elements } from "./elements.js";
import { announce } from "./hud.js";

const ENGINE_UNAVAILABLE = "The Run engine did not load. No Run started. Check your connection, then choose Retry.";

/**
 * Loads the Run engine before the first Run. When the load fails, the play
 * shell shows a retry notice and no Run starts. The Retry button reloads the
 * page, because a browser keeps a failed module URL failed until a reload.
 *
 * @param {string} revision Run ruleset revision of the first Run
 * @param {() => void} [reload]
 * @returns {Promise<boolean>} true when the engine is loaded
 */
export async function ensureEngineOrShowNotice(revision, reload = () => globalThis.location.reload()) {
  try {
    await loadEngineForRevision(revision);
    return true;
  } catch (error) {
    console.error("Echo Maze engine failed to load.", error);
    const { engineNotice, engineRetryButton } = elements;
    engineNotice.hidden = false;
    announce(ENGINE_UNAVAILABLE);
    engineRetryButton.disabled = false;
    engineRetryButton.onclick = () => {
      engineRetryButton.disabled = true;
      reload();
    };
    return false;
  }
}

/**
 * Loads the engine of the revision that a new Run of this Labyrinth starts on.
 * A caller passes the returned ruleset to `createFreshLocator`, which builds a Run.
 *
 * @param {number} labyrinthNumber
 * @returns {Promise<ReturnType<typeof newRunRuleset> | null>} the selected ruleset, or null when the engine did not load
 */
export async function ensureNewRunEngine(labyrinthNumber) {
  const ruleset = newRunRuleset(labyrinthNumber, SUCCESSOR_BY_REVISION);
  return (await ensureEngineOrShowNotice(ruleset.revision)) ? ruleset : null;
}
