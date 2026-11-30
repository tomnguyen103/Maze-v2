import { describe, expect, it } from "vitest";
import { SUCCESSOR_REVISIONS } from "../src/game/engine-gen2/successor-table.js";
import { SUCCESSOR_ROWS } from "../server/successor-rows.js";

describe("SUCCESSOR_ROWS", () => {
  it("lists every successor revision", () => {
    expect(new Set(SUCCESSOR_ROWS.map((row) => row.revision))).toEqual(
      new Set(SUCCESSOR_REVISIONS)
    );
  });

  it("fits classic-v2 to all five Regions and a twisted successor to one", () => {
    const regionsOf = (/** @type {string} */ revision) =>
      SUCCESSOR_ROWS.filter((row) => row.revision === revision).map((row) => row.atlasRegionId);
    expect(regionsOf("classic-v2")).toHaveLength(5);
    expect(regionsOf("windways-v3")).toEqual(["developing"]);
    expect(regionsOf("echo-hush-v2")).toEqual(["foundation"]);
  });
});
