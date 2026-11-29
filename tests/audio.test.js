import { afterEach, describe, expect, it, vi } from "vitest";
import { EchoAudio } from "../src/game/audio.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("EchoAudio ambient Region layer", () => {
  it("starts only after opt-in and stops for pause, tab hiding, or Sound Off", async () => {
    /** @type {any[]} */
    const oscillators = [];
    class FakeAudioContext {
      state = "running";
      currentTime = 0;
      destination = {};
      createOscillator() {
        const oscillator = {
          type: "sine",
          frequency: {
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn()
          },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn()
        };
        oscillators.push(oscillator);
        return oscillator;
      }
      createGain() {
        return {
          gain: {
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn()
          },
          connect: vi.fn(),
          disconnect: vi.fn()
        };
      }
      resume = vi.fn();
    }
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const audio = new EchoAudio();

    audio.setAmbient("foundation", true);
    expect(oscillators).toHaveLength(0);

    await audio.toggle();
    expect(oscillators).toHaveLength(2);
    const firstAmbient = oscillators[1];
    expect(firstAmbient.stop).not.toHaveBeenCalled();

    audio.setAmbient("foundation", false);
    expect(firstAmbient.stop).toHaveBeenCalledOnce();

    audio.setAmbient("foundation", true);
    const secondAmbient = oscillators.at(-1);
    expect(secondAmbient.stop).not.toHaveBeenCalled();

    audio.setAmbient("developing", true);
    expect(secondAmbient.stop).toHaveBeenCalledOnce();
    const regionTwoAmbient = oscillators.at(-1);
    expect(regionTwoAmbient.frequency.setValueAtTime).toHaveBeenCalledWith(
      110,
      0
    );
    expect(regionTwoAmbient.stop).not.toHaveBeenCalled();

    audio.setAmbient("capable", true);
    expect(regionTwoAmbient.stop).toHaveBeenCalledOnce();
    const regionThreeAmbient = oscillators.at(-1);
    expect(regionThreeAmbient.frequency.setValueAtTime).toHaveBeenCalledWith(
      147,
      0
    );

    audio.setAmbient("advanced", true);
    expect(regionThreeAmbient.stop).toHaveBeenCalledOnce();
    const regionFourAmbient = oscillators.at(-1);
    expect(regionFourAmbient?.frequency.setValueAtTime).toHaveBeenCalledWith(
      196,
      expect.any(Number)
    );
    expect(regionFourAmbient?.stop).not.toHaveBeenCalled();
    audio.setAmbient("mastery", true);
    expect(regionFourAmbient?.stop).toHaveBeenCalledOnce();
    const regionFiveAmbient = oscillators.at(-1);
    expect(regionFiveAmbient?.frequency.setValueAtTime).toHaveBeenCalledWith(
      247,
      expect.any(Number)
    );
    expect(regionFiveAmbient?.stop).not.toHaveBeenCalled();
    await audio.toggle();
    expect(regionFiveAmbient?.stop).toHaveBeenCalledOnce();
  });
});

describe("EchoAudio directional Cue voice", () => {
  it("pans and detunes a voiced Cue, and leaves a plain Cue unpanned (A-15)", async () => {
    /** @type {any[]} */
    const oscillators = [];
    /** @type {any[]} */
    const panners = [];
    class FakeAudioContext {
      state = "running";
      currentTime = 1;
      destination = {};
      createOscillator() {
        const oscillator = {
          type: "sine",
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          detune: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn()
        };
        oscillators.push(oscillator);
        return oscillator;
      }
      createGain() {
        return {
          gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn()
        };
      }
      createStereoPanner() {
        const panner = { pan: { setValueAtTime: vi.fn() }, connect: vi.fn() };
        panners.push(panner);
        return panner;
      }
      resume = vi.fn();
    }
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const audio = new EchoAudio();
    await audio.toggle();
    panners.length = 0;

    audio.play("move");
    expect(panners).toHaveLength(0);

    audio.play("compass-gate", { pan: 0.5, detune: 200 });
    expect(panners).toHaveLength(1);
    expect(panners[0].pan.setValueAtTime).toHaveBeenCalledWith(0.5, 1);
    expect(panners[0].connect).toHaveBeenCalled();
    expect(oscillators.at(-1).detune.setValueAtTime).toHaveBeenCalledWith(200, 1);
  });
});

describe("EchoAudio reliability and fallbacks", () => {
  it("resumes a suspended AudioContext inside play() (B-64)", async () => {
    /** @type {any} */
    let contextInstance;
    class FakeAudioContext {
      state = "running";
      currentTime = 2;
      destination = {};
      constructor() {
        contextInstance = this;
      }
      createOscillator() {
        return {
          type: "sine",
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn()
        };
      }
      createGain() {
        return {
          gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn()
        };
      }
      resume = vi.fn(async () => {
        this.state = "running";
      });
      suspend = vi.fn(async () => {
        this.state = "suspended";
      });
    }
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const audio = new EchoAudio();
    await audio.toggle();

    contextInstance.state = "suspended";
    audio.play("move");
    expect(contextInstance.resume).toHaveBeenCalledTimes(1);
  });

  it("coalesces concurrent toggle() calls so double clicks toggle once (B-66)", async () => {
    /** @type {() => void} */
    let releaseResume = () => {};
    class SlowResumeAudioContext {
      state = "suspended";
      currentTime = 0;
      destination = {};
      createOscillator() {
        return {
          type: "sine",
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn()
        };
      }
      createGain() {
        return {
          gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn()
        };
      }
      resume = vi.fn(() => new Promise((resolve) => {
        releaseResume = () => {
          this.state = "running";
          resolve(undefined);
        };
      }));
      suspend = vi.fn(async () => {});
    }
    vi.stubGlobal("AudioContext", SlowResumeAudioContext);
    const audio = new EchoAudio();

    const first = audio.toggle();
    const second = audio.toggle();
    releaseResume();
    const results = await Promise.all([first, second]);

    expect(results).toEqual([true, true]);
    expect(audio.enabled).toBe(true);
  });

  it("ramps ambient gain down and suspends AudioContext when toggled off (B-67)", async () => {
    /** @type {any[]} */
    const gains = [];
    /** @type {any[]} */
    const oscillators = [];
    /** @type {any} */
    let contextInstance;
    class FakeAudioContext {
      state = "running";
      currentTime = 5;
      destination = {};
      constructor() {
        contextInstance = this;
      }
      createOscillator() {
        const oscillator = {
          type: "sine",
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn()
        };
        oscillators.push(oscillator);
        return oscillator;
      }
      createGain() {
        const gainNode = {
          gain: {
            value: 0.012,
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn()
          },
          connect: vi.fn(),
          disconnect: vi.fn()
        };
        gains.push(gainNode);
        return gainNode;
      }
      resume = vi.fn(async () => {});
      suspend = vi.fn(async () => {
        this.state = "suspended";
      });
    }
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const audio = new EchoAudio();
    audio.setAmbient("foundation", true);
    await audio.toggle();

    const ambientGain = gains.at(-1);
    const ambientOsc = oscillators.at(-1);
    await audio.toggle();

    expect(ambientGain.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(
      0.0001,
      expect.any(Number)
    );
    expect(ambientOsc.stop).toHaveBeenCalledOnce();
    expect(contextInstance.suspend).toHaveBeenCalledOnce();
  });

  it("falls back to webkitAudioContext and reports unavailable when neither exists (B-68)", async () => {
    vi.stubGlobal("AudioContext", undefined);
    vi.stubGlobal("webkitAudioContext", undefined);
    const unavailableAudio = new EchoAudio();
    await expect(unavailableAudio.toggle()).resolves.toBe(false);
    expect(unavailableAudio.enabled).toBe(false);
    expect(unavailableAudio.available).toBe(false);

    class FakeWebkitAudioContext {
      state = "running";
      currentTime = 0;
      destination = {};
      createOscillator() {
        return {
          type: "sine",
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn()
        };
      }
      createGain() {
        return {
          gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn()
        };
      }
      resume = vi.fn(async () => {});
      suspend = vi.fn(async () => {});
    }
    vi.stubGlobal("webkitAudioContext", FakeWebkitAudioContext);
    const fallbackAudio = new EchoAudio();
    await expect(fallbackAudio.toggle()).resolves.toBe(true);
    expect(fallbackAudio.available).toBe(true);
  });

  it("cancels a pending enable() when disable() is called mid-resume (B-65, B-66)", async () => {
    /** @type {() => void} */
    let releaseResume = () => {};
    let suspended = false;
    class PendingResumeAudioContext {
      state = "suspended";
      currentTime = 0;
      destination = {};
      createOscillator() {
        return {
          type: "sine",
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn()
        };
      }
      createGain() {
        return {
          gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn()
        };
      }
      resume = vi.fn(
        () =>
          new Promise((resolve) => {
            releaseResume = () => {
              this.state = "running";
              resolve(undefined);
            };
          })
      );
      suspend = vi.fn(async () => {
        suspended = true;
        this.state = "suspended";
      });
    }
    vi.stubGlobal("AudioContext", PendingResumeAudioContext);
    const audio = new EchoAudio();

    const enablePromise = audio.enable();
    const disablePromise = audio.disable();
    releaseResume();
    const [enableResult, disableResult] = await Promise.all([
      enablePromise,
      disablePromise
    ]);

    expect(enableResult).toBe(false);
    expect(disableResult).toBe(false);
    expect(audio.enabled).toBe(false);
    expect(suspended).toBe(true);
  });

  it("waits for ambient fade before suspending AudioContext and skips suspend if re-enabled mid-fade (4732976821)", async () => {
    vi.useFakeTimers();
    let suspendCalls = 0;
    class TimedFadeAudioContext {
      state = "running";
      currentTime = 1;
      destination = {};
      createOscillator() {
        return {
          type: "sine",
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn()
        };
      }
      createGain() {
        return {
          gain: {
            value: 0.012,
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn()
          },
          connect: vi.fn(),
          disconnect: vi.fn()
        };
      }
      resume = vi.fn(async () => {});
      suspend = vi.fn(async () => {
        suspendCalls += 1;
      });
    }
    vi.stubGlobal("AudioContext", TimedFadeAudioContext);

    try {
      const audio = new EchoAudio();
      audio.setAmbient("foundation", true);
      await audio.toggle();

      const offPromise = audio.toggle();
      await Promise.resolve();
      expect(suspendCalls).toBe(0);

      await vi.advanceTimersByTimeAsync(50);
      await expect(offPromise).resolves.toBe(false);
      expect(suspendCalls).toBe(1);

      // Re-enabling mid-fade cancels the scheduled suspend.
      await audio.toggle();
      const cancelPromise = audio.disable();
      const reenablePromise = audio.enable();
      await vi.advanceTimersByTimeAsync(50);
      await expect(Promise.all([cancelPromise, reenablePromise])).resolves.toEqual([
        true,
        true
      ]);
      expect(suspendCalls).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
