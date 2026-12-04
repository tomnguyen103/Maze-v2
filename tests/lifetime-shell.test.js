// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLifetimeShell } from "../src/game/shell/lifetime-shell.js";

function setupDom() {
  document.body.innerHTML = `
    <dialog id="lifetime-dialog">
      <span id="lifetime-kicker"></span>
      <h2 id="lifetime-title"></h2>
      <p id="lifetime-intro"></p>
      <div id="lifetime-offer">
        <strong id="lifetime-price"></strong>
        <span id="lifetime-price-note"></span>
      </div>
      <p id="lifetime-details"></p>
      <p id="lifetime-storage-note"></p>
      <p id="lifetime-status"></p>
      <button id="lifetime-primary"></button>
      <button id="lifetime-close"></button>
    </dialog>
    <dialog id="level-dialog"></dialog>
    <dialog id="records-dialog"></dialog>
    <dialog id="result-dialog">
      <span id="result-kicker"></span>
      <h2 id="result-title"></h2>
      <p id="result-summary"></p>
      <p id="result-access-note"></p>
      <button id="replay"></button>
      <button id="fresh-run"></button>
    </dialog>
  `;
}

/** @param {Record<string, unknown>} [overrides] */
function makeShell(overrides = {}) {
  const lifetimeDialog = /** @type {HTMLDialogElement} */ (
    document.getElementById("lifetime-dialog")
  );
  const elements = {
    lifetimeDialog,
    levelDialog: /** @type {HTMLDialogElement} */ (
      document.getElementById("level-dialog")
    ),
    recordsDialog: /** @type {HTMLDialogElement} */ (
      document.getElementById("records-dialog")
    ),
    resultDialog: /** @type {HTMLDialogElement} */ (
      document.getElementById("result-dialog")
    ),
    resultKicker: /** @type {HTMLElement} */ (
      document.getElementById("result-kicker")
    ),
    resultTitle: /** @type {HTMLElement} */ (
      document.getElementById("result-title")
    ),
    resultSummary: /** @type {HTMLElement} */ (
      document.getElementById("result-summary")
    ),
    resultAccessNote: /** @type {HTMLElement} */ (
      document.getElementById("result-access-note")
    ),
    replay: /** @type {HTMLButtonElement} */ (
      document.getElementById("replay")
    ),
    freshRun: /** @type {HTMLButtonElement} */ (
      document.getElementById("fresh-run")
    )
  };
  const shellState = {
    activeRunLocator: null,
    firstLightEntryPending: false,
    lifetimeReturnConfirmed: false,
    lifetimeUnlockResumed: false,
    loadedLifetimeView: null,
    pendingLifetimeSessionId: "",
    runResultState: null,
    ...(/** @type {Record<string, unknown>} */ (overrides.shellState ?? {}))
  };
  const playerController = {
    confirmLifetimeCheckout: vi.fn(async () => ({
      lifetime: true,
      state: "lifetime_active"
    })),
    createLifetimeCheckout: vi.fn(async () => ({
      checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_echo",
      state: "checkout_open"
    })),
    isAuthenticated: vi.fn(async () => true),
    openAccountCreation: vi.fn(async () => false),
    ...(/** @type {Record<string, unknown>} */ (overrides.playerController ?? {}))
  };
  const announce = vi.fn();
  const showEvent = vi.fn();
  const initializeRunEntry = vi.fn(async () => {});
  const startSharedRun = vi.fn(async () => true);

  /**
   * @template T
   * @param {() => Promise<T>} load
   */
  const lazyShellView = (load) => {
    /** @type {Promise<T> | null} */
    let cached = null;
    return () => {
      cached ??= load();
      return cached;
    };
  };

  const shell = createLifetimeShell({
    announce,
    clearResultCard: vi.fn(),
    closeDialogs: vi.fn(),
    elements: /** @type {any} */ (elements),
    initializeRunEntry,
    lazyShellView: /** @type {any} */ (lazyShellView),
    openDialog: vi.fn((dialog) => dialog.showModal()),
    playerController: /** @type {any} */ (playerController),
    rulesetIdentityFromLocator: vi.fn(() => undefined),
    shellState: /** @type {any} */ (shellState),
    showEvent,
    startSharedRun: /** @type {any} */ (startSharedRun)
  });

  return {
    announce,
    elements,
    initializeRunEntry,
    playerController,
    shell,
    shellState,
    showEvent
  };
}

describe("Lifetime shell return and unlock flows", () => {
  beforeEach(() => {
    setupDom();
    window.history.replaceState({}, "", "/play");
  });

  it("US-03.1 shows sign-in copy on signed-out return and Unlock retry while Not now enters Run", async () => {
    window.history.replaceState(
      {},
      "",
      "/play?checkout=success&session_id=cs_test_signedout"
    );
    const { initializeRunEntry, playerController, shell, shellState } = makeShell({
      playerController: { isAuthenticated: vi.fn(async () => false) }
    });

    const continued = await shell.resolveLifetimeReturn();

    expect(continued).toBe(false);
    expect(playerController.confirmLifetimeCheckout).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(document.getElementById("lifetime-status")?.textContent).toBe(
        "Sign in to confirm your Lifetime Membership. Your saved Run stays safe."
      );
    });
    expect(document.getElementById("lifetime-status")?.getAttribute("data-state")).toBe(
      "error"
    );

    const primary = /** @type {HTMLButtonElement} */ (
      document.getElementById("lifetime-primary")
    );
    primary.click();
    await vi.waitFor(() => expect(primary.disabled).toBe(false));
    expect(document.getElementById("lifetime-status")?.textContent).toBe(
      "Sign in to confirm your Lifetime Membership. Your saved Run stays safe."
    );

    const close = /** @type {HTMLButtonElement} */ (
      document.getElementById("lifetime-close")
    );
    close.click();
    await vi.waitFor(() => {
      expect(initializeRunEntry).toHaveBeenCalledWith(false);
    });
    expect(shellState.pendingLifetimeSessionId).toBe("");
    expect(window.location.search).toBe("");
  });

  it("US-03.1 announces unlock clearly when activeRunLocator is null", async () => {
    window.history.replaceState({}, "", "/play?membership=open");
    const { announce, playerController, shell, showEvent } = makeShell({
      playerController: {
        createLifetimeCheckout: vi.fn(async () => ({ state: "lifetime_active" }))
      }
    });

    await shell.resolveLifetimeReturn();
    await vi.waitFor(() => {
      expect(
        /** @type {HTMLDialogElement} */ (document.getElementById("lifetime-dialog")).open
      ).toBe(true);
    });

    const primary = /** @type {HTMLButtonElement} */ (
      document.getElementById("lifetime-primary")
    );
    primary.click();

    await vi.waitFor(() => {
      expect(playerController.createLifetimeCheckout).toHaveBeenCalledOnce();
      expect(announce).toHaveBeenCalledWith(
        "Lifetime Membership is active. Start a Run anytime."
      );
    });
    expect(showEvent).toHaveBeenCalledWith(
      "Lifetime Membership is active. Start a Run anytime."
    );
  });

  it("US-03.1 announces unlock on direct checkout return when activeRunLocator is null", async () => {
    window.history.replaceState(
      {},
      "",
      "/play?checkout=success&session_id=cs_test_direct_ok"
    );
    const { announce, shell, showEvent } = makeShell();

    const continued = await shell.resolveLifetimeReturn();

    expect(continued).toBe(true);
    expect(window.location.search).toBe("");
    expect(announce).toHaveBeenCalledWith(
      "Lifetime Membership is active. Start a Run anytime."
    );
    expect(showEvent).toHaveBeenCalledWith(
      "Lifetime Membership is active. Start a Run anytime."
    );
  });

  it("US-03.3 strips invalid session_id without calling confirmLifetimeCheckout", async () => {
    window.history.replaceState({}, "", "/play?checkout=success&session_id=bad");
    const { playerController, shell } = makeShell();

    const continued = await shell.resolveLifetimeReturn();

    expect(continued).toBe(false);
    expect(window.location.search).toBe("");
    expect(playerController.confirmLifetimeCheckout).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(document.getElementById("lifetime-status")?.textContent).toBe(
        "Checkout could not be confirmed. Your Run is still saved."
      );
    });
  });

  it("US-04.1 shows support copy without invalid URL error when checkout returns membership_blocked", async () => {
    window.history.replaceState({}, "", "/play?membership=open");
    const { playerController, shell } = makeShell({
      playerController: {
        createLifetimeCheckout: vi.fn(async () => ({
          checkoutUrl: null,
          state: "membership_blocked"
        }))
      }
    });

    await shell.resolveLifetimeReturn();
    await vi.waitFor(() => {
      expect(
        /** @type {HTMLDialogElement} */ (document.getElementById("lifetime-dialog")).open
      ).toBe(true);
    });

    const primary = /** @type {HTMLButtonElement} */ (
      document.getElementById("lifetime-primary")
    );
    const close = /** @type {HTMLButtonElement} */ (
      document.getElementById("lifetime-close")
    );
    primary.click();

    await vi.waitFor(() => {
      expect(playerController.createLifetimeCheckout).toHaveBeenCalledOnce();
      expect(document.getElementById("lifetime-status")?.textContent).toBe(
        "This account cannot open Checkout after a refund or dispute. Contact support."
      );
    });
    expect(document.getElementById("lifetime-status")?.getAttribute("data-state")).toBe(
      "error"
    );
    expect(document.getElementById("lifetime-status")?.textContent).not.toContain(
      "Checkout URL was invalid."
    );
    expect(primary.disabled).toBe(false);
    expect(close.disabled).toBe(false);
  });

  it("US-04.1 confirms cs_live_* Checkout sessions on direct return", async () => {
    window.history.replaceState(
      {},
      "",
      "/play?checkout=success&session_id=cs_live_direct_ok"
    );
    const { announce, playerController, shell, showEvent } = makeShell();

    const continued = await shell.resolveLifetimeReturn();

    expect(continued).toBe(true);
    expect(playerController.confirmLifetimeCheckout).toHaveBeenCalledWith(
      "cs_live_direct_ok"
    );
    expect(window.location.search).toBe("");
    expect(announce).toHaveBeenCalledWith(
      "Lifetime Membership is active. Start a Run anytime."
    );
    expect(showEvent).toHaveBeenCalledWith(
      "Lifetime Membership is active. Start a Run anytime."
    );
  });
});
