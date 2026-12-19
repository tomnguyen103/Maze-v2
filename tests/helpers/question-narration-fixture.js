import { vi } from "vitest";
import { createQuestionNarration } from "../../src/learning/question-narration.js";

/** @param {string} name @param {string} lang @param {boolean} localService */
export function fakeVoice(name, lang, localService) {
  return { name, lang, localService, voiceURI: `uri:${name}` };
}

/** @param {{ voices?: ReturnType<typeof fakeVoice>[] }} [options] */
export function fakeSynthesis({ voices = [] } = {}) {
  /** @type {Record<string, unknown>[]} */
  const spoken = [];
  return {
    voices,
    spoken,
    getVoices: () => voices,
    /** @param {Record<string, unknown>} utterance */
    speak: (utterance) => {
      spoken.push(utterance);
    },
    cancel: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    addEventListener: vi.fn()
  };
}

export function fakeStorage() {
  /** @type {Map<string, string>} */
  const map = new Map();
  return {
    /** @param {string} key */
    getItem: (key) => map.get(key) ?? null,
    /** @param {string} key @param {string} value */
    setItem: (key, value) => void map.set(key, String(value)),
    /** @param {string} key */
    removeItem: (key) => void map.delete(key)
  };
}

/** @param {string} text */
export function utteranceFactory(text) {
  return { text, rate: 1, voice: null, lang: "" };
}

export function mountChallengeDom() {
  document.body.innerHTML = `
    <dialog id="challenge-dialog" open>
      <p id="challenge-notice" hidden></p>
      <p id="challenge-question">What is 4 + 3?</p>
      <div class="challenge-support"></div>
      <p id="question-hint" hidden>Count up from four.</p>
      <div id="challenge-choices">
        <button class="challenge-choice">6</button>
        <button class="challenge-choice">7</button>
      </div>
      <p id="challenge-feedback"></p>
    </dialog>
    <dialog id="practice-dialog">
      <p id="practice-question"></p>
      <div class="practice-support"></div>
      <p id="practice-hint" hidden></p>
      <div id="practice-choices"></div>
      <p id="practice-feedback"></p>
    </dialog>
    <aside id="echo-lens" hidden>
      <div id="echo-lens-content"></div>
    </aside>
  `;
}

/** @param {Record<string, unknown>} [overrides] */
export function narration(overrides = {}) {
  const synthesis = fakeSynthesis({
    voices: [
      fakeVoice("Remote English", "en-US", false),
      fakeVoice("Local English", "en-US", true)
    ]
  });
  const storage = fakeStorage();
  const controller = createQuestionNarration({
    synthesis,
    utteranceFactory,
    storage,
    getPace: () => "standard",
    ...overrides
  });
  return { synthesis, storage, controller };
}
