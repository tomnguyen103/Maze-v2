import { loadQuestProgress } from "../quest-progress.js";
import { canvas, elements, renderer } from "./elements.js";
import { isNativeControl } from "./helpers.js";
import { loadOfflineContinuityBridge } from "./offline.js";
import {
  loadQuestContinuityController,
  replayPendingQuestSyncEvent
} from "./quest-sync-bridge.js";
import { move, ringBell, scheduleTick, togglePause, usePulse } from "./run-loop.js";
import { shellState } from "./state.js";

/** @typedef {"up" | "right" | "down" | "left"} Direction */

// One observer on the board frame covers the window, the layout and the Neatline margin. One frame coalesces the bursts.
function scheduleBoardRepaint() {
  if (shellState.boardFrameRepaint) return;
  shellState.boardFrameRepaint = requestAnimationFrame(() => {
    shellState.boardFrameRepaint = 0;
    renderer.render(shellState.run);
  });
}

// A move to a screen with another pixel ratio changes the tile floor, and the frame size can stay the same.
function watchPixelRatio() {
  matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener("change", () => {
    scheduleBoardRepaint();
    watchPixelRatio();
  }, { once: true });
}

const KEY_DIRECTIONS = /** @type {Partial<Record<string, Direction>>} */ ({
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

const PLAY_BUTTON_SELECTOR =
  "#compass-describe, #compass-listen, [data-move], #pulse-action, #bell-action";

function initInput() {
  const focusCanvasAfterPointerClick = (/** @type {MouseEvent} */ event) => {
    if (event.detail !== 0 && shellState.run.status === "active") {
      canvas.focus({ preventScroll: true });
    }
  };

  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const isPlayButtonTarget =
      event.target instanceof HTMLElement &&
      event.target.matches(PLAY_BUTTON_SELECTOR);
    if (
      document.querySelector("dialog[open]") ||
      (isNativeControl(event.target) &&
        !(isPlayButtonTarget && event.key.startsWith("Arrow")))
    ) {
      return;
    }
    if (event.repeat) {
      // One press, one move: held repeats stay silent and still block native board scroll.
      if (KEY_DIRECTIONS[event.key] || event.key === "q" || event.key === "Q" || event.code === "Space") {
        event.preventDefault();
      }
      return;
    }
    const direction = KEY_DIRECTIONS[event.key];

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
    button.addEventListener("click", (event) => {
      if (button instanceof HTMLElement) {
        move(/** @type {Direction | undefined} */ (button.dataset.move));
        focusCanvasAfterPointerClick(/** @type {MouseEvent} */ (event));
      }
    });
  });

  elements.pulse.addEventListener("click", (event) => {
    usePulse();
    focusCanvasAfterPointerClick(event);
  });
  elements.bell.addEventListener("click", (event) => {
    ringBell();
    focusCanvasAfterPointerClick(event);
  });
  elements.pause.addEventListener("click", togglePause);

  // A keyboard/screen-reader user who has never opened Settings has no way to
  // learn Trail Compass exists, since the region it controls stays
  // `display: none` until enabled. This reuses the Settings button's own
  // click handling rather than duplicating it.
  elements.trailCompassDiscover.addEventListener("click", () => {
    elements.settingsButton.click();
  });

  let activePointerId = /** @type {number | null} */ (null);
  canvas.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0 || activePointerId !== null) {
      return;
    }
    activePointerId = event.pointerId;
    shellState.touchStart = { x: event.clientX, y: event.clientY };
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events and older browsers may not expose capture.
    }
  });
  canvas.addEventListener("pointercancel", (event) => {
    if (event.pointerId === activePointerId) {
      activePointerId = null;
      shellState.touchStart = null;
    }
  });
  canvas.addEventListener("pointerup", (event) => {
    if (event.pointerId !== activePointerId || !shellState.touchStart) {
      return;
    }
    activePointerId = null;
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

  new ResizeObserver(scheduleBoardRepaint).observe(elements.canvasFrame);

  watchPixelRatio();

  // The fonts load lazily and `fonts.ready` can resolve early, so the board repaints once the Grid and body fonts settle.
  // The catch covers the load only: a render error stays visible.
  void renderer.loadFonts().catch(() => {}).then(() => renderer.render(shellState.run));

  window.addEventListener("online", () => {
    void replayPendingQuestSyncEvent();
    void loadOfflineContinuityBridge()
      .then((bridge) => bridge.online())
      .catch(() => null)
      .then(() => loadQuestContinuityController("online"))
      .then((controller) => controller?.retry(loadQuestProgress()) ?? false)
      .catch(() => {});
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden && shellState.run.status === "active") {
      togglePause();
    } else if (!document.hidden) {
      scheduleTick();
    }
  });
}

export { initInput, scheduleBoardRepaint, watchPixelRatio };
