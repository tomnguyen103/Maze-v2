import {
  createQuestProgress,
  saveQuestProgress
} from "../quest-progress.js";
import {
  createQuestId,
  getNextQuestContentPackId,
  getQuestContentPackId
} from "../quest-content.js";
import { applyAction } from "../engine-handle.js";
import { admitNewRunRuleset, newRunRuleset, normalizeRunRuleset } from "../run-ruleset.js";
import { SUCCESSOR_BY_REVISION } from "../engine-gen2/successor-revisions.js";
import { getQuestLevel } from "../../questions/quest-levels.js";

const LEVEL_DIALOG_STEP_COUNT = 3;
const DEFAULT_PRACTICE_INTENTION = "explore";

/**
 * @typedef {{
 *   deckId: string,
 *   label: string,
 *   revisionId: string
 * }} LearningDeckSummary
 * @typedef {{
 *   elements: Record<string, any>,
 *   canvas: HTMLElement,
 *   highestPublishedLevelNumber: number,
 *   getDefaultLearningDeckOption: () => LearningDeckSummary,
 *   getPublishedLearningDeckOption: (deckId?: string | null, revisionId?: string) => LearningDeckSummary | null,
 *   learningDeckForNewQuest: (source: any) => LearningDeckSummary,
 *   getQuestProgress: () => any,
 *   setQuestProgress: (progress: any) => void,
 *   setCurrentLabyrinthNumber: (num: number) => void,
 *   setMustChooseLevel: (choose: boolean) => void,
 *   isFirstLightActive: () => boolean,
 *   clearActiveFirstLight: () => void,
 *   isFirstLightHandoff: () => boolean,
 *   startFirstLightHandoff: () => void,
 *   clearFirstLightHandoff: () => void,
 *   applyDeferredCloudQuest: () => Promise<void>,
 *   clearDeferredCloudQuest: () => void,
 *   getRun: () => any,
 *   setRun: (nextRun: any) => void,
 *   togglePause?: () => void,
 *   updateInterface?: () => void,
 *   canOpenStartChoice: () => Promise<boolean>,
 *   authorizeRunLocator: (locator: any) => Promise<boolean>,
 *   readRunAccessConfig: () => Promise<unknown>,
 *   ensureEngine: (revision: string) => Promise<boolean>,
 *   createFreshLocator: (levelId: string, labyrinthNumber: number, ruleset: ReturnType<typeof newRunRuleset>) => any,
 *   createRunAccessId: () => string,
 *   withRunAccessId: typeof import("../run-access.js").withRunAccessId,
 *   beginActiveRunRecovery: (locator: any) => Promise<void>,
 *   startRun: (locator: any) => Promise<boolean | void>,
 *   loadQuestContinuityController: (kind?: "initial" | "new-quest" | "terminal" | "online") => Promise<any>,
 *   openDialog: (dialog: HTMLDialogElement) => void,
 *   closeDialogs: (...dialogs: HTMLDialogElement[]) => void,
 *   announce: (message: string) => void,
 *   showEvent?: (message: string) => void,
 *   warnStorageSaveFailed?: (reason: "quota" | "storage" | "invalid" | undefined, subject?: string) => void
 * }} LevelPickerShellDependencies
 */

/**
 * Coordinates the lazy 3-step New Quest Level Picker dialog and recorded
 * Labyrinth replay launcher.
 *
 * @param {LevelPickerShellDependencies} deps
 */
export function createLevelPickerShell(deps) {
  const {
    elements,
    canvas,
    highestPublishedLevelNumber,
    getDefaultLearningDeckOption,
    getPublishedLearningDeckOption,
    learningDeckForNewQuest,
    getQuestProgress,
    setQuestProgress,
    setCurrentLabyrinthNumber,
    setMustChooseLevel,
    isFirstLightActive,
    clearActiveFirstLight,
    isFirstLightHandoff,
    startFirstLightHandoff,
    clearFirstLightHandoff,
    applyDeferredCloudQuest,
    clearDeferredCloudQuest,
    getRun,
    setRun,
    togglePause,
    updateInterface,
    canOpenStartChoice,
    authorizeRunLocator,
    readRunAccessConfig,
    ensureEngine,
    createFreshLocator,
    createRunAccessId,
    withRunAccessId,
    beginActiveRunRecovery,
    startRun,
    loadQuestContinuityController,
    openDialog,
    closeDialogs,
    announce,
    showEvent,
    warnStorageSaveFailed
  } = deps;

  /**
   * The level dialog is one decision per step (HM-01): Practice Intention,
   * Learning Deck, then Quest Level. `data-step` on the dialog drives which
   * step's markup is visible (see daylight.css); this also moves the
   * accessible name and keyboard focus to the step becoming visible, since a
   * screen-reader user gets no other signal that the view changed under them.
   *
   * @param {number} step
   */
  function setLevelDialogStep(step) {
    elements.levelDialog.dataset.step = String(step);
    // `level-dialog-progress` stays `aria-hidden` so a screen reader reading
    // the dialog's own content doesn't hit it a second time as a stray
    // paragraph; referencing it here still folds "Step X of 3" into the
    // dialog's spoken name, which aria-labelledby computes from an
    // aria-hidden element's text by design.
    elements.levelDialog.setAttribute(
      "aria-labelledby",
      `level-dialog-progress level-title-${step}`
    );
    elements.levelDialogProgress.textContent = `Step ${step} of ${LEVEL_DIALOG_STEP_COUNT}`;
    requestAnimationFrame(() => {
      const heading = elements.levelDialog.querySelector(
        `.level-dialog__step[data-step="${step}"] h2`
      );
      if (heading instanceof HTMLElement) {
        heading.focus({ preventScroll: true });
      }
    });
  }

  let deckOptionsReady = false;
  let deckOptionsLoading = false;
  let deckPickerFailed = false;
  let resumeAfterLevelPicker = false;
  let levelPickerOpener = /** @type {HTMLElement | null} */ (null);
  let restoreFocusOnClose = false;
  let levelSelectPending = false;

  function renderLearningDeckOptions(isRetry = deckPickerFailed) {
    deckOptionsReady = false;
    deckOptionsLoading = true;
    elements.levelDialogNext2.disabled = true;
    const deckPickerModule = isRetry
      ? import(
          // @ts-expect-error Vite treats the query as a distinct retry chunk.
          "../../player/deck-picker.js?retry=1"
        )
      : import("../../player/deck-picker.js");
    void deckPickerModule
      .then((module) => {
        module.renderLearningDeckOptions(
          elements.learningDeckOptions,
          getQuestProgress()?.learningDeckId
        );
        deckOptionsReady = true;
        deckOptionsLoading = false;
        deckPickerFailed = false;
        elements.levelDialogNext2.disabled = false;
      })
      .catch(() => {
        deckOptionsReady = false;
        deckOptionsLoading = false;
        deckPickerFailed = true;
        elements.levelDialogNext2.disabled = true;
        const message = document.createElement("p");
        message.setAttribute("role", "status");
        message.textContent = "Learning Decks are unavailable. Try again.";
        const retryButton = document.createElement("button");
        retryButton.type = "button";
        retryButton.className = "secondary-button";
        retryButton.textContent = "Retry Learning Decks";
        retryButton.addEventListener("click", () => renderLearningDeckOptions(true));
        elements.learningDeckOptions.replaceChildren(message, retryButton);
        announce("Learning Decks are unavailable. Try again.");
      });
  }

  function selectedPracticeIntention() {
    const selected = elements.practiceIntentionOptions.querySelector(
      "input[name='practice-intention']:checked"
    );
    if (!(selected instanceof HTMLInputElement)) {
      return DEFAULT_PRACTICE_INTENTION;
    }
    return selected.value || DEFAULT_PRACTICE_INTENTION;
  }

  function renderPracticeIntentionGuidance() {
    const questProgress = getQuestProgress();
    const intention = selectedPracticeIntention();
    const currentQuestLevel = getQuestLevel(questProgress.levelId);
    const currentDeck = learningDeckForNewQuest(questProgress);
    const guidance =
      intention === "review"
        ? `Review keeps ${currentQuestLevel.name} and ${currentDeck.label} selected as you continue.`
        : intention === "challenge"
          ? currentQuestLevel.number >= highestPublishedLevelNumber
            ? `Challenge is unavailable: no higher Quest Level is published than ${currentQuestLevel.name}. Choose Explore or Review.`
            : `Challenge requires a Quest Level above ${currentQuestLevel.name}. Choose it ahead; nothing changes automatically.`
          : "Explore leaves the reviewed Quest Level and Learning Deck choices open. Choose both ahead.";
    const label =
      intention === "review"
        ? "Review"
        : intention === "challenge"
          ? "Challenge"
          : "Explore";
    elements.practiceIntentionGuidance.textContent = guidance;
    elements.practiceIntentionStatus.dataset.state = "";
    elements.practiceIntentionStatus.textContent = `${label} selected. ${guidance}`;
  }

  function resetPracticeIntention() {
    const neutral = elements.practiceIntentionOptions.querySelector(
      `input[name='practice-intention'][value='${DEFAULT_PRACTICE_INTENTION}']`
    );
    if (neutral instanceof HTMLInputElement) {
      neutral.checked = true;
    }
    renderPracticeIntentionGuidance();
  }

  function selectedLearningDeckOption() {
    const selected = elements.learningDeckOptions.querySelector(
      "input[name='learning-deck']:checked"
    );
    if (!(selected instanceof HTMLInputElement)) {
      return getDefaultLearningDeckOption();
    }
    const learningDeck = getPublishedLearningDeckOption(
      selected.value,
      selected.dataset.revision
    );
    if (!learningDeck) {
      throw new Error("Selected Learning Deck is unavailable.");
    }
    return learningDeck;
  }

  /**
   * @param {string} levelId
   * @param {string} [seed]
   * @param {LearningDeckSummary} [learningDeck]
   * @param {string} [practiceIntention]
   */
  async function startNewQuest(
    levelId,
    seed,
    learningDeck = getDefaultLearningDeckOption(),
    practiceIntention = DEFAULT_PRACTICE_INTENTION
  ) {
    if (!isFirstLightHandoff()) {
      await applyDeferredCloudQuest();
    }
    const questProgress = getQuestProgress();
    const { validatePracticeIntention } = await import(
      "../../player/practice-intention.js"
    );
    const selectedLevel = getQuestLevel(levelId);
    const currentQuestLevel = getQuestLevel(questProgress.levelId);
    const currentDeck = learningDeckForNewQuest(questProgress);
    const intentionValidation = validatePracticeIntention({
      intention: practiceIntention,
      selectedLevelNumber: selectedLevel.number,
      currentLevelNumber: currentQuestLevel.number,
      selectedDeckId: learningDeck.deckId,
      currentDeckId: currentDeck.deckId,
      highestPublishedLevelNumber
    });
    if (!intentionValidation.valid) {
      elements.practiceIntentionStatus.dataset.state = "error";
      elements.practiceIntentionStatus.textContent = intentionValidation.message;
      announce(intentionValidation.message);
      return false;
    }
    const nextProgress = createQuestProgress(
      selectedLevel.id,
      1,
      createQuestId(getNextQuestContentPackId(questProgress)),
      learningDeck
    );
    // A new Run reads the current Offer before it selects its revision.
    await readRunAccessConfig();
    const ruleset = newRunRuleset(nextProgress.labyrinthNumber, SUCCESSOR_BY_REVISION);
    if (!(await ensureEngine(ruleset.revision))) {
      return false;
    }
    const locator = seed
      ? {
          ...withRunAccessId({
            version: 3,
            runId: createRunAccessId(),
            pending: false,
            seed,
            levelId: nextProgress.levelId,
            labyrinthNumber: nextProgress.labyrinthNumber,
            atlasRegionId: ruleset.atlasRegionId,
            rulesetRevision: ruleset.revision
          }),
          questId: nextProgress.questId
        }
      : {
          ...createFreshLocator(
            nextProgress.levelId,
            nextProgress.labyrinthNumber,
            ruleset
          ),
          questId: nextProgress.questId
        };
    if (!(await authorizeRunLocator(locator))) {
      return false;
    }
    if (isFirstLightHandoff()) {
      clearDeferredCloudQuest();
      clearFirstLightHandoff();
    }
    const questSave = saveQuestProgress(nextProgress);
    const savedProgress = questSave.progress;
    setQuestProgress(savedProgress);
    void loadQuestContinuityController("new-quest").then(
      (controller) => controller?.queueBoundary(savedProgress) ?? false
    );
    setCurrentLabyrinthNumber(savedProgress.labyrinthNumber);
    window.history.replaceState({}, "", "/play");
    await beginActiveRunRecovery(locator);
    if ((await startRun(locator)) === false) {
      return false;
    }
    if (!questSave.saved) {
      warnStorageSaveFailed?.(questSave.reason, "Quest progress");
    }
    return true;
  }

  /**
   * @param {string} levelId
   * @param {number} labyrinthNumber
   * @param {string} seed
   * @param {{ atlasRegionId?: string, revision?: string }} [rulesetIdentity]
   * @param {string} [recordQuestId]
   */
  async function startRecordedLabyrinth(
    levelId,
    labyrinthNumber,
    seed,
    rulesetIdentity,
    recordQuestId
  ) {
    await applyDeferredCloudQuest();
    // A new Run reads the current Offer before it admits its revision.
    await readRunAccessConfig();
    const questProgress = getQuestProgress();
    const { ruleset, adjusted } = admitNewRunRuleset(
      normalizeRunRuleset(rulesetIdentity, labyrinthNumber),
      labyrinthNumber,
      undefined,
      SUCCESSOR_BY_REVISION
    );
    if (!(await ensureEngine(ruleset.revision))) {
      return false;
    }
    const nextProgress = createQuestProgress(
      levelId,
      labyrinthNumber,
      createQuestId(
        typeof recordQuestId === "string"
          ? getQuestContentPackId(recordQuestId)
          : getQuestContentPackId(questProgress.questId)
      ),
      learningDeckForNewQuest(questProgress)
    );
    const locator = {
      ...withRunAccessId({
        version: 3,
        runId: createRunAccessId(),
        pending: false,
        seed,
        levelId,
        labyrinthNumber,
        atlasRegionId: ruleset.atlasRegionId,
        rulesetRevision: ruleset.revision
      }),
      questId: nextProgress.questId
    };
    if (!(await authorizeRunLocator(locator))) {
      return false;
    }
    const questSave = saveQuestProgress(nextProgress);
    const savedProgress = questSave.progress;
    setQuestProgress(savedProgress);
    void loadQuestContinuityController("new-quest").then(
      (controller) => controller?.queueBoundary(savedProgress) ?? false
    );
    window.history.replaceState({}, "", "/play");
    await beginActiveRunRecovery(locator);
    if ((await startRun(locator)) === false) {
      return false;
    }
    if (adjusted) {
      const notice = "This Labyrinth starts on the current rules.";
      showEvent?.(notice);
      announce(notice);
    }
    if (!questSave.saved) {
      warnStorageSaveFailed?.(questSave.reason, "Quest progress");
    }
    return true;
  }

  /** @param {boolean} [requireChoice] @param {HTMLElement | null} [trigger] */
  async function openLevelPicker(requireChoice = false, trigger = null) {
    if (!(await canOpenStartChoice())) {
      return false;
    }
    levelPickerOpener =
      trigger ??
      (document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
        ? document.activeElement
        : null);
    restoreFocusOnClose = true;
    if (isFirstLightActive()) {
      startFirstLightHandoff();
      clearDeferredCloudQuest();
      clearActiveFirstLight();
      document.body.dataset.runMode = "quest";
      const run = getRun();
      if (run.status === "active") {
        setRun(applyAction(run, { type: "pause" }));
        updateInterface?.();
      }
      resumeAfterLevelPicker = false;
    } else {
      if (!isFirstLightHandoff()) {
        await applyDeferredCloudQuest();
      }
      const pauseForPicker = getRun().status === "active";
      resumeAfterLevelPicker = pauseForPicker;
      if (pauseForPicker) {
        togglePause?.();
      }
    }
    setMustChooseLevel(requireChoice);
    renderLearningDeckOptions();
    resetPracticeIntention();
    closeDialogs(
      elements.firstLightDialog,
      elements.recordsDialog,
      elements.resultDialog
    );
    openDialog(elements.levelDialog);
    setLevelDialogStep(1);
    return true;
  }

  elements.practiceIntentionOptions.addEventListener("change", () => {
    renderPracticeIntentionGuidance();
  });
  elements.levelDialogNext1.addEventListener("click", () => {
    setLevelDialogStep(2);
  });
  elements.levelDialogBack2.addEventListener("click", () => {
    setLevelDialogStep(1);
  });
  elements.levelDialogNext2.addEventListener("click", () => {
    if (!deckOptionsReady) {
      if (!deckOptionsLoading) {
        renderLearningDeckOptions(true);
      }
      return;
    }
    setLevelDialogStep(3);
  });
  elements.levelDialogBack3.addEventListener("click", () => {
    setLevelDialogStep(2);
  });
  elements.levelCards.addEventListener("click", async (/** @type {Event} */ event) => {
    const button =
      event.target instanceof Element
        ? event.target.closest("button[data-level]")
        : null;
    if (
      levelSelectPending ||
      !(button instanceof HTMLButtonElement) ||
      !button.dataset.level
    ) {
      return;
    }
    levelSelectPending = true;
    try {
      if (
        await startNewQuest(
          button.dataset.level,
          undefined,
          selectedLearningDeckOption(),
          selectedPracticeIntention()
        )
      ) {
        resumeAfterLevelPicker = false;
        restoreFocusOnClose = false;
        levelPickerOpener = null;
        setMustChooseLevel(false);
        elements.levelDialog.close();
        canvas.focus({ preventScroll: true });
      } else if (resumeAfterLevelPicker && !elements.levelDialog.open) {
        if (!document.querySelector("dialog[open]") && getRun().status === "paused") {
          togglePause?.();
        }
        if (getRun().status !== "paused" || document.querySelector("dialog[open]")) {
          resumeAfterLevelPicker = false;
        }
      }
    } finally {
      levelSelectPending = false;
    }
  });
  elements.levelDialog.addEventListener("close", () => {
    if (resumeAfterLevelPicker) {
      if (
        getRun().status === "paused" &&
        !document.querySelector("dialog[open]")
      ) {
        togglePause?.();
      }
      if (getRun().status !== "paused" || document.querySelector("dialog[open]")) {
        resumeAfterLevelPicker = false;
      }
    }
    const shouldRestoreFocus = restoreFocusOnClose;
    restoreFocusOnClose = false;
    const opener = levelPickerOpener;
    levelPickerOpener = null;
    if (
      shouldRestoreFocus &&
      !isFirstLightActive() &&
      !document.querySelector("dialog[open]")
    ) {
      if (
        opener instanceof HTMLElement &&
        opener.isConnected &&
        !opener.closest("dialog:not([open])") &&
        !("disabled" in opener && opener.disabled)
      ) {
        opener.focus({ preventScroll: true });
      } else if (!elements.pause.disabled) {
        elements.pause.focus({ preventScroll: true });
      } else if (!elements.newRun.disabled) {
        elements.newRun.focus({ preventScroll: true });
      } else {
        canvas.focus({ preventScroll: true });
      }
    }
  });

  return {
    openLevelPicker,
    startRecordedLabyrinth
  };
}
