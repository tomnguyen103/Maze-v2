import { LIFETIME_PRICE_ONCE } from "../../../shared/lifetime-product.js";

export const SIGN_IN_CONFIRM_MESSAGE =
  "Sign in to confirm your Lifetime Membership. Your saved Run stays safe.";

const LIFETIME_UNLOCKED_NO_RUN_MESSAGE =
  "Lifetime Membership is active. Start a Run anytime.";

export class LifetimeAuthRequiredError extends Error {
  /** @param {string} [message] */
  constructor(message = SIGN_IN_CONFIRM_MESSAGE) {
    super(message);
    this.name = "LifetimeAuthRequiredError";
  }
}

export class LifetimeCheckoutBlockedError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "LifetimeCheckoutBlockedError";
  }
}

/**
 * Lazy-loaded Lifetime Membership and checkout confirmation shell.
 *
 * @param {{
 *   elements: typeof import("./elements.js").elements,
 *   shellState: typeof import("./state.js").shellState,
 *   playerController: ReturnType<typeof import("../../player/player-controller.js").createPlayerController>,
 *   rulesetIdentityFromLocator: typeof import("./helpers.js").rulesetIdentityFromLocator,
 *   announce: (message: string) => void,
 *   clearResultCard: () => void,
 *   closeDialogs: (...dialogs: HTMLDialogElement[]) => void,
 *   lazyShellView: typeof import("./hud.js").lazyShellView,
 *   openDialog: (dialog: HTMLDialogElement) => void,
 *   showEvent: (message: string) => void,
 *   startSharedRun: typeof import("./run-loop.js").startSharedRun,
 *   initializeRunEntry: (skipLifetimeReturn?: boolean) => Promise<void>
 * }} deps
 */
export function createLifetimeShell(deps) {
  const {
    elements,
    shellState,
    playerController,
    rulesetIdentityFromLocator,
    announce,
    clearResultCard,
    closeDialogs,
    lazyShellView,
    openDialog,
    showEvent,
    startSharedRun,
    initializeRunEntry
  } = deps;

  const createLoadedLifetimeView = (
    /** @type {typeof import("../../player/lifetime-view.js")} */ {
      createLifetimeView
    }
  ) => createLifetimeView({ onUnlock: openLifetimeCheckout });

  const loadLifetimeView = lazyShellView(
    () =>
      import("../../player/lifetime-view.js").then(createLoadedLifetimeView),
    () =>
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      import("../../player/lifetime-view.js?retry=1").then(createLoadedLifetimeView),
    "Lifetime Membership"
  );

  /**
   * The view loads on first need. `close` and `setStatus` never import: a view
   * that never loaded has no dialog state to change.
   */
  const lifetimeView = {
    /** @returns {Promise<boolean>} false when the import fails, so no Run starts */
    confirmLastFreeRun: () =>
      withLifetimeView(
        (view) => view.confirmLastFreeRun(),
        false,
        "; no Run was used"
      ),
    /**
     * @param {string} [message]
     * @param {"idle" | "success" | "error"} [state]
     * @returns {Promise<boolean>} false when the import fails
     */
    showMembership: (message, state) =>
      withLifetimeView((view) => {
        view.showMembership(message, state);
        return true;
      }, false),
    close: () => shellState.loadedLifetimeView?.close(),
    /**
     * @param {string} message
     * @param {"idle" | "loading" | "success" | "error"} [state]
     */
    setStatus: (message, state) =>
      shellState.loadedLifetimeView?.setStatus(message, state)
  };

  /** @param {{ state: string, freeRunsRemaining: number }} access */
  function showRunAccessGate(access) {
    if (access.state !== "membership-blocked") {
      closeDialogs(
        elements.levelDialog,
        elements.recordsDialog,
        elements.resultDialog
      );
      void lifetimeView.showMembership();
      announce(
        `No free Runs remain. Lifetime Membership is ${LIFETIME_PRICE_ONCE}. ${access.freeRunsRemaining} free Runs remaining.`
      );
      return;
    }
    elements.resultKicker.textContent = "Explorer access";
    elements.resultTitle.textContent = "Lifetime access needs attention.";
    elements.resultSummary.textContent =
      "This account's purchase was refunded or disputed. Your current Labyrinth is saved; ask a parent or guardian to contact support.";
    elements.resultAccessNote.hidden = true;
    clearResultCard();
    elements.replay.dataset.resultAction = "dismiss-access";
    elements.replay.textContent = "Close";
    elements.freshRun.hidden = true;
    closeDialogs(elements.levelDialog);
    openDialog(elements.resultDialog);
    announce("Lifetime access needs attention before a new Run can start.");
  }

  /**
   * @template T
   * @param {(view: NonNullable<typeof shellState.loadedLifetimeView>) => T | Promise<T>} use
   * @param {T} fallback
   * @param {string} [note] text after "Try again" when a Run is at stake
   * @returns {Promise<T>}
   */
  async function withLifetimeView(use, fallback, note) {
    const view = await loadLifetimeView(note);
    if (!view) {
      return fallback;
    }
    shellState.loadedLifetimeView = view;
    return use(view);
  }

  async function openLifetimeCheckout() {
    if (shellState.pendingLifetimeSessionId) {
      await confirmLifetimeSession(shellState.pendingLifetimeSessionId);
      shellState.pendingLifetimeSessionId = "";
      removeCheckoutParameters(new URL(window.location.href));
      await resumeAfterUnlock();
      return;
    }
    const checkout = await playerController.createLifetimeCheckout();
    if (checkout.state === "lifetime_active") {
      lifetimeView.setStatus(
        "Lifetime access is already active. Resuming your saved Run.",
        "success"
      );
      await resumeAfterUnlock();
      return;
    }
    if (checkout.state === "membership_blocked") {
      throw new LifetimeCheckoutBlockedError(
        "This account cannot open Checkout after a refund or dispute. Contact support."
      );
    }
    const checkoutUrl = String(checkout.checkoutUrl ?? "");
    let destination;
    try {
      destination = new URL(checkoutUrl);
    } catch {
      throw new Error("Checkout URL was invalid.");
    }
    if (
      destination.protocol !== "https:" ||
      destination.hostname !== "checkout.stripe.com"
    ) {
      throw new Error("Checkout URL was invalid.");
    }
    window.location.assign(destination.href);
  }

  async function resumeAfterUnlock() {
    shellState.lifetimeUnlockResumed = shellState.activeRunLocator !== null;
    lifetimeView.close();
    if (!shellState.lifetimeUnlockResumed) {
      announce(LIFETIME_UNLOCKED_NO_RUN_MESSAGE);
      showEvent(LIFETIME_UNLOCKED_NO_RUN_MESSAGE);
      return;
    }
    let started = false;
    try {
      started = await resumePendingRun();
    } finally {
      if (!started) {
        shellState.lifetimeUnlockResumed = false;
        // A refusal opens its own dialog. Otherwise reopen this one, so the
        // Explorer can try again or choose "Not now".
        if (!document.querySelector("dialog[open]")) {
          void lifetimeView.showMembership(
            "Your saved Run did not start. Try again.",
            "error"
          );
        }
      }
    }
  }

  async function resolveLifetimeReturn() {
    const url = new URL(window.location.href);
    const checkout = url.searchParams.get("checkout");
    if (!checkout) {
      // The owner pilot link: it reaches checkout while enforcement is off.
      if (url.searchParams.get("membership") !== "open") {
        return true;
      }
      url.searchParams.delete("membership");
      removeCheckoutParameters(url);
      enterRunOnLifetimeClose(lifetimeView.showMembership());
      return false;
    }
    const sessionId = url.searchParams.get("session_id");
    if (checkout === "canceled") {
      removeCheckoutParameters(url);
      enterRunOnLifetimeClose(
        lifetimeView.showMembership(
          "Checkout canceled. Nothing was charged. Your Run is still saved."
        )
      );
      return false;
    }
    if (
      checkout !== "success" ||
      !sessionId ||
      !/^cs_[A-Za-z0-9_]{6,255}$/.test(sessionId)
    ) {
      removeCheckoutParameters(url);
      enterRunOnLifetimeClose(
        lifetimeView.showMembership(
          "Checkout could not be confirmed. Your Run is still saved.",
          "error"
        )
      );
      return false;
    }
    try {
      shellState.pendingLifetimeSessionId = sessionId;
      await confirmLifetimeSession(sessionId);
      shellState.pendingLifetimeSessionId = "";
      removeCheckoutParameters(url);
      shellState.lifetimeReturnConfirmed = shellState.activeRunLocator !== null;
      if (!shellState.lifetimeReturnConfirmed) {
        announce(LIFETIME_UNLOCKED_NO_RUN_MESSAGE);
        showEvent(LIFETIME_UNLOCKED_NO_RUN_MESSAGE);
      }
      return true;
    } catch (error) {
      enterRunOnLifetimeClose(
        lifetimeView.showMembership(
          error instanceof LifetimeAuthRequiredError
            ? error.message
            : "Payment confirmation is taking longer than expected. Try again; your saved Run is safe.",
          "error"
        )
      );
      return false;
    }
  }

  /**
   * "Not now" on a Lifetime return falls through to the normal Run entry. A
   * close that already resumed the saved Run (Unlock with access active) starts
   * nothing more. The listener stays while a resume runs, so a failed resume
   * that reopens the dialog keeps "Not now" working. The close removes the
   * Checkout parameters and the pending Checkout Session, so neither the Run
   * entry nor a later Unlock retries a failed confirm.
   */
  /** @param {Promise<boolean>} opened resolves false when the dialog could not load */
  function enterRunOnLifetimeClose(opened) {
    const offerFirstLight = shellState.firstLightEntryPending;
    const enter = (/** @type {boolean} */ keepSession) => {
      // The close event is queued, so a dialog that reopened since then wins.
      if (shellState.lifetimeUnlockResumed || elements.lifetimeDialog.open) {
        return;
      }
      elements.lifetimeDialog.removeEventListener("close", enterOnClose);
      // A view that never loaded was not dismissed, so the next Unlock may retry the confirm.
      if (!keepSession) {
        shellState.pendingLifetimeSessionId = "";
        removeCheckoutParameters(new URL(window.location.href));
      }
      shellState.firstLightEntryPending = offerFirstLight;
      void initializeRunEntry(keepSession);
    };
    const enterOnClose = () => enter(false);
    elements.lifetimeDialog.addEventListener("close", enterOnClose);
    // No dialog will open, so no close event will enter the Run.
    void opened.then((shown) => {
      if (!shown) {
        enter(true);
      }
    });
  }

  /** @param {string} sessionId */
  async function confirmLifetimeSession(sessionId) {
    if (!(await playerController.isAuthenticated())) {
      throw new LifetimeAuthRequiredError();
    }
    const confirmation =
      await playerController.confirmLifetimeCheckout(sessionId);
    if (
      confirmation.lifetime !== true ||
      confirmation.state !== "lifetime_active"
    ) {
      throw new Error("Payment was not verified.");
    }
  }

  /** @param {URL} url */
  function removeCheckoutParameters(url) {
    url.searchParams.delete("checkout");
    url.searchParams.delete("session_id");
    window.history.replaceState(
      {},
      "",
      `${url.pathname}${url.search}${url.hash}`
    );
  }

  async function resumePendingRun() {
    if (!shellState.activeRunLocator) {
      shellState.lifetimeReturnConfirmed = false;
      return false;
    }
    shellState.lifetimeReturnConfirmed = true;
    try {
      return await startSharedRun(
        shellState.activeRunLocator.seed,
        shellState.activeRunLocator.levelId,
        shellState.activeRunLocator.labyrinthNumber,
        false,
        shellState.activeRunLocator.runId,
        rulesetIdentityFromLocator(shellState.activeRunLocator)
      );
    } finally {
      // A Campfire resume or a failed start returns before startRun reads the flag.
      shellState.lifetimeReturnConfirmed = false;
    }
  }

  function showDemoAccountGate() {
    // A gate without an end card on screen belongs to no finished Run, so a late sign-in restores no art.
    if (!elements.resultDialog.open) {
      shellState.runResultState = null;
    }
    elements.resultKicker.textContent = "Demo complete";
    elements.resultTitle.textContent = "Create an account for three free Runs.";
    elements.resultSummary.textContent =
      "You completed your Guest Run. Create an account to start three more Runs and continue your Quest.";
    clearResultCard();
    elements.replay.dataset.resultAction = "create-account";
    elements.replay.textContent = "Create account for three Runs";
    elements.freshRun.hidden = true;
    closeDialogs(elements.levelDialog, elements.recordsDialog);
    openDialog(elements.resultDialog);
    announce("Your Guest Run is complete. Create an account for three free Runs.");
  }

  async function requestDemoAccount() {
    const restoreDemoGate = elements.resultDialog.open;
    if (restoreDemoGate) {
      elements.resultDialog.close();
    }
    if (await playerController.openAccountCreation()) {
      return;
    }
    elements.resultSummary.textContent =
      "Account creation is unavailable right now. Try again later to continue your Quest.";
    clearResultCard();
    if (restoreDemoGate && !elements.resultDialog.open) {
      elements.resultDialog.showModal();
    }
    announce("Account creation is unavailable right now.");
    showEvent("Account creation is unavailable right now.");
  }

  return {
    confirmLastFreeRun: lifetimeView.confirmLastFreeRun,
    requestDemoAccount,
    resolveLifetimeReturn,
    resumePendingRun,
    showDemoAccountGate,
    showRunAccessGate
  };
}
