import { loadQuestProgress } from "../quest-progress.js";
import { canvas, elements, renderer } from "./elements.js";
import { isNativeControl } from "./helpers.js";
import { loadOfflineContinuityBridge } from "./offline.js";
import { move, ringBell, togglePause, usePulse } from "./run-loop.js";
import { shellState } from "./state.js";

/** @typedef {"up" | "right" | "down" | "left"} Direction */

/**
 * @type {{
 *   loadQuestContinuityController: (loadKind?: "initial" | "new-quest" | "terminal" | "online") => Promise<import("./state.js").QuestContinuityController | null>,
 *   replayPendingQuestSyncEvent: () => Promise<void>
 * }}
 */
const inputDeps = {
  loadQuestContinuityController: async () => null,
  replayPendingQuestSyncEvent: async () => {}
};

/** @param {typeof inputDeps} deps */
function bindInputDeps(deps) {
  Object.assign(inputDeps, deps);
}

document.addEventListener("keydown", (event) => {
  if (
    document.querySelector("dialog[open]") ||
    isNativeControl(event.target)
  ) {
    return;
  }
  const directions = /** @type {Partial<Record<string, Direction>>} */ ({
    ArrowUp: "up",
    w: "up",
    W: "up",
    ArrowRight: "right",
    d: "right",
    D: "right",
    ArrowDown: "down",
    s: "down",
    S: "down",
    ArrowLeft: "left",
    a: "left",
    A: "left"
  });
  // A held key repeats at the OS rate. Each repeat used to move the Explorer
  // and announce it, so a screen reader was read a wall of movement nobody
  // asked for. One press, one move.
  if (event.repeat) {
    // A repeat is still a game key: it must not scroll the board frame natively.
    if (directions[event.key] || event.key === "q" || event.key === "Q" || event.code === "Space") {
      event.preventDefault();
    }
    return;
  }
  const direction = directions[event.key];

  if (direction) {
    event.preventDefault();
    move(direction);
  } else if (event.key === "q" || event.key === "Q" || event.code === "Space") {
    event.preventDefault();
    usePulse({ viaKeyboard: true });
  } else if (event.key === "b" || event.key === "B") {
    event.preventDefault();
    ringBell();
  } else if (event.key === "Escape" || event.key === "p" || event.key === "P") {
    event.preventDefault();
    togglePause();
  }
});

document.querySelectorAll("[data-move]").forEach((button) => {
  button.addEventListener("click", () => {
    if (button instanceof HTMLElement) {
      move(/** @type {Direction | undefined} */ (button.dataset.move));
    }
  });
});

elements.pulse.addEventListener("click", () => usePulse());
elements.bell.addEventListener("click", ringBell);
elements.pause.addEventListener("click", togglePause);

// A keyboard/screen-reader user who has never opened Settings has no way to
// learn Trail Compass exists, since the region it controls stays
// `display: none` until enabled. This reuses the Settings button's own
// click handling rather than duplicating it.
elements.trailCompassDiscover.addEventListener("click", () => {
  elements.settingsButton.click();
});

canvas.addEventListener("pointerdown", (event) => {
  shellState.touchStart = { x: event.clientX, y: event.clientY };
  try {
    canvas.setPointerCapture(event.pointerId);
  } catch {
    // Synthetic pointer events and older browsers may not expose capture.
  }
});
canvas.addEventListener("pointerup", (event) => {
  if (!shellState.touchStart) {
    return;
  }
  const deltaX = event.clientX - shellState.touchStart.x;
  const deltaY = event.clientY - shellState.touchStart.y;
  shellState.touchStart = null;
  if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < 24) {
    canvas.focus();
    return;
  }
  move(Math.abs(deltaX) > Math.abs(deltaY)
    ? deltaX > 0 ? "right" : "left"
    : deltaY > 0 ? "down" : "up");
});

// One observer on the board frame covers the window, the layout and the Neatline margin. One frame coalesces the bursts.
function scheduleBoardRepaint() {
  if (shellState.boardFrameRepaint) return;
  shellState.boardFrameRepaint = requestAnimationFrame(() => {
    shellState.boardFrameRepaint = 0;
    renderer.render(shellState.run);
  });
}
new ResizeObserver(scheduleBoardRepaint).observe(elements.canvasFrame);

// A move to a screen with another pixel ratio changes the tile floor, and the frame size can stay the same.
function watchPixelRatio() {
  matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener("change", () => {
    scheduleBoardRepaint();
    watchPixelRatio();
  }, { once: true });
}
watchPixelRatio();

// The fonts load lazily and `fonts.ready` can resolve early, so the board repaints once the Grid and body fonts settle.
// The catch covers the load only: a render error stays visible.
void renderer.loadFonts().catch(() => {}).then(() => renderer.render(shellState.run));

window.addEventListener("online", () => {
  void inputDeps.replayPendingQuestSyncEvent();
  void loadOfflineContinuityBridge()
    .then((bridge) => bridge.online())
    .catch(() => null)
    .then(() => inputDeps.loadQuestContinuityController("online"))
    .then((controller) => controller?.retry(loadQuestProgress()) ?? false)
    .catch(() => {});
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden && shellState.run.status === "active") {
    togglePause();
  }
});

export { bindInputDeps, scheduleBoardRepaint, watchPixelRatio };
