// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from "vitest";

const load = vi.hoisted(() => ({ next: /** @type {() => Promise<unknown>} */ (() => Promise.resolve()) }));

vi.mock("../src/game/run-ruleset.js", async (actual) => ({
  ...(/** @type {object} */ (await actual())),
  offerFacts: () => ({ offer: true, dailyDate: null, dailyVersion: 2 })
}));
vi.mock("../src/game/engine-handle.js", async (actual) => {
  const real = /** @type {typeof import("../src/game/engine-handle.js")} */ (await actual());
  return {
    ...real,
    /** @param {string} revision */
    loadEngineForRevision: (revision) => load.next().then(() => real.loadEngineForRevision(revision))
  };
});

const { createTacticsLabView } = await import("../src/learning/tactics-lab-view.js");

function renderFixture() {
  const ids = ["intro", "status", "progress", "drill-title", "objective", "rule", "report", "question", "choices", "hint-copy"];
  const buttons = ["pulse", "hint", "skip", "restart", "back", "exit"];
  document.body.innerHTML = `
    <h2 id="practice-tactics-title" tabindex="-1"></h2>
    <section id="practice-tactics">
      <div id="practice-tactics-catalog"></div>
      <section id="practice-tactics-twists" hidden><div id="practice-tactics-twist-list"></div></section>
      <section id="practice-tactics-session" hidden><section id="practice-tactics-challenge" hidden></section></section>
      ${ids.map((id) => `<p id="practice-tactics-${id}"></p>`).join("")}
      ${buttons.map((id) => `<button id="practice-tactics-${id}" type="button"></button>`).join("")}
    </section>`;
}

/** @param {string} selector */
const click = (selector) => document.querySelector(selector)?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

describe("Tactics Lab with Offer on", () => {
  beforeEach(renderFixture);

  it("starts the drill on the generation 2 successor row after the engine loads", async () => {
    load.next = () => Promise.resolve();
    createTacticsLabView().show();
    click("[data-tactics-drill='patrol']");
    await vi.waitFor(() => expect(document.getElementById("practice-tactics-session")?.hidden).toBe(false));
  });

  it("shows a visible reload notice in the catalog when the engine fails to load", async () => {
    load.next = () => Promise.reject(new Error("chunk"));
    createTacticsLabView().show();
    click("[data-tactics-drill='patrol']");
    await vi.waitFor(() => expect(document.querySelector("#practice-tactics-catalog [role='alert']")).not.toBeNull());
    expect(document.getElementById("practice-tactics-catalog")?.hidden).toBe(false);
    expect(document.querySelector("#practice-tactics-catalog [role='alert'] button")?.textContent).toBe("Reload");
  });

  it("keeps one reload notice after two failed loads", async () => {
    load.next = () => Promise.reject(new Error("chunk"));
    createTacticsLabView().show();
    click("[data-tactics-drill='patrol']");
    await vi.waitFor(() => expect(document.querySelector("#practice-tactics-catalog [role='alert']")).not.toBeNull());
    click("[data-tactics-drill='hunt']");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelectorAll("#practice-tactics-catalog [role='alert']")).toHaveLength(1);
  });

  it("keeps the Twist list open when a drill load ends after the Explorer opens it", async () => {
    /** @type {() => void} */
    let finish = () => {};
    load.next = () => new Promise((resolve) => { finish = () => resolve(undefined); });
    createTacticsLabView().show();
    click("[data-tactics-drill='patrol']");
    click("[data-tactics-drill='trail-twists']");
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.getElementById("practice-tactics-twists")?.hidden).toBe(false);
    expect(document.getElementById("practice-tactics-session")?.hidden).toBe(true);
  });

  it("drops a pending drill start when the Explorer leaves the Lab", async () => {
    /** @type {() => void} */
    let finish = () => {};
    load.next = () => new Promise((resolve) => { finish = () => resolve(undefined); });
    const view = createTacticsLabView();
    view.show();
    click("[data-tactics-drill='patrol']");
    view.hide();
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.getElementById("practice-tactics-session")?.hidden).toBe(true);
    expect(document.getElementById("practice-tactics")?.hidden).toBe(true);
  });

  it("starts only the later drill when the Explorer picks again during a load", async () => {
    /** @type {Array<() => void>} */
    const finishers = [];
    load.next = () => new Promise((resolve) => { finishers.push(() => resolve(undefined)); });
    createTacticsLabView().show();
    click("[data-tactics-drill='patrol']");
    click("[data-tactics-drill='hunt']");
    finishers[1]();
    await vi.waitFor(() => expect(document.getElementById("practice-tactics-session")?.hidden).toBe(false));
    const title = document.getElementById("practice-tactics-drill-title")?.textContent;
    finishers[0]();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.getElementById("practice-tactics-drill-title")?.textContent).toBe(title);
    expect(title).toMatch(/hunt/i);
  });
});
