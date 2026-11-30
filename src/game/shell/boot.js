import { loadAccessSettings } from "../../player/access-settings.js";
import { getLabyrinthConfig, getQuestLevel } from "../../questions/quest-levels.js";
import { clearActiveRunLocator, loadActiveRunLocator } from "../active-run-locator.js";
import { hasCompletedGuestDemo } from "../demo-access.js";
import { shouldOfferFirstLight } from "../first-light.js";
import { createRun } from "../engine-handle.js";
import { ensureEngineOrShowNotice } from "./engine-load.js";
import { SUCCESSOR_BY_REVISION } from "../engine-gen2/successor-revisions.js";
import { normalizeSeed } from "../engine-gen1/helpers.js";
import { createLanternJournal } from "../../learning/lantern-journal.js";
import { createQuestProgress, loadQuestProgress, saveQuestProgress } from "../quest-progress.js";
import { runLocatorMatches } from "../run-access.js";
import { createRunActionLog } from "../run-action-log.js";
import {
  admitNewRunRuleset,
  getClassicRunRuleset,
  newRunRuleset,
  normalizeRunRuleset
} from "../run-ruleset.js";
import { loadRunRecords } from "../storage.js";
import {
  authorizeRunLocator,
  handleAuthenticationChange,
  initAccessAuthListeners,
  renderAccessSettings,
  resolveLifetimeReturn,
  resumePendingRun,
  setAccessAuthHooks,
  syncDemoAccountAction
} from "./access-auth.js";
import {
  clearPostAnswerEchoLens,
  hideSkipWarning,
  initChallengeListeners,
  loadChallengeQuestion,
  syncChallengeDialog
} from "./challenge.js";
import { bindDailyHandlers, ensureDailyShell, rawDailyParam } from "./daily.js";
import { elements, renderer } from "./elements.js";
import {
  bestEscape,
  createSeed,
  hasInvalidSharedParameters,
  labyrinthFromLocation,
  levelFromLocation,
  rulesetFromLocation,
  rulesetIdentityFromLocator,
  seedFromLocation
} from "./helpers.js";
import {
  announce,
  showEvent,
  updateInterface,
  warnStorageSaveFailed
} from "./hud.js";
import { initInput } from "./input.js";
import {
  initJournalWorkshopListeners,
  renderLanternJournal,
  reportLanternJournalUnavailable,
  showQuestAtlas,
  syncPracticeOffer
} from "./journal-workshop.js";
import { openLevelPicker } from "./level-picker-bridge.js";
import {
  bindOfflineDeps,
  clearActiveRunRecoveryForIdentityChange
} from "./offline.js";
import {
  initPlayerController,
  learningDeckForNewQuest,
  playerController,
  readRunAccessConfig
} from "./player.js";
import { bindQuestSyncHandlers } from "./quest-sync-bridge.js";
import {
  bindRunLoopDeps,
  createFreshLocator,
  scheduleTick,
  startFreshRun,
  startRun,
  startSharedRun,
  togglePause,
  transition
} from "./run-loop.js";
import {
  initFirstLightAndRecordsListeners,
  loadRunFinishShell,
  openFirstLightOffer,
  renderRunRecords,
  setFirstLightClock
} from "./first-light-records.js";
import { shellState } from "./state.js";

/** @param {() => number} [now] */
async function boot(now = () => 0) {
  const locationSeed = seedFromLocation();
  const storedQuestProgress = loadQuestProgress();
  const normalizedLocationSeed =
    locationSeed === null ? null : normalizeSeed(locationSeed) || null;
  /** @type {{ seed: string, levelId: string, labyrinthNumber: number, atlasRegionId?: string, rulesetRevision?: string }} */
  const sharedLocationFacts = {
    seed: normalizedLocationSeed ?? "",
    levelId: getQuestLevel(levelFromLocation()).id,
    labyrinthNumber: labyrinthFromLocation() ?? 1
  };
  const sharedLocationRuleset =
    locationSeed === null
      ? null
      : rulesetFromLocation(sharedLocationFacts.labyrinthNumber) ??
        getClassicRunRuleset(sharedLocationFacts.labyrinthNumber);
  if (sharedLocationRuleset) {
    sharedLocationFacts.atlasRegionId = sharedLocationRuleset.atlasRegionId;
    sharedLocationFacts.rulesetRevision = sharedLocationRuleset.revision;
  }
  shellState.activeRunLocator =
    shellState.dailyRequest.status === "none" ? loadActiveRunLocator() : null;
  if (
    locationSeed !== null &&
    shellState.activeRunLocator &&
    !runLocatorMatches(shellState.activeRunLocator, sharedLocationFacts)
  ) {
    shellState.activeRunLocator = null;
  }
  if (
    shellState.dailyRequest.status === "none" &&
    shellState.activeRunLocator &&
    storedQuestProgress &&
    !shellState.activeRunLocator.pending &&
    (shellState.activeRunLocator.levelId !== storedQuestProgress.levelId ||
      shellState.activeRunLocator.labyrinthNumber !== storedQuestProgress.labyrinthNumber)
  ) {
    clearActiveRunLocator();
    shellState.activeRunLocator = null;
  }
  const locationLevel = getQuestLevel(
    locationSeed === null
      ? shellState.activeRunLocator?.levelId ?? storedQuestProgress?.levelId ?? "trail-scout"
      : levelFromLocation()
  );
  const locationLabyrinthNumber = locationSeed === null
    ? shellState.activeRunLocator?.labyrinthNumber ?? storedQuestProgress?.labyrinthNumber ?? 1
    : labyrinthFromLocation() ?? 1;
  const storedLocationMatches =
    storedQuestProgress?.levelId === locationLevel.id &&
    storedQuestProgress.labyrinthNumber === locationLabyrinthNumber;
  shellState.questProgress =
    storedQuestProgress && storedLocationMatches
      ? storedQuestProgress
      : createQuestProgress(
          locationLevel.id,
          locationLabyrinthNumber,
          undefined,
          learningDeckForNewQuest(storedQuestProgress)
        );
  shellState.currentLevel = getQuestLevel(shellState.questProgress.levelId);
  shellState.currentLabyrinthNumber = shellState.questProgress.labyrinthNumber;
  // A share link admits its revision from the current Offer, so the read comes first.
  // A plain boot reads nothing. A failed read keeps the remembered Offer state.
  const bootReadConfig = !shellState.activeRunLocator && Boolean(sharedLocationRuleset);
  if (bootReadConfig) {
    await readRunAccessConfig();
  }
  const initialRuleset =
    shellState.activeRunLocator
      ? normalizeRunRuleset(
          rulesetIdentityFromLocator(shellState.activeRunLocator),
          shellState.currentLabyrinthNumber
        )
      : sharedLocationRuleset
        ? admitNewRunRuleset(
            sharedLocationRuleset,
            shellState.currentLabyrinthNumber,
            undefined,
            SUCCESSOR_BY_REVISION
          ).ruleset
        : newRunRuleset(shellState.currentLabyrinthNumber, SUCCESSOR_BY_REVISION);
  // The engine loads before the first Run. A failed load shows the retry
  // notice, starts no Run, and lets the page become ready. Retry reloads the page.
  const engineReady = await ensureEngineOrShowNotice(
    (initialRuleset ?? getClassicRunRuleset(shellState.currentLabyrinthNumber))
      .revision
  );
  if (!engineReady) {
    return;
  }
  shellState.run = createRun(
    normalizedLocationSeed ?? shellState.activeRunLocator?.seed ?? createSeed(),
    {
      ...getLabyrinthConfig(shellState.currentLevel.id, shellState.currentLabyrinthNumber),
      ruleset:
        initialRuleset ?? getClassicRunRuleset(shellState.currentLabyrinthNumber)
    }
  );
  shellState.runActionLog = createRunActionLog();
  shellState.run.status = "paused";
  shellState.lanternJournal = createLanternJournal();

  initPlayerController({
    onAuthenticationChange: handleAuthenticationChange,
    onIdentityEnd: clearActiveRunRecoveryForIdentityChange,
    onJournalChange: (journal) => {
      shellState.lanternJournal = journal;
      void syncPracticeOffer();
      if (elements.journalDialog.open) {
        void renderLanternJournal().catch(reportLanternJournalUnavailable);
      }
    }
  });
  bindDailyHandlers({
    togglePause,
    startRun
  });
  bindQuestSyncHandlers({
    togglePause,
    startFreshRun,
    createFreshLocator
  });
  bindOfflineDeps({
    transition,
    syncChallengeDialog,
    loadChallengeQuestion,
    startFreshRun,
    renderRunRecords,
    now
  });
  bindRunLoopDeps({
    authorizeRunLocator,
    clearPostAnswerEchoLens,
    hideSkipWarning,
    loadRunFinishShell,
    syncChallengeDialog,
    syncDemoAccountAction,
    now
  });
  setFirstLightClock(now);

  renderAccessSettings(loadAccessSettings());
  queueMicrotask(() => {
    renderer.render(shellState.run);
  });

  shellState.runRecords = loadRunRecords(
    undefined,
    playerController.getAuthenticatedUserId()
  );
  shellState.bestEscapeRecord = bestEscape(shellState.runRecords);
  shellState.lastTick = now();
  shellState.previousAuthUserId = playerController.getAuthenticatedUserId();
  shellState.demoAccessPending = hasCompletedGuestDemo();
  /** The end-card state of the last Quest Run; a late sign-in restores it after the demo gate. */
  // Set before Unlock closes the dialog to resume a saved Run, so the owner
  // link close listener starts nothing more. Without a saved Run it stays false
  // and the listener opens the normal Run entry. A failed resume clears it.
  shellState.mustChooseLevel =
    shellState.dailyRequest.status === "none" &&
    locationSeed === null &&
    shellState.activeRunLocator === null &&
    storedQuestProgress === null;
  shellState.firstLightEntryPending =
    shellState.mustChooseLevel &&
    !shellState.demoAccessPending &&
    shouldOfferFirstLight();
  /** @type {ReturnType<typeof saveQuestProgress> | null} */
  let bootQuestSave = null;
  if (
    shellState.dailyRequest.status === "none" &&
    !shellState.mustChooseLevel &&
    !shellState.activeRunLocator?.pending
  ) {
    bootQuestSave = saveQuestProgress(shellState.questProgress);
    shellState.questProgress = bootQuestSave.progress;
  }

  /** @param {boolean} [skipLifetimeReturn] true after a Lifetime view that never loaded */
  async function initializeRunEntry(skipLifetimeReturn = false) {
    if (rawDailyParam !== null) {
      const dailyShell = await ensureDailyShell();
      if (!dailyShell) {
        announce("Daily Labyrinth is unavailable. Choose Daily to retry.");
        showEvent("Daily Labyrinth is unavailable. Choose Daily to retry.");
        return;
      }
      shellState.dailyRequest = dailyShell.resolveDailyRequest(rawDailyParam);
      if (shellState.dailyRequest.status === "current") {
        await dailyShell.startDailyRun();
        return;
      }
      if (shellState.dailyRequest.status === "expired") {
        document.body.dataset.runMode = "daily";
        updateInterface();
        dailyShell.openDailyDialog();
        return;
      }
    }
    // The kept Checkout Session waits for the next Unlock, so Run entry must not confirm it again.
    if (!skipLifetimeReturn && !(await resolveLifetimeReturn())) {
      shellState.firstLightEntryPending = false;
      return;
    }
    if (shellState.lifetimeReturnConfirmed && shellState.activeRunLocator !== null) {
      await resumePendingRun();
      return;
    }
    if (locationSeed !== null || shellState.activeRunLocator !== null) {
      const locator = shellState.activeRunLocator;
      if (new URL(window.location.href).searchParams.get("postcard") === "1") {
        const { parseEchoPostcard } = await import("../echo-postcard.js");
        shellState.echoPostcardRequest = parseEchoPostcard(new URL(window.location.href));
      }
      const sharedParametersNeedNotice =
        locationSeed !== null && hasInvalidSharedParameters();
      await startSharedRun(
        normalizedLocationSeed ?? locator?.seed ?? shellState.run.seed,
        shellState.currentLevel.id,
        shellState.currentLabyrinthNumber,
        sharedParametersNeedNotice,
        locator?.runId,
        locator
          ? rulesetIdentityFromLocator(locator)
          : sharedLocationRuleset,
        bootReadConfig
      );
      return;
    }
    if (storedQuestProgress !== null) {
      if (storedQuestProgress.complete) {
        shellState.completedQuestIdle = true;
        updateInterface();
        announce("Quest complete. Your restored Echo Atlas has all five Sigils.");
        showEvent("Quest complete. Open the Atlas or start a New Quest.");
        return;
      }
      await startFreshRun();
      return;
    }
    if (shellState.mustChooseLevel) {
      if (shellState.firstLightEntryPending) {
        openFirstLightOffer();
        return;
      }
      await openLevelPicker(true);
    }
  }

  setAccessAuthHooks({
    initializeRunEntry,
    renderRunRecords
  });

  initInput();
  initChallengeListeners();
  initAccessAuthListeners();
  initJournalWorkshopListeners();
  initFirstLightAndRecordsListeners();

  const gameReady = initializeRunEntry().then(() => {
    if (bootQuestSave && !bootQuestSave.saved) {
      warnStorageSaveFailed(bootQuestSave.reason, "Quest progress");
    }
  });
  void gameReady
    .then(() => {
      if (new URL(window.location.href).searchParams.has("atlas")) {
        void showQuestAtlas(elements.atlasButton);
      }
    })
    .catch(() => {});
  void playerController.isAuthenticated().then(handleAuthenticationChange);
  // The verification label belongs to the local Run Record, so it appears with
  // the Record on boot rather than waiting for a reconnect that may not come.
  scheduleTick();

  return gameReady;
}

export { boot };
