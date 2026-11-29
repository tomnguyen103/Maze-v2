import {
  getDefaultLearningDeckOption,
  getPublishedLearningDeckOption
} from "../../questions/learning-deck-catalog.js";
import { getDifficultyBand } from "../../questions/quest-levels.js";
import { createPlayerController } from "../../player/player-controller.js";
import { elements, renderer } from "./elements.js";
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

/** @param {typeof playerHooks} hooks */
function setPlayerHooks(hooks) {
  Object.assign(playerHooks, hooks);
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

const playerController = createPlayerController({
  getScorePartition: () => {
    const activeRun = readRequired("run");
    return {
      atlasRegionId: activeRun.ruleset.atlasRegionId,
      rulesetRevision: activeRun.ruleset.revision,
      regionLabel: getDifficultyBand(shellState.currentLabyrinthNumber).label,
      rulesetLabel: activeRun.ruleset.label
    };
  },
  onPaletteChange: () => renderer.render(readRequired("run")),
  onAuthenticationChange: (signedIn) => playerHooks.onAuthenticationChange(signedIn),
  onIdentityEnd: () => playerHooks.onIdentityEnd(),
  onJournalChange: (journal) => playerHooks.onJournalChange(journal),
  onJournalStatusChange: (message) => {
    shellState.lanternJournalStatus = message;
    elements.journalStatus.textContent = message;
  }
});

/** @param {{ id: string, topicId: string, learningObjectiveId: string, difficultyBand: string }} question @param {"correct" | "wrong" | "hint" | "skip"} outcome */
function recordLearningOutcome(question, outcome) {
  !shellState.offlineContinuityActive && playerController.recordLearningOutcome(question, outcome);
}

function recordCurrentSkip() {
  if (shellState.run.challenge?.question && !shellState.activeFirstLight) {
    recordLearningOutcome(shellState.run.challenge.question, "skip");
  }
}

export {
  currentLearningDeckOption,
  learningDeckForNewQuest,
  playerController,
  recordCurrentSkip,
  recordLearningOutcome,
  setPlayerHooks
};
