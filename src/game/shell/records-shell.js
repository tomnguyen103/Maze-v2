/**
 * @typedef {{
 *   elements: typeof import("./elements.js").elements,
 *   shellState: typeof import("./state.js").shellState,
 *   playerController: typeof import("./player.js").playerController,
 *   announce: typeof import("./hud.js").announce,
 *   formatTime: typeof import("./helpers.js").formatTime,
 *   formatRunRulesetLabel: typeof import("./helpers.js").formatRunRulesetLabel,
 *   lazyShellView: typeof import("./hud.js").lazyShellView,
 *   loadShellWithFeedback: typeof import("./hud.js").loadShellWithFeedback,
 *   loadLevelPickerShell: typeof import("./level-picker-bridge.js").loadLevelPickerShell,
 *   openRunReplay: typeof import("./journal-workshop.js").openRunReplay,
 *   togglePause: typeof import("./run-loop.js").togglePause
 * }} RecordsShellDeps
 */

/** @param {RecordsShellDeps} deps */
export function createRecordsShell(deps) {
  const {
    elements,
    shellState,
    playerController,
    announce,
    formatTime,
    formatRunRulesetLabel,
    lazyShellView,
    loadShellWithFeedback,
    loadLevelPickerShell,
    openRunReplay,
    togglePause
  } = deps;

  const loadRunRecordsView = lazyShellView(
    () => import("./run-records-view.js"),
    // @ts-expect-error Vite treats the query as a distinct retry chunk.
    () => import("./run-records-view.js?retry=1"),
    "Run Records"
  );

  /** @returns {Promise<boolean>} */
  async function renderRunRecords() {
    const view = await loadRunRecordsView();
    return (
      view?.renderRunRecords(elements.runRecords, shellState.runRecords, {
        formatTime,
        formatRunRulesetLabel,
        announce
      }) ?? false
    );
  }

  let recordsOpener = /** @type {HTMLElement | null} */ (null);
  let restoreFocusOnClose = false;

  async function openRecords() {
    const rendered = await renderRunRecords();
    // A Warden challenge can start while the Records render loads.
    if (!rendered || shellState.run.status === "challenge") {
      return;
    }
    recordsOpener =
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
        ? document.activeElement
        : elements.recordsButton;
    restoreFocusOnClose = true;
    shellState.resumeAfterRecords = shellState.run.status === "active";
    if (shellState.resumeAfterRecords) {
      togglePause();
    }
    elements.recordsDialog.showModal();
    elements.recordsClose.focus({ preventScroll: true });
  }

  /** @param {MouseEvent} event */
  async function handleRunRecordClick(event) {
    const button =
      event.target instanceof Element
        ? event.target.closest("button[data-seed]")
        : null;
    if (!(button instanceof HTMLButtonElement) || !button.dataset.seed) {
      return;
    }

    const indexedRecord =
      shellState.runRecords[Number(button.dataset.recordIndex)];
    const record =
      indexedRecord?.seed === button.dataset.seed ? indexedRecord : undefined;

    if (button.dataset.recordAction === "watch") {
      if (!record?.replay) {
        announce(
          "This Trail is missing or corrupt. Play This Seed is still available."
        );
        return;
      }
      const resumeRun = shellState.resumeAfterRecords;
      shellState.resumeAfterRecords = false;
      elements.recordsDialog.close();
      await openRunReplay(record, elements.recordsButton, resumeRun);
      return;
    }

    if (button.dataset.recordAction === "replay") {
      if (shellState.runRecordReplayPending) {
        return;
      }
      shellState.runRecordReplayPending = true;
      restoreFocusOnClose = false;
      let started = false;
      try {
        const ownerId = playerController.getAuthenticatedUserId();
        const shell = await loadShellWithFeedback(
          button,
          loadLevelPickerShell,
          "Quest Level Picker"
        );
        if (!shell || playerController.getAuthenticatedUserId() !== ownerId) {
          return;
        }
        started = Boolean(
          await shell.startRecordedLabyrinth(
            button.dataset.level ?? "trail-scout",
            Number(button.dataset.labyrinth ?? 1),
            button.dataset.seed ?? "",
            {
              atlasRegionId: button.dataset.region,
              revision: button.dataset.ruleset
            },
            record?.questId
          )
        );
      } finally {
        if (!started && elements.recordsDialog.open) {
          restoreFocusOnClose = true;
        }
        shellState.runRecordReplayPending = false;
      }
      return;
    }

    if (button.dataset.recordAction === "copy") {
      const view = await loadRunRecordsView();
      if (view) {
        await view.copyRecordShareLink(button, announce);
      }
    }
  }

  elements.runRecords.addEventListener("click", handleRunRecordClick);
  elements.recordsClose.addEventListener("click", () => {
    elements.recordsDialog.close();
  });
  elements.recordsDialog.addEventListener("close", () => {
    if (shellState.resumeAfterRecords && shellState.run.status === "paused") {
      togglePause();
    }
    shellState.resumeAfterRecords = false;
    const shouldRestoreFocus = restoreFocusOnClose;
    restoreFocusOnClose = false;
    const opener = recordsOpener;
    recordsOpener = null;
    if (
      shouldRestoreFocus &&
      opener instanceof HTMLElement &&
      opener.isConnected &&
      !document.querySelector("dialog[open]")
    ) {
      opener.focus({ preventScroll: true });
    }
  });

  return {
    renderRunRecords,
    openRecords,
    handleRunRecordClick
  };
}
