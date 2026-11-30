import {
  getDefaultLearningDeckOption,
  getPublishedLearningDeckOption
} from "../../questions/learning-deck-catalog.js";
import { getDifficultyBand } from "../../questions/quest-levels.js";
import { createPlayerApiClient } from "../../player/player-client.js";
import { createPlayerController } from "../../player/player-controller.js";
import { elements } from "./elements.js";
import { readRequired, shellState } from "./state.js";

/**
 * @type {{
 *   onAuthenticationChange: (signedIn: boolean) => void,
 *   onIdentityEnd: () => Promise<unknown>,
 *   onJournalChange: (journal: typeof shellState.lanternJournal) => void
 * }}
 */
const playerHooks = {
  onAuthenticationChange: () => {},
  onIdentityEnd: async () => {},
  onJournalChange: () => {}
};

/** A slow config read must not hold the first Run for the full client timeout. */
const BOOT_CONFIG_TIMEOUT_MS = 3000;

/** @type {ReturnType<typeof createPlayerController>} */
let playerController = /** @type {any} */ (null);

/**
 * Initializes `playerController` after `shellState.run` exists so boot
 * partition/leaderboard reads never observe uninitialized Run state.
 *
 * @param {typeof playerHooks} hooks
 */
function initPlayerController(hooks) {
  Object.assign(playerHooks, hooks);
  playerController = createPlayerController({
    getScorePartition: () => {
      const activeRun = readRequired("run");
      return {
        atlasRegionId: activeRun.ruleset.atlasRegionId,
        rulesetRevision: activeRun.ruleset.revision,
        regionLabel: getDifficultyBand(shellState.currentLabyrinthNumber).label,
        rulesetLabel: activeRun.ruleset.label
      };
    },
    onAuthenticationChange: (signedIn) => playerHooks.onAuthenticationChange(signedIn),
    onIdentityEnd: () => playerHooks.onIdentityEnd(),
    onJournalChange: (journal) => playerHooks.onJournalChange(journal),
    onJournalStatusChange: (message) => {
      shellState.lanternJournalStatus = message;
      elements.journalStatus.textContent = message;
    }
  });
  return playerController;
}

/**
 * A Quest replaced without the picker keeps the Explorer's standing Deck
 * choice, pinned to that Deck's current published revision.
 *
 * @param {{ learningDeckId?: string } | null | undefined} source
 */
function learningDeckForNewQuest(source) {
  return (
    getPublishedLearningDeckOption(source?.learningDeckId) ??
    getDefaultLearningDeckOption()
  );
}

function currentLearningDeckOption() {
  // Resolved by Deck, not by revision: a Quest keeps the revision it pinned,
  // so a republished Deck must still name itself truthfully while rendering.
  const learningDeck = getPublishedLearningDeckOption(
    shellState.questProgress.learningDeckId
  );
  if (!learningDeck) {
    throw new Error("Current Quest Learning Deck is unavailable.");
  }
  return learningDeck;
}

/** @param {{ id: string, topicId: string, learningObjectiveId: string, difficultyBand: string }} question @param {"correct" | "wrong" | "hint" | "skip"} outcome */
function recordLearningOutcome(question, outcome) {
  !shellState.offlineContinuityActive && playerController.recordLearningOutcome(question, outcome);
}

// A failed config read keeps the last remembered Offer state.
// Boot reads the public config before the controller exists, so a bare client answers.
const readRunAccessConfig = () =>
  (playerController ?? createPlayerApiClient({ timeoutMs: BOOT_CONFIG_TIMEOUT_MS }))
    .getRunAccessConfig()
    .catch(() => {});

function recordCurrentSkip() {
  if (shellState.run.challenge?.question && !shellState.activeFirstLight) {
    recordLearningOutcome(shellState.run.challenge.question, "skip");
  }
}

export {
  currentLearningDeckOption,
  initPlayerController,
  learningDeckForNewQuest,
  playerController,
  readRunAccessConfig,
  recordCurrentSkip,
  recordLearningOutcome
};
