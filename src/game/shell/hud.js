import { getDifficultyBand, QUEST_LABYRINTH_COUNT } from "../../questions/quest-levels.js";
import { ENGINE_GENERATION_BY_REVISION } from "../engine-handle.js";
import { announceInto } from "../live-announcer.js";
import { getQuestContentPackLabel } from "../quest-content.js";
import { summarizeWardenMode } from "../warden-mode.js";
import { activeRegionTheme, setAmbientAudio } from "./audio.js";
import { canvas, elements, renderer } from "./elements.js";
import {
  formatRunRulesetLabel,
  formatShellEventMessage,
  formatTime,
  runEventMessage,
  wardenModeLabel
} from "./helpers.js";
import { currentLearningDeckOption, playerController } from "./player.js";
import { shellState } from "./state.js";

/**
 * @param {string} name
 * @param {boolean} [retrying]
 * @param {string} [note]
 */
function formatShellUnavailable(name, retrying = false, note = "") {
  return `${name} is unavailable. ${
    retrying ? "Reload to try again." : `Try again${note}.`
  }`;
}

/**
 * One cached import per shell view. A failed import resets the promise,
 * announces a notice once, and the next call imports the `?retry=1` chunk.
 * A call that joins a pending import stays silent.
 * @template T
 * @param {() => Promise<T>} first
 * @param {() => Promise<T>} retry
 * @param {string} name
 * @param {(retrying: boolean) => void} [onFail] replaces the notice when the caller shows its own
 * @returns {(noteOrOptions?: string | { label?: string, onFail?: (retrying: boolean) => void }) => Promise<T | null>} note: text after "Try again"
 */
function lazyShellView(first, retry, name, onFail) {
  /** @type {Promise<T> | null} */
  let promise = null;
  let retried = false;
  return async (noteOrOptions = "") => {
    const options =
      typeof noteOrOptions === "string"
        ? { note: noteOrOptions }
        : { note: "", ...noteOrOptions };
    // Only the call that starts the import can announce its failure.
    const retrying = !promise && retried;
    promise ??= retrying ? retry() : first();
    retried = true;
    const loading = promise;
    try {
      return await loading;
    } catch {
      if (promise === loading) {
        promise = null;
        if (onFail) {
          onFail(retrying);
        } else {
          announce(
            formatShellUnavailable(options.label || name, retrying, options.note)
          );
          options.onFail?.(retrying);
        }
      }
      return null;
    }
  };
}

/**
 * Loads one lazy shell view while marking the trigger busy and showing feedback.
 *
 * @template T
 * @param {HTMLElement | null} trigger
 * @param {(options?: { label?: string, note?: string, onFail?: (retrying: boolean) => void }) => Promise<T | null>} load
 * @param {string} label
 * @param {string} [note]
 * @returns {Promise<T | null>}
 */
async function loadShellWithFeedback(trigger, load, label, note = "") {
  trigger?.setAttribute("aria-busy", "true");
  showEvent(`Loading ${label}…`);
  let failedHere = false;
  let retrying = false;
  try {
    const shell = await load({
      label,
      note,
      onFail: (wasRetrying) => {
        failedHere = true;
        retrying = wasRetrying;
      }
    });
    if (!shell && failedHere) {
      showEvent(formatShellUnavailable(label, retrying, note));
    }
    return shell;
  } finally {
    trigger?.removeAttribute("aria-busy");
  }
}

/**
 * @param {"quota" | "storage" | "invalid" | undefined} reason
 * @param {string} [subject]
 */
function formatStorageSaveWarning(reason, subject = "Device progress") {
  return reason === "quota"
    ? `${subject} could not be saved because browser storage is full.`
    : `${subject} could not be saved to this browser's storage.`;
}

/**
 * @param {"quota" | "storage" | "invalid" | undefined} reason
 * @param {string} [subject]
 */
function warnStorageSaveFailed(reason, subject) {
  const message = formatStorageSaveWarning(reason, subject);
  announce(message);
  showEvent(message);
}

function returnToQuest() {
  window.location.assign("/play");
}

/**
 * @param {"local" | "syncing" | "saved" | "offline" | "conflict"} status
 */
function renderQuestSyncStatus(status) {
  if (shellState.activeFirstLight) {
    elements.questSyncStatus.dataset.state = "local";
    elements.questSyncStatus.textContent = "Practice only";
    return;
  }
  const copy = {
    local: "Device save",
    syncing: "Saving to account…",
    saved: "Account save",
    offline: "Offline · Device save",
    conflict: "Choose a Quest"
  };
  elements.questSyncStatus.dataset.state = status;
  elements.questSyncStatus.textContent = copy[status];
}

function updateInterface() {
  const regionTheme = activeRegionTheme();
  document.body.dataset.regionTheme = regionTheme?.id ?? "";
  setAmbientAudio(
    shellState.run.ruleset.atlasRegionId,
    !shellState.activeFirstLight && shellState.run.status === "active" && !document.hidden
  );
  renderer.render(shellState.run);
  canvas.setAttribute(
    "aria-label",
    shellState.activeFirstLight
      ? "First Light maze. Use arrow keys, WASD, or the touch movement controls to move."
      : shellState.run.signalBells.length > 0
        ? `Interactive maze with ${
          shellState.run.signalBells.filter((bell) => !bell.spent).length
        } unspent visible Signal Bells. ${
          ENGINE_GENERATION_BY_REVISION[shellState.run.ruleset.revision] === 2
            ? "Ring Bell appears while an unspent Bell is in sight, rings the nearest one, ends the Pulse, and Lures revealed ordinary Wardens for the next Warden step."
            : "Ring Bell appears only while adjacent and Lures revealed ordinary Wardens for one action."
        } Hidden and Gate Wardens are unaffected. Use arrow keys or WASD to move.`
      : shellState.run.tideDoors.length > 0
        ? `Interactive maze with visible Tide Doors currently ${
          shellState.run.tideDoors[0]?.open ? "open" : "sealed"
        }. Explorer and Wardens share this phase for the action; each successful Move or Pulse changes the next phase. Tide Doors remain visible through Fog. Use arrow keys or WASD to move. Press Q or Space to use Pulse.`
      : shellState.run.echoBridges.length > 0
        ? `Interactive maze with matching numbered Echo and Echo Bridge marks. ${
          shellState.run.echoBridges
            .map((bridge) =>
              `Pair ${bridge.echoIndex + 1} ${
                bridge.open ? "open" : "sealed"
              }`
            )
            .join(", ")
        }. Each Bridge is visible through Fog and works for Explorer and Warden. Use arrow keys or WASD to move. Press Q or Space to use Pulse.`
      : shellState.run.windways.length > 0
        ? "Interactive maze with directional Windway source and destination marks. Use arrow keys or WASD to move. Press Q or Space to use Pulse."
        : "Interactive maze. Use arrow keys or WASD to move. Press Q or Space to use Pulse."
  );
  const collected = shellState.run.echoes.filter((echo) => echo.collected).length;
  const difficultyBand = getDifficultyBand(shellState.currentLabyrinthNumber);
  if (shellState.activeDaily || shellState.activeFirstLight) {
    elements.questLevelName.textContent = shellState.activeDaily
      ? `Daily · ${shellState.activeDaily.date} UTC`
      : "First Light";
  } else {
    // The Quest Level prefix is the part narrow screens drop. Keeping it in
    // its own element hides it visually there while the announced name stays
    // the whole Quest identity.
    const questLevelPrefix = document.createElement("span");
    questLevelPrefix.dataset.questLabelPrefix = "";
    questLevelPrefix.textContent = `Quest Level ${shellState.currentLevel.number} · `;
    const contentPackLabel = getQuestContentPackLabel(shellState.questProgress.questId);
    elements.questLevelName.replaceChildren(
      questLevelPrefix,
      document.createTextNode(
        `${contentPackLabel}${shellState.currentLevel.name} · ${currentLearningDeckOption().label}`
      )
    );
  }
  elements.questStage.textContent = shellState.activeDaily
    ? `${shellState.currentLevel.name} · Labyrinth ${shellState.currentLabyrinthNumber} · ${difficultyBand.label}`
    : shellState.activeFirstLight
      ? "One Echo · One Warden · One Gate"
      : `Labyrinth ${shellState.currentLabyrinthNumber} of ${QUEST_LABYRINTH_COUNT} · ${formatRunRulesetLabel(shellState.run.ruleset, shellState.currentLabyrinthNumber)}`;
  elements.questHeadline.textContent = shellState.activeDaily
    ? `Today’s shared Labyrinth: find ${shellState.run.echoes.length} Echoes and outsmart ${shellState.run.config.wardenCount} ${shellState.run.config.wardenCount === 1 ? "Warden" : "Wardens"}.`
    : shellState.activeFirstLight
      ? "First Light: recover one Echo, outsmart one Warden, and reach the Gate."
      : `Labyrinth ${shellState.currentLabyrinthNumber}: find ${shellState.run.echoes.length} Echoes and outsmart ${shellState.run.config.wardenCount} ${shellState.run.config.wardenCount === 1 ? "Warden" : "Wardens"}.`;
  elements.seedValue.textContent = shellState.run.seed;
  elements.seedCopyHint.textContent = shellState.activeDaily
    ? "Copy Daily Link"
    : shellState.activeFirstLight
      ? "Practice seed"
      : "Copy Echo Postcard";
  elements.seedCopy.disabled = shellState.activeFirstLight;
  elements.time.textContent = formatTime(shellState.run.elapsedMs);
  elements.moves.textContent = String(shellState.run.moves).padStart(3, "0");
  elements.echoCount.textContent = `${collected} / ${shellState.run.echoes.length}`;
  elements.vitalityCount.textContent =
    `${shellState.run.explorer.vitality} / ${shellState.run.explorer.maxVitality}`;
  elements.pulseCount.textContent = String(shellState.run.pulses);
  playerController.updateScore(shellState.activeFirstLight ? 0 : shellState.run.score);
  elements.pulse.disabled =
    shellState.run.pulses === 0 || shellState.run.status !== "active" || shellState.run.pulseExpiresAt !== null;
  const run = /** @type {typeof shellState.run & { inSight?: string[] }} */ (shellState.run);
  // Gen2 (ADR 0072, A-21) rings the nearest unspent Bell in sight; gen1 rings an adjacent Bell.
  const ringableBell = run.signalBells.find((bell) =>
    !bell.spent &&
    (ENGINE_GENERATION_BY_REVISION[run.ruleset.revision] === 2
      ? (run.inSight ?? []).includes(`${bell.row},${bell.col}`)
      : Math.abs(bell.row - run.explorer.row) + Math.abs(bell.col - run.explorer.col) === 1)
  );
  elements.bell.hidden = !ringableBell;
  elements.bell.disabled = shellState.run.status !== "active";
  elements.dailyButton.disabled =
    shellState.terminalPresentationPending || shellState.run.status === "challenge" || shellState.activeFirstLight;
  elements.atlasButton.disabled =
    shellState.terminalPresentationPending ||
    shellState.run.status === "challenge" ||
    shellState.activeDaily !== null ||
    shellState.activeFirstLight;
  elements.journalButton.disabled =
    shellState.terminalPresentationPending || shellState.run.status === "challenge" || shellState.activeFirstLight;
  elements.recordsButton.disabled =
    shellState.terminalPresentationPending ||
    shellState.run.status === "challenge" ||
    shellState.activeDaily !== null ||
    shellState.activeFirstLight;
  elements.settingsButton.disabled =
    shellState.terminalPresentationPending || shellState.run.status === "challenge";
  elements.newRun.disabled = shellState.terminalPresentationPending;
  elements.newRun.textContent = shellState.activeDaily
    ? "Return to Quest"
    : shellState.activeFirstLight
      ? "Choose Quest"
      : "New Quest";
  const isTerminal =
    shellState.run.status === "won" || shellState.run.status === "lost";
  const isRetrySummary =
    shellState.runFinished &&
    !shellState.terminalOutcomeRemoved &&
    !elements.resultDialog.open;
  const isChallengeClosed =
    shellState.run.status === "challenge" && !elements.challengeDialog.open;
  elements.pause.textContent = shellState.completedQuestIdle
    ? "Quest complete"
    : isRetrySummary
      ? "Retry summary"
      : isChallengeClosed
        ? "Retry challenge"
        : shellState.run.status === "paused"
          ? "Resume"
          : "Pause";
  elements.pause.disabled =
    (shellState.run.status === "challenge" && !isChallengeClosed) ||
    shellState.completedQuestIdle ||
    shellState.modalLoadCount > 0 ||
    (isTerminal && !isRetrySummary);
  elements.pause.setAttribute("aria-pressed", String(shellState.run.status === "paused"));
  elements.runState.textContent = shellState.completedQuestIdle
    ? "Quest complete"
    : {
        active: shellState.run.gate.open
          ? shellState.run.gate.sealed
            ? "Gate sealed"
            : "Gate open"
          : "Exploring",
        paused: "Paused",
        challenge: "Brain battle",
        won: "Escaped",
        lost: "Light lost"
      }[shellState.run.status];
  const wardenMode = summarizeWardenMode(shellState.run);
  elements.wardenState.textContent = wardenModeLabel(wardenMode);
  elements.wardenReadout.dataset.mode = wardenMode;
  elements.wardenGuild.textContent = regionTheme
    ? `${regionTheme.wardenGuild} · ${regionTheme.ambientLabel} is optional.`
    : "Universal Warden marks";
  elements.echoBridgeLegend.hidden = shellState.run.echoBridges.length === 0;
  elements.tideDoorLegend.hidden = shellState.run.tideDoors.length === 0;
  elements.signalBellLegend.hidden = shellState.run.signalBells.length === 0;
  elements.windwayLegend.hidden = shellState.run.windways.length === 0;
  // Only a generation 2 Run (inSight) draws the Remembered tile and the Warden telegraph.
  elements.rememberedLegend.hidden = elements.telegraphLegend.hidden = !(/** @type {{ inSight?: string[] }} */ (shellState.run).inSight);
  elements.fieldNote.textContent = formatShellEventMessage(
    runEventMessage(shellState.run),
    shellState.activeFirstLight
  );
  renderPips(elements.echoMeter, shellState.run.echoes.length, collected, "echo-pip");
  renderPips(
    elements.vitalityMeter,
    shellState.run.explorer.maxVitality,
    shellState.run.explorer.vitality,
    "vitality-pip"
  );
  if (shellState.activeFirstLight) {
    elements.best.textContent =
      "First Light saves no scores, records, Atlas marks, Journal notes, or Quest progress.";
    renderQuestSyncStatus("local");
  } else if (shellState.activeDaily) {
    const dailyRecord = shellState.loadedDailyShell?.loadDailyRecord(shellState.activeDaily.date);
    elements.best.textContent = dailyRecord?.completed
      ? playerController.hasAuthenticatedUser()
        ? `Daily best on this device ${formatTime(dailyRecord.bestElapsedMs ?? 0)} / ${dailyRecord.bestMoves} moves`
        : `Daily Personal Best ${formatTime(dailyRecord.bestElapsedMs ?? 0)} / ${dailyRecord.bestMoves} moves / stored on this device`
      : "Today’s Daily has no escape yet. Your Quest and Run Records stay unchanged.";
  } else {
    elements.best.textContent = shellState.bestEscapeRecord
      ? `Best ${formatTime(shellState.bestEscapeRecord.elapsedMs)} / ${shellState.bestEscapeRecord.moves} moves / ${shellState.bestEscapeRecord.seed}`
      : shellState.runRecords.length > 0
        ? `${shellState.runRecords.length} ${shellState.runRecords.length === 1 ? "attempt" : "attempts"} saved. First escape sets the pace.`
        : "No finished run yet. Escape or defeat saves an attempt.";
  }
  renderStory();
}

/**
 * First Light and Daily results: Gate or defeat art, Echoes cell, no Play This Seed.
 * @param {boolean} won
 */
function setSimpleResultCard(won) {
  shellState.runResultState = won ? "gate" : "defeat";
  elements.resultDialog.dataset.resultState = shellState.runResultState;
  const collected = shellState.run.echoes.filter((echo) => echo.collected).length;
  elements.resultEchoes.textContent = `${collected} of ${shellState.run.echoes.length}`;
  clearPlaySeed();
}

function clearPlaySeed() {
  shellState.playSeedTarget = null;
  elements.resultPlaySeed.hidden = true;
}

/** Access and demo gates show no end-card art. */
function clearResultCard() {
  delete elements.resultDialog.dataset.resultState;
  clearPlaySeed();
}

/** @param {HTMLElement} container @param {number} total @param {number} filled @param {string} className */
function renderPips(container, total, filled, className) {
  container.replaceChildren(
    ...Array.from({ length: total }, (_, index) => {
      const pip = document.createElement("span");
      pip.className = `${className}${index < filled ? " is-filled" : " is-empty"}`;
      return pip;
    })
  );
}

/** @param {string} message @param {string} kind */
function addStory(message, kind) {
  shellState.storyEntries = [...shellState.storyEntries, { message, kind }].slice(-4);
}

function renderStory() {
  const wasAtEnd =
    elements.storyLog.scrollTop + elements.storyLog.clientHeight >=
    elements.storyLog.scrollHeight - 1;
  elements.storyLog.replaceChildren(
    ...shellState.storyEntries.map((entry) => {
      const item = document.createElement("li");
      item.dataset.kind = entry.kind;
      item.textContent = entry.message;
      return item;
    })
  );
  if (wasAtEnd) {
    elements.storyLog.scrollTop = elements.storyLog.scrollHeight;
  }
}

/** @param {string} message */
function showEvent(message) {
  window.clearTimeout(shellState.eventTimer);
  elements.eventRibbon.textContent = message;
  elements.eventRibbon.classList.add("is-visible");
  shellState.eventTimer = window.setTimeout(() => {
    elements.eventRibbon.classList.remove("is-visible");
  }, 2800);
}

/** @param {HTMLDialogElement} dialog */
function openDialog(dialog) {
  if (!dialog.open) {
    dialog.showModal();
  }
}

/** @param {HTMLDialogElement[]} dialogs */
function closeDialogs(...dialogs) {
  for (const dialog of dialogs) {
    if (dialog.open) {
      dialog.close();
    }
  }
}

/** @param {string} message */
function announce(message) {
  announceInto(elements.liveRegion, message);
}

export {
  addStory,
  announce,
  clearPlaySeed,
  clearResultCard,
  closeDialogs,
  formatStorageSaveWarning,
  lazyShellView,
  loadShellWithFeedback,
  openDialog,
  renderPips,
  renderQuestSyncStatus,
  renderStory,
  returnToQuest,
  setSimpleResultCard,
  showEvent,
  updateInterface,
  warnStorageSaveFailed
};
