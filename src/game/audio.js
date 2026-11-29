/**
 * Small opt-in Web Audio soundscape. No audio context exists before the user
 * explicitly enables sound.
 */
/** @type {Readonly<Record<string, number>>} */
const AMBIENT_FREQUENCIES = Object.freeze({
  foundation: 82,
  developing: 110,
  capable: 147,
  advanced: 196,
  mastery: 247
});

/**
 * Resolves the browser Web Audio constructor, including Safari's prefixed fallback.
 * @returns {typeof AudioContext | null}
 */
function resolveAudioContextConstructor() {
  const ctor =
    globalThis.AudioContext ??
    /** @type {{ webkitAudioContext?: typeof AudioContext }} */ (globalThis)
      .webkitAudioContext;
  return typeof ctor === "function" ? ctor : null;
}

export class EchoAudio {
  /** @type {AudioContext | null} */
  #context = null;
  #enabled = false;
  #desiredEnabled = false;
  #available = true;
  /** @type {Promise<boolean> | null} */
  #activeTransition = null;
  /** @type {{ playConfirmation: boolean } | null} */
  #queuedTransition = null;
  /** @type {Promise<boolean> | null} */
  #toggleInFlight = null;
  /** @type {OscillatorNode | null} */
  #ambientOscillator = null;
  /** @type {GainNode | null} */
  #ambientGain = null;
  #ambientRegionId = "";
  #ambientActive = false;

  get enabled() {
    return this.#enabled;
  }

  get available() {
    return this.#available;
  }

  toggle() {
    if (this.#toggleInFlight) {
      return this.#toggleInFlight;
    }
    const target = !this.#desiredEnabled;
    const pending = this.#runTransition(target, target);
    const wrapped = pending.finally(() => {
      if (this.#toggleInFlight === wrapped) {
        this.#toggleInFlight = null;
      }
    });
    this.#toggleInFlight = wrapped;
    return wrapped;
  }

  /** @param {boolean} [playConfirmation] */
  enable(playConfirmation = false) {
    return this.#runTransition(true, playConfirmation);
  }

  disable() {
    this.#toggleInFlight = null;
    return this.#runTransition(false, false);
  }

  /**
   * Serializes state transitions against `#desiredEnabled` so a mute click cancels
   * a pending boot unlock before `#enabled` flips to true.
   * @param {boolean} targetEnabled
   * @param {boolean} playConfirmation
   */
  #runTransition(targetEnabled, playConfirmation) {
    this.#desiredEnabled = targetEnabled;
    if (this.#activeTransition) {
      this.#queuedTransition = { playConfirmation };
      return this.#activeTransition;
    }
    const run = this.#drainTransitions(playConfirmation).finally(() => {
      if (this.#activeTransition === run) {
        this.#activeTransition = null;
      }
    });
    this.#activeTransition = run;
    return run;
  }

  /** @param {boolean} firstPlayConfirmation */
  async #drainTransitions(firstPlayConfirmation) {
    let playConfirmation = firstPlayConfirmation;
    while (true) {
      const target = this.#desiredEnabled;
      this.#queuedTransition = null;
      const result = await this.#setEnabled(target, playConfirmation && target);
      const queued = this.#readQueuedTransition();
      if (!queued && target === this.#desiredEnabled) {
        this.#activeTransition = null;
        return result;
      }
      playConfirmation = Boolean(queued?.playConfirmation);
    }
  }

  #readQueuedTransition() {
    return this.#queuedTransition;
  }

  /** @param {boolean} hadAmbient */
  async #suspendAfterFade(hadAmbient) {
    if (hadAmbient) {
      await new Promise((resolve) => setTimeout(resolve, 45));
    }
    if (this.#desiredEnabled) {
      return;
    }
    try {
      await this.#context?.suspend?.();
    } catch {
      // Ignore suspend errors when audio hardware is already inactive.
    }
  }

  /**
   * @param {boolean} nextEnabled
   * @param {boolean} playConfirmation
   */
  async #setEnabled(nextEnabled, playConfirmation) {
    if (!nextEnabled) {
      this.#enabled = false;
      const hadAmbient = this.#stopAmbient();
      await this.#suspendAfterFade(hadAmbient);
      return false;
    }
    if (!this.#context) {
      const AudioCtor = resolveAudioContextConstructor();
      if (!AudioCtor) {
        this.#available = false;
        this.#desiredEnabled = false;
        return false;
      }
      try {
        this.#context = new AudioCtor();
      } catch {
        this.#available = false;
        this.#desiredEnabled = false;
        return false;
      }
    }
    this.#available = true;
    if (this.#context.state === "suspended") {
      try {
        await this.#context.resume?.();
      } catch {
        this.#desiredEnabled = false;
        return false;
      }
    }
    if (!this.#desiredEnabled) {
      this.#enabled = false;
      const hadAmbient = this.#stopAmbient();
      await this.#suspendAfterFade(hadAmbient);
      return false;
    }
    this.#enabled = true;
    if (playConfirmation) {
      this.play("enabled");
    }
    this.#syncAmbient();
    return true;
  }

  /** @param {string} regionId @param {boolean} active */
  setAmbient(regionId, active) {
    const changed = this.#ambientRegionId !== regionId;
    this.#ambientRegionId = regionId;
    this.#ambientActive = active;
    if (changed) {
      this.#stopAmbient();
    }
    this.#syncAmbient();
  }

  /**
   * @param {"move" | "blocked" | "echo" | "pulse" | "bell" | "challenge" | "correct" | "wrong" | "won" | "lost" | "enabled" | "compass-echo" | "compass-gate" | "compass-warden"} cue
   * @param {{ pan?: number, detune?: number }} [voice]
   */
  play(cue, voice) {
    if (!this.#enabled || !this.#context) {
      return;
    }
    if (this.#context.state === "suspended") {
      void Promise.resolve(this.#context.resume?.()).catch(() => {});
    }

    /** @type {Record<typeof cue, [number, number, OscillatorType]>} */
    const palette = {
      move: [130, 0.035, "sine"],
      blocked: [78, 0.07, "square"],
      echo: [440, 0.24, "sine"],
      pulse: [220, 0.34, "sine"],
      bell: [494, 0.4, "sine"],
      challenge: [185, 0.22, "triangle"],
      correct: [610, 0.3, "sine"],
      wrong: [96, 0.2, "sawtooth"],
      won: [520, 0.45, "triangle"],
      lost: [62, 0.5, "sawtooth"],
      enabled: [330, 0.16, "sine"],
      "compass-echo": [440, 0.12, "sine"],
      "compass-gate": [520, 0.12, "triangle"],
      "compass-warden": [110, 0.12, "square"]
    };
    const [frequency, duration, wave] = palette[cue];
    const now = this.#context.currentTime;
    const oscillator = this.#context.createOscillator();
    const gain = this.#context.createGain();

    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(frequency, now);
    if (
      cue === "echo" ||
      cue === "bell" ||
      cue === "correct" ||
      cue === "won"
    ) {
      oscillator.frequency.exponentialRampToValueAtTime(frequency * 1.5, now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(gain);
    if (voice && this.#context.createStereoPanner) {
      const panner = this.#context.createStereoPanner();
      panner.pan.setValueAtTime(voice.pan ?? 0, now);
      gain.connect(panner);
      panner.connect(this.#context.destination);
    } else {
      gain.connect(this.#context.destination);
    }
    if (voice) {
      oscillator.detune.setValueAtTime(voice.detune ?? 0, now);
    }
    oscillator.start(now);
    oscillator.stop(now + duration + 0.03);
  }

  #syncAmbient() {
    const ambientFrequency = AMBIENT_FREQUENCIES[this.#ambientRegionId];
    if (
      !this.#enabled ||
      !this.#context ||
      !this.#ambientActive ||
      !ambientFrequency
    ) {
      this.#stopAmbient();
      return;
    }
    if (this.#ambientOscillator) {
      return;
    }
    const oscillator = this.#context.createOscillator();
    const gain = this.#context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(
      ambientFrequency,
      this.#context.currentTime
    );
    gain.gain.setValueAtTime(0.012, this.#context.currentTime);
    oscillator.connect(gain);
    gain.connect(this.#context.destination);
    oscillator.start();
    this.#ambientOscillator = oscillator;
    this.#ambientGain = gain;
  }

  /** @returns {boolean} True when an active ambient layer was faded out. */
  #stopAmbient() {
    const oscillator = this.#ambientOscillator;
    const gain = this.#ambientGain;
    this.#ambientOscillator = null;
    this.#ambientGain = null;
    if (!oscillator && !gain) {
      return false;
    }
    const now = this.#context?.currentTime ?? 0;
    const stopAt = now + 0.04;
    try {
      if (gain && this.#context) {
        gain.gain.setValueAtTime(
          Math.max(gain.gain.value ?? 0.012, 0.0001),
          now
        );
        gain.gain.exponentialRampToValueAtTime(0.0001, stopAt);
      }
      oscillator?.stop(stopAt);
    } catch {
      try {
        oscillator?.stop();
      } catch {
        // A stopped oscillator cannot be restarted; cleanup is still complete.
      }
    }
    if (oscillator) {
      oscillator.onended = () => {
        oscillator.disconnect();
        gain?.disconnect();
      };
    } else {
      gain?.disconnect();
    }
    return true;
  }
}
