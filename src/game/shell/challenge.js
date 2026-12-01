import { getFirstLightQuestion } from "../first-light.js";
import { rememberQuestion, saveQuestProgress } from "../quest-progress.js";
import { getDefaultLearningDeckOption } from "../../questions/learning-deck-catalog.js";
import { getBundledQuestion } from "../../questions/question-bank.js";
import { normalizeQuestion } from "../../questions/question-contract.js";
import { activeRegionTheme } from "./audio.js";
import { ensureDailyShell } from "./daily.js";
import { canvas, elements } from "./elements.js";
import {
  announce,
  lazyShellView,
  openDialog,
  updateInterface,
  warnStorageSaveFailed
} from "./hud.js";
import {
  currentLearningDeckOption,
  recordCurrentSkip,
  recordLearningOutcome
} from "./player.js";
import { transition } from "./run-loop.js";
import { readRequired, shellState } from "./state.js";

const MIXED_FALLBACK_KEY = "echo-maze:quest-mixed-fallback:v1";

/**
 * The notice element is written on every exit path, so a previous Quest's
 * banner can never survive into an unrelated Challenge.
 *
 * @param {string} notice
 */
function renderMixedTrailNotice(notice) {
  elements.challengeNotice.textContent = notice;
  elements.challengeNotice.hidden = !notice;
}

/**
 * A focused Deck publishes a finite reviewed pool per Region, so a Quest
 * always outruns it and continues on Mixed Trail content. The Explorer hears
 * that once per Quest — the Deck they chose does not change.
 *
 * Claiming is a side effect: the first call for a Quest records the marker and
 * returns the notice, every later call returns "". Call it only for the
 * response actually shown, never speculatively inside the retry loop.
 */
function claimMixedTrailNotice() {
  try {
    if (localStorage.getItem(MIXED_FALLBACK_KEY) === shellState.questProgress.questId) {
      return "";
    }
    localStorage.setItem(MIXED_FALLBACK_KEY, shellState.questProgress.questId);
  } catch {
    // Storage refusal must not silence the notice, only its memory.
  }
  return `${currentLearningDeckOption().label} is out of reviewed Questions here. Mixed Trail continues this Quest.`;
}

const QUESTION_FETCH_TIMEOUT_MS = 8000;
let renderedChoiceKey = "";

function renderChallengeRecoveryControls() {
  renderedChoiceKey = "";
  const retryBtn = document.createElement("button");
  retryBtn.type = "button";
  retryBtn.className = "secondary-button";
  retryBtn.dataset.challengeRetry = "true";
  retryBtn.textContent = "Retry question";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "secondary-button";
  closeBtn.dataset.challengeClose = "true";
  closeBtn.textContent = "Close";
  elements.challengeChoices.replaceChildren(retryBtn, closeBtn);
}

function syncChallengeDialog() {
  if (shellState.run.status === "challenge") {
    shellState.questionNarrationPromise ??= import(
      "../../learning/question-narration.js"
    )
      .then((module) => module.ensureQuestionNarration())
      .catch(() => null);
  }
  if (shellState.run.status !== "challenge" || !shellState.run.challenge) {
    renderedChoiceKey = "";
    shellState.stagedGateWardenId = null;
    shellState.gateStagingComplete = false;
    elements.gateStagingSkip.hidden = true;
    shellState.hintVisible = false;
    hideSkipWarning();
    if (elements.challengeDialog.open) {
      elements.challengeDialog.close();
      canvas.focus({ preventScroll: true });
    }
    return;
  }

  openDialog(elements.challengeDialog);

  const isGateWarden = shellState.run.challenge.kind === "gate-warden";
  if (isGateWarden && shellState.stagedGateWardenId !== shellState.run.challenge.wardenId) {
    shellState.stagedGateWardenId = shellState.run.challenge.wardenId;
    shellState.gateStagingComplete = false;
  }
  elements.challengeDialog.dataset.kind = isGateWarden
    ? "gate-warden"
    : "warden";
  elements.challengeKicker.textContent = isGateWarden
    ? "Gate Warden challenge"
    : "Warden challenge";
  elements.challengeTitle.textContent = isGateWarden
    ? "The Gate Warden seals the way."
    : "A Warden blocks the path.";
  // A-43: the copy states the cost. Generation 1 keeps one free Skip.
  elements.challengePromise.textContent = `${
    isGateWarden
      ? "Answer correctly to break the seal. Then step through the Gate."
      : "Answer correctly and the Warden stands down."
  } A wrong answer ${shellState.run.freeQuestionSkipAvailable ? "" : "or a Skip "}costs 1 Vitality.`;

  const { question, feedback } = shellState.run.challenge;
  elements.challengeFeedback.classList.toggle(
    "is-wrong",
    feedback?.kind === "wrong"
  );
  elements.challengeFeedback.classList.toggle(
    "is-skipped",
    feedback?.kind === "skipped"
  );
  elements.challengeFeedback.textContent = feedback
    ? `${feedback.message} ${feedback.explanation}`
    : "Think carefully. Your timer is paused.";

  if (!question) {
    renderedChoiceKey = "";
    shellState.hintVisible = false;
    hideSkipWarning();
    elements.challengeQuestion.textContent = feedback
      ? "The Warden draws a new question…"
      : "Preparing your question…";
    elements.challengeChoices.replaceChildren();
    elements.hintButton.disabled = true;
    elements.hintButton.setAttribute("aria-expanded", "false");
    elements.questionHint.hidden = true;
    elements.questionHint.textContent = "";
    elements.skipQuestion.disabled = true;
    elements.skipQuestion.hidden = shellState.activeFirstLight;
    elements.challengeSource.textContent = "Opening the question scroll…";
    if (
      shellState.deferChallengeQuestionForLens &&
      feedback?.kind === "wrong"
    ) {
      elements.challengeQuestion.textContent =
        "Review the explanation, then continue when you are ready.";
      elements.challengeSource.textContent =
        "Your timer stays paused. Reviewing does not change this Run.";
      elements.gateStagingSkip.hidden = true;
      return;
    }
    clearPostAnswerEchoLens();
    if (isGateWarden && !shellState.gateStagingComplete) {
      const theme = activeRegionTheme();
      elements.challengeKicker.textContent =
        `${theme?.wardenGuild ?? "Gate Warden"} entrance`;
      elements.challengeQuestion.textContent =
        "The universal diamond crest marks the Gate Warden. The timer is paused.";
      elements.challengeSource.textContent =
        "Skip the entrance whenever you are ready. No Run state changes.";
      elements.gateStagingSkip.hidden = false;
      elements.gateStagingSkip.textContent = "Skip entrance · Begin challenge";
      requestAnimationFrame(() =>
        elements.gateStagingSkip.focus({ preventScroll: true })
      );
      return;
    }
    elements.gateStagingSkip.hidden = true;
    void loadChallengeQuestion();
    return;
  }

  shellState.deferChallengeQuestionForLens = false;
  clearPostAnswerEchoLens();
  elements.challengeQuestion.textContent = question.prompt;
  elements.hintButton.disabled = false;
  elements.hintButton.textContent =
    shellState.run.challenge.hintRevealed && shellState.hintVisible ? "Hide Hint" : "Show Hint";
  elements.hintButton.setAttribute(
    "aria-expanded",
    String(shellState.run.challenge.hintRevealed && shellState.hintVisible)
  );
  elements.questionHint.hidden = !shellState.run.challenge.hintRevealed || !shellState.hintVisible;
  elements.questionHint.textContent =
    shellState.run.challenge.hintRevealed && shellState.hintVisible
    ? question.hint
    : "";
  const firstLightNeedsHint =
    shellState.activeFirstLight && !shellState.run.challenge.hintRevealed;
  elements.skipQuestion.hidden = shellState.activeFirstLight;
  elements.skipQuestion.disabled = shellState.activeFirstLight;
  elements.skipQuestion.textContent = shellState.run.freeQuestionSkipAvailable
    ? "Skip free"
    : "Skip · 1 Vitality";
  const nextChoiceKey = `${question.id}:${firstLightNeedsHint ? "gated" : "open"}`;
  if (
    renderedChoiceKey !== nextChoiceKey ||
    elements.challengeChoices.querySelector("[data-challenge-retry]")
  ) {
    renderedChoiceKey = nextChoiceKey;
    elements.challengeChoices.replaceChildren(
      ...(firstLightNeedsHint ? [] : question.choices).map((choice) => {
        const button = document.createElement("button");
        const marker = document.createElement("span");
        const label = document.createElement("strong");
        button.type = "button";
        button.className = "challenge-choice";
        button.dataset.answer = choice.id;
        marker.textContent = choice.id.toUpperCase();
        marker.setAttribute("aria-hidden", "true");
        label.textContent = choice.label;
        button.append(marker, label);
        return button;
      })
    );
    requestAnimationFrame(() => {
      (firstLightNeedsHint
        ? elements.hintButton
        : elements.challengeQuestion
      ).focus({ preventScroll: true });
    });
  }
}

/**
 * @param {HTMLDetailsElement} details
 * @param {HTMLElement} content
 */
function hideEchoLens(details, content) {
  details.open = false;
  details.hidden = true;
  content.replaceChildren();
  delete content.dataset.presentation;
}

function clearPostAnswerEchoLens() {
  shellState.echoLensRequestId += 1;
  hideEchoLens(elements.echoLens, elements.echoLensContent);
  hideEchoLens(
    elements.challengeEchoLens,
    elements.challengeEchoLensContent
  );
  elements.challengeLensPanel.hidden = true;
}

const loadEchoLensShell = lazyShellView(
  () => import("./challenge-echo-lens.js"),
  () =>
    import(
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      "./challenge-echo-lens.js?retry=1"
    ),
  "Echo Lens"
);

/**
 * @param {unknown} rawQuestion
 * @param {"trail" | "challenge"} placement
 */
async function showPostAnswerEchoLens(rawQuestion, placement) {
  let question;
  try {
    question = normalizeQuestion(rawQuestion);
  } catch {
    return;
  }
  if (!question.reviewedRevisionId || !question.echoLens) {
    return;
  }
  const requestId = ++shellState.echoLensRequestId;
  const shell = await loadEchoLensShell();
  if (requestId !== shellState.echoLensRequestId) {
    return;
  }
  if (!shell) {
    // With no Echo Lens, a deferred challenge goes on to its next question.
    if (placement === "challenge") continueAfterEchoLens();
    return;
  }
  await shell.renderPostAnswerEchoLens(
    { elements, shellState, announce },
    question,
    placement,
    requestId
  );
}

function continueAfterEchoLens() {
  shellState.deferChallengeQuestionForLens = false;
  clearPostAnswerEchoLens();
  elements.challengeQuestion.textContent = "Preparing your next question…";
  elements.challengeSource.textContent =
    "Opening the next reviewed question scroll…";
  void loadChallengeQuestion();
}

function showSkipWarning() {
  if (shellState.run.status !== "challenge" || !shellState.run.challenge?.question) {
    return;
  }
  elements.skipWarningText.textContent =
    shellState.run.explorer.vitality === 1
      ? "This skip uses your last Vitality and will end this Labyrinth."
      : "Skipping costs 1 Vitality.";
  elements.skipWarning.hidden = false;
  elements.skipConfirm.focus();
}

function hideSkipWarning() {
  elements.skipWarning.hidden = true;
}

/**
 * @param {boolean} openedBeforeAwait
 * @param {{ seed: string, levelId: string, labyrinthNumber: number, wardenId: number, attempt: number }} challengeSnapshot
 * @param {string} key
 * @param {number} requestSeq
 */
function isStaleChallengeRequest(
  openedBeforeAwait,
  challengeSnapshot,
  key,
  requestSeq
) {
  return (
    shellState.run.status !== "challenge" ||
    !shellState.run.challenge ||
    Boolean(shellState.run.challenge.question) ||
    (openedBeforeAwait && !elements.challengeDialog.open) ||
    challengeSnapshot.seed !== shellState.run.seed ||
    challengeSnapshot.levelId !== shellState.currentLevel.id ||
    challengeSnapshot.labyrinthNumber !== shellState.currentLabyrinthNumber ||
    challengeSnapshot.wardenId !== shellState.run.challenge.wardenId ||
    challengeSnapshot.attempt !== shellState.run.challenge.attempt ||
    shellState.questionRequestKey !== key ||
    shellState.questionRequestSeq !== requestSeq ||
    shellState.offlineContinuityActive
  );
}

const loadQuestionLoop = lazyShellView(
  () => import("./challenge-question-loop.js"),
  () =>
    import(
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      "./challenge-question-loop.js?retry=1"
    ),
  "Question service"
);

async function loadChallengeQuestion() {
  const openedBeforeAwait = elements.challengeDialog.open;
  // Scoped to this Question: re-rendering the dialog must not drop the notice,
  // and the next Question must not repeat it.
  renderMixedTrailNotice("");
  if (shellState.run.status !== "challenge" || !shellState.run.challenge) {
    return;
  }
  if (shellState.activeFirstLight) {
    const key = [
      "first-light",
      shellState.run.seed,
      shellState.run.challenge.wardenId,
      shellState.run.challenge.attempt
    ].join(":");
    if (shellState.questionRequestKey === key) {
      return;
    }
    shellState.questionRequestKey = key;
    const question = getFirstLightQuestion(shellState.run.challenge);
    elements.challengeSource.textContent =
      "First Light uses one reviewed question card from the game.";
    transition({ type: "provide-question", question });
    return;
  }
  const challengeSnapshot = {
    questId: readRequired("questProgress").questId,
    levelId: shellState.currentLevel.id,
    seed: shellState.run.seed,
    wardenId: shellState.run.challenge.wardenId,
    attempt: shellState.run.challenge.attempt,
    challengeKind: /** @type {"warden" | "gate-warden"} */ (
      shellState.run.challenge.kind === "gate-warden" ? "gate-warden" : "warden"
    ),
    labyrinthNumber: shellState.currentLabyrinthNumber,
    questionOrdinal: shellState.questProgress.nextQuestionOrdinal
  };
  const key = questionRequestIdentifier(challengeSnapshot);
  if (shellState.questionRequestKey === key) {
    return;
  }
  shellState.questionRequestKey = key;
  const requestSeq = ++shellState.questionRequestSeq;

  if (shellState.offlineContinuityActive) {
    shellState.offlineContinuityBridgePromise?.then((bridge) =>
      bridge.loadQuestion(challengeSnapshot, key, shellState.questProgress.usedQuestionIds)
    )
      .catch(() => {});
    return;
  }

  if (shellState.activeDaily) {
    const dailyShell = shellState.loadedDailyShell ?? (await ensureDailyShell());
    if (isStaleChallengeRequest(openedBeforeAwait, challengeSnapshot, key, requestSeq)) {
      return;
    }
    if (!dailyShell) {
      elements.challengeSource.textContent =
        "Daily question service is unavailable. Try again.";
      renderChallengeRecoveryControls();
      return;
    }
    const question = dailyShell.nextQuestion(shellState.activeDaily);
    elements.challengeSource.textContent =
      "Today’s reviewed Daily question card is ready.";
    transition({ type: "provide-question", question });
    return;
  }

  const loop = await loadQuestionLoop();
  if (!loop) {
    if (isStaleChallengeRequest(openedBeforeAwait, challengeSnapshot, key, requestSeq)) {
      return;
    }
    elements.challengeSource.textContent =
      "Question service is unavailable. Try again.";
    renderChallengeRecoveryControls();
    return;
  }
  await loop.acceptNextQuestion(
    {
      elements,
      shellState,
      readRequired,
      normalizeQuestion,
      getBundledQuestion,
      getDefaultLearningDeckOption,
      saveQuestProgress,
      rememberQuestion,
      warnStorageSaveFailed,
      transition,
      isStaleChallengeRequest,
      renderChallengeRecoveryControls,
      renderMixedTrailNotice,
      claimMixedTrailNotice,
      QUESTION_FETCH_TIMEOUT_MS
    },
    challengeSnapshot,
    key,
    requestSeq,
    openedBeforeAwait
  );
}

/**
 * @param {{
 *   levelId: string,
 *   seed: string,
 *   wardenId: number,
 *   attempt: number,
 *   challengeKind: "warden" | "gate-warden",
 *   labyrinthNumber: number,
 *   questionOrdinal: number,
 *   questId?: string
 * }} request
 */
function questionRequestIdentifier(request) {
  return [
    request.questId ?? "quest-i",
    request.levelId,
    request.seed,
    request.wardenId,
    request.attempt,
    request.challengeKind,
    request.labyrinthNumber,
    request.questionOrdinal
  ].join(":");
}

function initChallengeListeners() {
  elements.challengeDialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    if (!shellState.run.challenge?.question) {
      elements.challengeDialog.close();
    }
  });
  elements.challengeDialog.addEventListener("close", () => {
    if (shellState.run.status === "challenge") {
      shellState.questionRequestKey = "";
      shellState.questionRequestSeq += 1;
      updateInterface();
      if (!document.querySelector("dialog[open]")) {
        (!elements.pause.disabled ? elements.pause : canvas).focus({
          preventScroll: true
        });
      }
    }
  });
  elements.challengeChoices.addEventListener("click", (event) => {
    const recoveryButton =
      event.target instanceof Element
        ? event.target.closest("button[data-challenge-retry], button[data-challenge-close]")
        : null;
    if (recoveryButton instanceof HTMLButtonElement) {
      if (recoveryButton.dataset.challengeRetry === "true") {
        if (recoveryButton.disabled) {
          return;
        }
        recoveryButton.disabled = true;
        shellState.questionRequestKey = "";
        elements.challengeSource.textContent = "Retrying question card…";
        void loadChallengeQuestion();
        return;
      }
      if (recoveryButton.dataset.challengeClose === "true") {
        elements.challengeDialog.close();
        updateInterface();
        (!elements.pause.disabled ? elements.pause : canvas).focus({
          preventScroll: true
        });
        return;
      }
    }
    const button =
      event.target instanceof Element
        ? event.target.closest("button[data-answer]")
        : null;
    if (!(button instanceof HTMLButtonElement) || !button.dataset.answer) {
      return;
    }
    if (shellState.activeFirstLight && !shellState.run.challenge?.hintRevealed) {
      return;
    }

    const question = shellState.run.challenge?.question;
    const correct = button.dataset.answer === question?.answerId;
    if (question && !shellState.activeFirstLight) {
      recordLearningOutcome(question, correct ? "correct" : "wrong");
    }
    clearPostAnswerEchoLens();
    let hasReviewedEchoLens = false;
    if (question) {
      try {
        const reviewedQuestion = normalizeQuestion(question);
        hasReviewedEchoLens = Boolean(
          reviewedQuestion.reviewedRevisionId && reviewedQuestion.echoLens
        );
      } catch {
        hasReviewedEchoLens = false;
      }
    }
    shellState.deferChallengeQuestionForLens =
      hasReviewedEchoLens && !correct && !shellState.activeFirstLight;
    transition({
      type: "answer-question",
      answerId: button.dataset.answer
    });
    if (question && !shellState.activeFirstLight) {
      void showPostAnswerEchoLens(
        question,
        shellState.deferChallengeQuestionForLens ? "challenge" : "trail"
      );
    }
  });
  elements.challengeEchoLensContinue.addEventListener("click", continueAfterEchoLens);
  elements.hintButton.addEventListener("click", () => {
    if (shellState.run.challenge?.hintRevealed) {
      shellState.hintVisible = !shellState.hintVisible;
      syncChallengeDialog();
      return;
    }
    shellState.hintVisible = true;
    if (shellState.run.challenge?.question && !shellState.activeFirstLight) {
      recordLearningOutcome(shellState.run.challenge.question, "hint");
    }
    transition({ type: "reveal-hint" });
  });
  elements.skipQuestion.addEventListener("click", () => {
    if (shellState.activeFirstLight) {
      return;
    }
    if (shellState.run.freeQuestionSkipAvailable) {
      recordCurrentSkip();
      transition({ type: "skip-question" });
      return;
    }
    showSkipWarning();
  });
  elements.skipCancel.addEventListener("click", () => {
    hideSkipWarning();
    elements.skipQuestion.focus();
  });
  elements.skipConfirm.addEventListener("click", () => {
    if (shellState.activeFirstLight) {
      return;
    }
    hideSkipWarning();
    recordCurrentSkip();
    transition({ type: "skip-question" });
  });
  elements.gateStagingSkip.addEventListener("click", () => {
    shellState.gateStagingComplete = true;
    elements.gateStagingSkip.hidden = true;
    syncChallengeDialog();
  });
}

export {
  claimMixedTrailNotice,
  clearPostAnswerEchoLens,
  hideEchoLens,
  hideSkipWarning,
  initChallengeListeners,
  loadChallengeQuestion,
  MIXED_FALLBACK_KEY,
  questionRequestIdentifier,
  renderMixedTrailNotice,
  showPostAnswerEchoLens,
  showSkipWarning,
  syncChallengeDialog
};
