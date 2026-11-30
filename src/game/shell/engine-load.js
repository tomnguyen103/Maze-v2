import { loadEngineForRevision } from "../engine-handle.js";
import { elements } from "./elements.js";
import { announce } from "./hud.js";

const ENGINE_UNAVAILABLE = "The Run engine did not load. No Run started. Check your connection, then choose Retry.";

/**
 * Loads the Run engine before the first Run. When the load fails, the play
 * shell shows a retry notice and no Run starts. The Retry button loads the
 * engine again and calls `onRecovered` once it arrives.
 *
 * @param {string} revision Run ruleset revision of the first Run
 * @param {() => unknown} onRecovered
 * @returns {Promise<boolean>} true when the engine is loaded
 */
export async function ensureEngineOrShowNotice(revision, onRecovered) {
  try {
    await loadEngineForRevision(revision);
    return true;
  } catch {
    const { engineNotice, engineRetryButton } = elements;
    engineNotice.hidden = false;
    announce(ENGINE_UNAVAILABLE);
    engineRetryButton.disabled = false;
    engineRetryButton.onclick = async () => {
      engineRetryButton.disabled = true;
      try {
        await loadEngineForRevision(revision);
      } catch {
        announce(ENGINE_UNAVAILABLE);
        engineRetryButton.disabled = false;
        return;
      }
      engineNotice.hidden = true;
      await onRecovered();
    };
    return false;
  }
}
