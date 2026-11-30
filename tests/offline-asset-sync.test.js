import { describe, expect, it } from "vitest";
import {
  buildOfflineAssetPackage,
  missingOfflineUrls,
  requiredOfflineUrls
} from "../scripts/sync-offline-assets.mjs";

const manifest = {
  "index.html": { file: "assets/index-a.js", css: ["assets/index-a.css"] },
  "src/main.js": { file: "assets/main-a.js", imports: ["_shared-a.js"], css: ["assets/main-a.css"] },
  "_shared-a.js": { file: "assets/shared-a.js" },
  "_engine-handle-a.js": {
    file: "assets/engine-handle-a.js",
    imports: ["index.html"],
    dynamicImports: ["_game-session-a.js", "src/game/engine-gen1/game-session.js?retry=1"]
  },
  "_game-session-a.js": { file: "assets/game-session-a.js", imports: ["_shared-a.js"] },
  "src/game/engine-gen1/game-session.js?retry=1": { file: "assets/game-session-retry.js" },
  "src/other-lazy.js": { file: "assets/other-lazy-a.js" }
};
const fonts = ["chewy-a.woff2", "chewy-a.woff", "readme.txt"];

describe("offline asset sync", () => {
  it("US-01.6 lists the lazy engine chunk with its imports, styles, and fonts", () => {
    const urls = requiredOfflineUrls(manifest, fonts);
    expect(urls).toEqual([
      "/assets/chewy-a.woff",
      "/assets/chewy-a.woff2",
      "/assets/engine-handle-a.js",
      "/assets/game-session-a.js",
      "/assets/index-a.css",
      "/assets/index-a.js",
      "/assets/main-a.css",
      "/assets/main-a.js",
      "/assets/shared-a.js"
    ]);
    expect(urls).not.toContain("/assets/game-session-retry.js");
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

  it("US-01.6 fails when the build has no engine handle chunk", () => {
    expect(() => requiredOfflineUrls({ "index.html": manifest["index.html"] }, [])).toThrow(
      "no engine handle chunk"
    );
  });
});
