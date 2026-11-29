import { CLASSIC_RULESET_REVISION } from "../run-ruleset.js";
import { resolveStorage } from "../storage-safe.js";
import { shellState } from "./state.js";

const SOUND_PREFERENCE_KEY = "echo-maze:sound-enabled:v1";

/**
 * Reads the persisted sound toggle preference without throwing on blocked storage.
 * @param {Storage | null} [storage]
 */
function readSoundPreference(storage) {
  const resolved = resolveStorage(storage);
  try {
    return resolved?.getItem(SOUND_PREFERENCE_KEY) === "true";
  } catch {
    return false;
  }
}

/**
 * Persists the Explorer's sound toggle preference without throwing on blocked storage.
 * @param {boolean} enabled
 * @param {Storage | null} [storage]
 */
function writeSoundPreference(enabled, storage) {
  const resolved = resolveStorage(storage);
  try {
    resolved?.setItem?.(SOUND_PREFERENCE_KEY, String(enabled));
  } catch {
    // Blocked or full storage leaves the session sound state intact.
  }
}

/** @typedef {"move" | "blocked" | "echo" | "pulse" | "bell" | "challenge" | "correct" | "wrong" | "won" | "lost" | "enabled" | "compass-echo" | "compass-gate" | "compass-warden"} AudioCue */

function loadAudio() {
  if (!shellState.audioPromise) {
    shellState.audioPromise = import("../audio.js").then(({ EchoAudio }) => {
      shellState.audio = new EchoAudio();
      shellState.audio.setAmbient(shellState.ambientRegionId, shellState.ambientActive);
      return shellState.audio;
    }).catch((error) => {
      shellState.audioPromise = null;
      throw error;
    });
  }
  return shellState.audioPromise;
}

/**
 * @param {string} regionId
 * @param {boolean} active
 */
function setAmbientAudio(regionId, active) {
  shellState.ambientRegionId = regionId;
  shellState.ambientActive = active;
  shellState.audio?.setAmbient(regionId, active);
}

/** @param {AudioCue} cue @param {{ pan?: number, detune?: number }} [voice] */
function playAudio(cue, voice) {
  shellState.audio?.play(cue, voice);
}

function loadRegionTheme() {
  if (!shellState.regionThemePromise) {
    const themeModule = shellState.regionThemeRetry
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      ? import("../region-theme.js?retry=1")
      : import("../region-theme.js");
    shellState.regionThemeRetry = true;
    shellState.regionThemePromise = themeModule
      .then(({ getRegionTheme }) => {
        shellState.regionThemeLookup = getRegionTheme;
        return getRegionTheme;
      })
      .catch(() => {
        shellState.regionThemePromise = null;
        return null;
      });
  }
  return shellState.regionThemePromise;
}

/** @param {string} atlasRegionId */
function currentRegionTheme(atlasRegionId) {
  return shellState.regionThemeLookup?.(atlasRegionId) ?? null;
}

function activeRegionTheme() {
  if (
    shellState.activeFirstLight ||
    shellState.activeDaily !== null ||
    shellState.run.ruleset.revision === CLASSIC_RULESET_REVISION
  ) {
    return null;
  }
  return currentRegionTheme(shellState.run.ruleset.atlasRegionId);
}

/** @param {string} type */
function playEventSound(type) {
  const cues = /** @type {Partial<Record<string, AudioCue>>} */ ({
    moved: "move",
    blocked: "blocked",
    "gate-locked": "blocked",
    "gate-warden-challenge": "challenge",
    "gate-warden-defeated": "correct",
    "echo-collected": "echo",
    pulse: "pulse",
    "signal-bell-rung": "bell",
    "challenge-started": "challenge",
    "question-skipped-free": "pulse",
    "question-skipped-paid": "wrong",
    "wrong-answer": "wrong",
    "warden-defeated": "correct",
    escaped: "won",
    defeated: "lost"
  });
  const cue = cues[type];
  if (cue) {
    playAudio(cue);
  }
}

export {
  activeRegionTheme,
  currentRegionTheme,
  loadAudio,
  loadRegionTheme,
  playAudio,
  playEventSound,
  readSoundPreference,
  setAmbientAudio,
  writeSoundPreference
};
