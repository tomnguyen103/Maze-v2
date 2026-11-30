// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  bestEscape,
  createSeed,
  echoesRemain,
  errorStatus,
  formatRunRulesetLabel,
  formatTime,
  hasInvalidSharedParameters,
  isNativeControl,
  labyrinthFingerprint,
  labyrinthFromLocation,
  levelFromLocation,
  requiredElement,
  rulesetFromLocation,
  rulesetIdentityFromLocator,
  seedFromLocation,
  wardenModeLabel
} from "../src/game/shell/helpers.js";
import {
  CLASSIC_RULESET_REVISION,
  getQuestRunRuleset
} from "../src/game/run-ruleset.js";

describe("shell helpers", () => {
  it("US-01.3 extracts errorStatus and formats time and Echo counts", () => {
    expect(errorStatus({ status: 429 })).toBe(429);
    expect(errorStatus(new Error("boom"))).toBe(0);
    expect(formatTime(65_000)).toBe("01:05");
    expect(echoesRemain(1)).toBe("1 Echo remains.");
    expect(echoesRemain(3)).toBe("3 Echoes remain.");
  });

  it("US-01.3 creates formatted seeds and computes labyrinth fingerprints", () => {
    expect(createSeed()).toMatch(/^[A-Z]+-[A-Z]+-\d{2}$/);
    expect(
      labyrinthFingerprint({
        labyrinth: [
          ["#", "."],
          [".", "#"]
        ]
      })
    ).toBe("#./.#");
  });

  it("US-01.3 parses location parameters and validates shared run links", () => {
    const validHref =
      "https://example.test/play?seed=ASH-HOLLOW-01&level=trail-scout&labyrinth=1";
    const questRuleset = getQuestRunRuleset(9);
    const twistHref = `https://example.test/play?seed=ASH-HOLLOW-01&level=trail-scout&labyrinth=9&region=${questRuleset.atlasRegionId}&rules=${questRuleset.revision}`;
    expect(seedFromLocation(validHref)).toBe("ASH-HOLLOW-01");
    expect(levelFromLocation(validHref)).toBe("trail-scout");
    expect(levelFromLocation("https://example.test/play")).toBe("trail-scout");
    expect(labyrinthFromLocation(validHref)).toBe(1);
    expect(labyrinthFromLocation("https://example.test/play?labyrinth=0")).toBeNull();
    expect(labyrinthFromLocation("https://example.test/play?labyrinth=1.5")).toBeNull();
    expect(labyrinthFromLocation("https://example.test/play?labyrinth=99")).toBeNull();
    expect(hasInvalidSharedParameters(validHref)).toBe(false);
    expect(
      hasInvalidSharedParameters(
        "https://example.test/play?seed=bad!&level=trail-scout&labyrinth=1"
      )
    ).toBe(true);
    expect(
      hasInvalidSharedParameters(
        "https://example.test/play?seed=ASH-HOLLOW-01&level=trail-scout&labyrinth=1&region=foundation"
      )
    ).toBe(true);
    // A seed that boot would cut or replace is not the shared Labyrinth, so the link shows the adjusted notice.
    for (const seed of [`${"A".repeat(23)}-B`, "A".repeat(30)]) {
      expect(hasInvalidSharedParameters(`https://example.test/play?seed=${seed}&level=trail-scout&labyrinth=1`), seed).toBe(true);
    }
    expect(rulesetFromLocation(1, validHref)?.revision).toBe(
      CLASSIC_RULESET_REVISION
    );
    expect(rulesetFromLocation(9, twistHref)).toMatchObject({
      atlasRegionId: questRuleset.atlasRegionId,
      revision: questRuleset.revision
    });
    expect(rulesetFromLocation(0, validHref)).toBeNull();
  });

  it("US-01.3 formats rulesets, warden labels, escapes, and DOM helpers", () => {
    expect(rulesetIdentityFromLocator({})).toBeUndefined();
    expect(
      rulesetIdentityFromLocator({
        atlasRegionId: "foundation",
        rulesetRevision: "classic-v1"
      })
    ).toEqual({
      atlasRegionId: "foundation",
      revision: "classic-v1"
    });
    expect(
      formatRunRulesetLabel(
        { revision: CLASSIC_RULESET_REVISION, label: "Classic" },
        1
      )
    ).toContain("Classic Rules");
    expect(
      formatRunRulesetLabel({ revision: "tidal-v1", label: "Shifting Tides" }, 9)
    ).toContain("Trail Twist: Shifting Tides");
    expect(wardenModeLabel("lured")).toBe("Lured to Bell");
    expect(
      bestEscape([{ outcome: "defeated" }, { outcome: "escaped", seed: "A" }])
    ).toEqual({ outcome: "escaped", seed: "A" });
    expect(bestEscape([{ outcome: "defeated" }])).toBeNull();

    document.body.innerHTML =
      '<button id="btn" type="button">Go</button><details><summary id="lens-sum"><span id="lens-inner">Why</span></summary></details><div id="role-btn" role="button">Act</div><div id="box"></div>';
    const button = requiredElement("btn", HTMLButtonElement);
    expect(isNativeControl(button)).toBe(true);
    expect(isNativeControl(document.getElementById("lens-sum"))).toBe(true);
    expect(isNativeControl(document.getElementById("lens-inner"))).toBe(true);
    expect(isNativeControl(document.getElementById("role-btn"))).toBe(true);
    expect(isNativeControl(document.getElementById("box"))).toBe(false);
    expect(() => requiredElement("box", HTMLButtonElement)).toThrow(
      /Missing required element #box/
    );
    expect(() => requiredElement("missing", HTMLDivElement)).toThrow(
      /Missing required element #missing/
    );
  });
});
