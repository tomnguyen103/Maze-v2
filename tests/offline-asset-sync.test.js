import { describe, expect, it } from "vitest";
import {
  buildOfflineAssetPackage,
  missingOfflineUrls,
  requiredOfflineUrls
} from "../scripts/sync-offline-assets.mjs";

const manifest = {
  "index.html": { file: "assets/index-a.js", css: ["assets/index-a.css"] },
  "src/main.js": {
    file: "assets/main-a.js",
    imports: ["_shared-a.js", "_engine-handle-a.js"],
    dynamicImports: ["src/game/board-art.js", "_clerk-a.js"],
    css: ["assets/main-a.css"]
  },
  "_shared-a.js": { file: "assets/shared-a.js" },
  "_engine-handle-a.js": {
    file: "assets/engine-handle-a.js",
    imports: ["index.html"],
    dynamicImports: ["_game-session-a.js"]
  },
  "_game-session-a.js": { file: "assets/game-session-a.js", imports: ["_shared-a.js"] },
  "src/game/board-art.js": { file: "assets/board-art-a.js", imports: ["_shared-a.js"] },
  "_clerk-a.js": { file: "assets/clerk-a.js" },
  "src/other-lazy.js": { file: "assets/other-lazy-a.js" },
  "src/game/offline-continuity-bridge.js": {
    file: "assets/offline-continuity-bridge-a.js",
    imports: ["index.html"],
    dynamicImports: ["src/game/offline-continuity-runtime.js"]
  },
  "src/game/offline-continuity-runtime.js": {
    file: "assets/offline-continuity-runtime-a.js",
    imports: ["_shared-a.js"],
    dynamicImports: ["src/game/offline-continuity-view.js"]
  },
  "src/game/offline-continuity-view.js": { file: "assets/offline-continuity-view-a.js" },
  "src/game/active-run-recovery.js": {
    file: "assets/active-run-recovery-a.js",
    imports: ["_engine-handle-a.js"]
  },
  "src/game/region-theme.js": { file: "assets/region-theme-a.js", css: ["assets/region-theme-a.css"] },
  "src/game/fossil-runtime.js": { file: "assets/fossil-runtime-a.js" },
  "src/game/shell/daily-shell.js": { file: "assets/daily-shell-a.js", imports: ["_shared-a.js"] },
  "src/game/shell/level-picker-shell.js": { file: "assets/level-picker-shell-a.js" },
  "src/player/deck-picker.js": { file: "assets/deck-picker-a.js" },
  "src/game/shell/records-shell.js": { file: "assets/records-shell-a.js" },
  "src/game/shell/run-records-view.js": { file: "assets/run-records-view-a.js" },
  "src/game/shell/run-records-view.js?retry=1": { file: "assets/run-records-view-r.js" },
  "src/game/shell/run-finish-shell.js": { file: "assets/run-finish-shell-a.js" },
  "src/game/shell/terminal-outcome.js": { file: "assets/terminal-outcome-a.js" },
  "src/game/shell/terminal-outcome.js?retry=1": { file: "assets/terminal-outcome-r.js" },
  "src/game/canvas-late-marks.js": { file: "assets/canvas-late-marks-a.js" },
  "src/game/canvas-late-marks.js?retry=1": { file: "assets/canvas-late-marks-r.js" },
  "src/game/shell/challenge-question-loop.js": { file: "assets/challenge-question-loop-a.js" },
  "src/game/shell/challenge-question-loop.js?retry=1": { file: "assets/challenge-question-loop-r.js" },
  "src/game/shell/challenge-echo-lens.js": { file: "assets/challenge-echo-lens-a.js" },
  "src/game/shell/challenge-echo-lens.js?retry=1": { file: "assets/challenge-echo-lens-r.js" },
  "src/player/quest-continuity-controller.js": { file: "assets/quest-continuity-controller-a.js" },
  "src/player/quest-continuity-controller.js?retry=new-quest": {
    file: "assets/quest-continuity-controller-n.js"
  },
  "src/player/quest-continuity-controller.js?retry=online": {
    file: "assets/quest-continuity-controller-o.js"
  },
  "src/player/quest-continuity-controller.js?retry=terminal": {
    file: "assets/quest-continuity-controller-t.js"
  }
};
const fonts = ["chewy-a.woff2", "chewy-a.woff", "readme.txt"];

describe("offline asset sync", () => {
  it("US-01.6 lists the page URLs, the lazy engine chunk, the offline entry modules, and the lazy Run start chunks with their imports, styles, and fonts", () => {
    const urls = requiredOfflineUrls(manifest, fonts);
    expect(urls).toEqual([
      "/",
      "/play",
      "/assets/active-run-recovery-a.js",
      "/assets/board-art-a.js",
      "/assets/canvas-late-marks-a.js",
      "/assets/canvas-late-marks-r.js",
      "/assets/challenge-echo-lens-a.js",
      "/assets/challenge-echo-lens-r.js",
      "/assets/challenge-question-loop-a.js",
      "/assets/challenge-question-loop-r.js",
      "/assets/chewy-a.woff",
      "/assets/chewy-a.woff2",
      "/assets/daily-shell-a.js",
      "/assets/deck-picker-a.js",
      "/assets/engine-handle-a.js",
      "/assets/fossil-runtime-a.js",
      "/assets/game-session-a.js",
      "/assets/index-a.css",
      "/assets/index-a.js",
      "/assets/level-picker-shell-a.js",
      "/assets/main-a.css",
      "/assets/main-a.js",
      "/assets/offline-continuity-bridge-a.js",
      "/assets/offline-continuity-runtime-a.js",
      "/assets/offline-continuity-view-a.js",
      "/assets/quest-continuity-controller-a.js",
      "/assets/quest-continuity-controller-n.js",
      "/assets/quest-continuity-controller-o.js",
      "/assets/quest-continuity-controller-t.js",
      "/assets/records-shell-a.js",
      "/assets/region-theme-a.css",
      "/assets/region-theme-a.js",
      "/assets/run-finish-shell-a.js",
      "/assets/run-records-view-a.js",
      "/assets/run-records-view-r.js",
      "/assets/shared-a.js",
      "/assets/terminal-outcome-a.js",
      "/assets/terminal-outcome-r.js"
    ]);
    expect(urls).not.toContain("/assets/other-lazy-a.js");
    expect(urls).not.toContain("/assets/clerk-a.js");
  });

  it("US-01.6 builds a valid public package whose version follows the file list", () => {
    const first = buildOfflineAssetPackage(manifest, fonts);
    expect(first.assets.every((asset) => asset.scope === "public")).toBe(true);
    const next = buildOfflineAssetPackage(
      { ...manifest, "_game-session-a.js": { file: "assets/game-session-b.js", imports: ["_shared-a.js"] } },
      fonts
    );
    expect(next.version).not.toBe(first.version);
  });

  it("US-01.6 names every required URL a configured package leaves out", () => {
    const required = requiredOfflineUrls(manifest, fonts);
    const partial = JSON.stringify({
      version: "v1",
      assets: required.filter((url) => !url.includes("game-session")).map((url) => ({ url, scope: "public" }))
    });
    expect(missingOfflineUrls(partial, required)).toEqual(["/assets/game-session-a.js"]);
    const full = JSON.stringify(buildOfflineAssetPackage(manifest, fonts));
    expect(missingOfflineUrls(full, required)).toEqual([]);
  });

  it("US-01.6 fails when the bundle budget has no Run start row", () => {
    expect(() => requiredOfflineUrls(manifest, fonts, [])).toThrow("no Run start row");
  });

  it("US-01.6 fails when the build has no offline continuity module", () => {
    const rest = Object.fromEntries(
      Object.entries(manifest).filter(([key]) => key !== "src/game/offline-continuity-view.js")
    );
    expect(() => requiredOfflineUrls(rest, fonts)).toThrow(
      'no entry "src/game/offline-continuity-view.js"'
    );
  });

  it("US-01.6 fails when the build has no engine handle chunk", () => {
    expect(() => requiredOfflineUrls({ "index.html": manifest["index.html"] }, [])).toThrow(
      "no engine handle chunk"
    );
  });
});
