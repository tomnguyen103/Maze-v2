import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkE2eSkips,
  countPlaywrightSkips
} from "../scripts/check-e2e-skips.mjs";

const tempDirs = /** @type {string[]} */ ([]);

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  );
});

/**
 * @param {string[]} pinnedDescriptions
 * @param {string[]} clerkDescriptions
 */
function buildReport(pinnedDescriptions, clerkDescriptions) {
  const specs = [
    ...pinnedDescriptions.map((description, index) => ({
      title: `pinned-${index}`,
      tests: [
        {
          annotations: [{ type: "skip", description }],
          results: [
            {
              status: "skipped",
              annotations: [{ type: "skip", description }]
            }
          ]
        }
      ]
    })),
    ...clerkDescriptions.map((description, index) => ({
      title: `clerk-${index}`,
      tests: [
        {
          annotations: [{ type: "skip", description }],
          results: [
            {
              status: "skipped",
              annotations: [{ type: "skip", description }]
            }
          ]
        }
      ]
    }))
  ];
  return {
    stats: { skipped: specs.length },
    suites: [{ specs }]
  };
}

/**
 * @param {number} pinnedCount
 * @param {string[]} clerkDescriptions
 */
async function runCheckWithReport(pinnedCount, clerkDescriptions) {
  const dir = await mkdtemp(join(tmpdir(), "e2e-skip-check-"));
  tempDirs.push(dir);
  const reportPath = join(dir, "e2e-report.json");
  const pinPath = join(dir, "e2e-skip-count.json");
  const pinnedDescriptions = Array.from(
    { length: pinnedCount },
    () => "The dedicated touch journey runs in the mobile browser."
  );
  await Promise.all([
    writeFile(
      reportPath,
      JSON.stringify(buildReport(pinnedDescriptions, clerkDescriptions)),
      "utf8"
    ),
    writeFile(pinPath, JSON.stringify({ skipped: 10 }), "utf8")
  ]);
  return checkE2eSkips({ reportPath, pinPath });
}

describe("check-e2e-skips", () => {
  it("passes with exact 10 pinned and 0 conditional Clerk skips", async () => {
    const result = await runCheckWithReport(10, []);
    expect(result).toEqual({
      actual: 10,
      pinnedSkips: 10,
      conditionalClerkSkips: 0,
      expected: 10
    });
  });

  it("passes with exact 10 pinned and 2 conditional Clerk skips", async () => {
    const result = await runCheckWithReport(10, [
      "Clerk is not configured for this browser run.",
      "Clerk account creation UI could not load: timeout"
    ]);
    expect(result).toEqual({
      actual: 12,
      pinnedSkips: 10,
      conditionalClerkSkips: 2,
      expected: 10
    });
  });

  it("fails when non-Clerk skips increase to 11", async () => {
    await expect(runCheckWithReport(11, [])).rejects.toThrow(
      /expected 10 pinned, got 11 pinned/
    );
  });

  it("fails when non-Clerk skips drop to 9", async () => {
    await expect(runCheckWithReport(9, [])).rejects.toThrow(
      /expected 10 pinned, got 9 pinned/
    );
  });

  it("fails when conditional Clerk skips exceed 2", async () => {
    await expect(
      runCheckWithReport(10, [
        "Clerk is not configured for this browser run.",
        "Clerk could not initialize in this run.",
        "Clerk UI could not load in time."
      ])
    ).rejects.toThrow(/conditional Clerk skip count exceeded 2: got 3/);
  });

  it("recognizes Clerk skip annotations regardless of nested suite depth", () => {
    const counts = countPlaywrightSkips({
      suites: [
        {
          suites: [
            {
              specs: [
                {
                  tests: [
                    {
                      annotations: [
                        {
                          type: "skip",
                          description: "Clerk UI could not load in headless."
                        }
                      ],
                      results: [{ status: "skipped" }]
                    },
                    {
                      results: [
                        {
                          status: "skipped",
                          annotations: [
                            {
                              type: "skip",
                              description: "Desktop only test."
                            }
                          ]
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]
    });
    expect(counts).toEqual({
      total: 2,
      pinnedSkips: 1,
      conditionalClerkSkips: 1
    });
  });
});
