const MIXED_FALLBACK_KEY = "echo-maze:quest-mixed-fallback:v1";

/**
 * A focused Deck publishes a finite reviewed pool per Region, so a Quest
 * always outruns it and continues on Mixed Trail content. The Explorer hears
 * that once per Quest — the Deck they chose does not change.
 *
 * Claiming is a side effect: the first call for a Quest records the marker and
 * returns the notice, every later call returns "". Call it only for the
 * response actually shown, never speculatively inside the retry loop.
 *
 * @param {string} questId
 * @param {string} deckLabel
 */
function claimMixedTrailNotice(questId, deckLabel) {
  try {
    if (localStorage.getItem(MIXED_FALLBACK_KEY) === questId) {
      return "";
    }
    localStorage.setItem(MIXED_FALLBACK_KEY, questId);
  } catch {
    // Storage refusal must not silence the notice, only its memory.
  }
  return `${deckLabel} is out of reviewed Questions here. Mixed Trail continues this Quest.`;
}

/**
 * Fetches the next Warden question, falls back to the bundled card, and hands
 * the accepted one to the Run. Loaded at the first Warden contact, so the main
 * game chunk does not carry it. The caller passes its modules in: a static
 * import here would hoist them into a shared chunk that loads before ready.
 *
 * @param {Record<string, any>} deps
 * @param {{ questId: string, levelId: string, seed: string, wardenId: number, attempt: number, challengeKind: "warden" | "gate-warden", labyrinthNumber: number, questionOrdinal: number }} challengeSnapshot
 * @param {string} key
 * @param {number} requestSeq
 * @param {boolean} openedBeforeAwait
 */
async function acceptNextQuestion(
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
    currentLearningDeckOption,
    QUESTION_FETCH_TIMEOUT_MS
  },
  challengeSnapshot,
  key,
  requestSeq,
  openedBeforeAwait
) {
  let acceptedQuestion = null;
  let acceptedOrdinal = challengeSnapshot.questionOrdinal;
  let acceptedSource = "bundled";
  let acceptedDeckSource = "mixed";
  let questionServiceFailed = false;
  for (let offset = 0; offset < 20; offset += 1) {
    const request = {
      ...challengeSnapshot,
      questionOrdinal: challengeSnapshot.questionOrdinal + offset,
      challengeKind: /** @type {"warden" | "gate-warden"} */ (
        offset === 0 &&
          challengeSnapshot.attempt === 0 &&
          challengeSnapshot.challengeKind === "gate-warden"
          ? "gate-warden"
          : "warden"
      )
    };
    let question = null;
    let source = "bundled";
    let deckSource;
    if (!questionServiceFailed) {
      const controller = new AbortController();
      const timeoutId = setTimeout(
        () => controller.abort(),
        QUESTION_FETCH_TIMEOUT_MS
      );
      try {
        // The Quest's used-Question ledger travels with the request: it is the
        // only way the service knows which of a focused Region's finite
        // reviewed pool this Quest has already spent. It carries Question
        // identifiers only, never answers.
        const response = await fetch("/api/question", {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            levelId: request.levelId,
            seed: request.seed,
            wardenId: request.wardenId,
            attempt: request.attempt,
            labyrinthNumber: request.labyrinthNumber,
            questionOrdinal: request.questionOrdinal,
            challengeKind: request.challengeKind,
            questId: readRequired("questProgress").questId,
            learningDeckId: shellState.questProgress.learningDeckId,
            learningDeckRevision: shellState.questProgress.learningDeckRevision,
            usedQuestionIds: shellState.questProgress.usedQuestionIds
          })
        });
        if (!response.ok) {
          throw new Error("Question service unavailable.");
        }
        const payload = await response.json();
        question = normalizeQuestion(payload.question);
        source = payload.source;
        deckSource = payload.learningDeckSource ?? "mixed";
      } catch {
        questionServiceFailed = true;
      } finally {
        clearTimeout(timeoutId);
      }
    }
    if (!question) {
      question = getBundledQuestion(request);
      // The service could not answer, so this card is ordinary Mixed content
      // whatever Deck the Quest is on. Saying so keeps the Deck label honest.
      deckSource =
        shellState.questProgress.learningDeckId === getDefaultLearningDeckOption().deckId
          ? "mixed"
          : "mixed-fallback";
    }

    if (!shellState.questProgress.usedQuestionIds.includes(question.id)) {
      acceptedQuestion = question;
      acceptedOrdinal = request.questionOrdinal;
      acceptedSource = source;
      acceptedDeckSource = deckSource ?? "mixed";
      break;
    }
  }

  if (
    isStaleChallengeRequest(openedBeforeAwait, challengeSnapshot, key, requestSeq)
  ) {
    return;
  }
  if (!acceptedQuestion) {
    elements.challengeSource.textContent =
      "No fresh question card was available. Start a new Quest to reset the Question deck.";
    renderChallengeRecoveryControls();
    return;
  }

  const questSave = saveQuestProgress(
    rememberQuestion(shellState.questProgress, acceptedQuestion.id, acceptedOrdinal)
  );
  shellState.questProgress = questSave.progress;
  if (!questSave.saved) {
    warnStorageSaveFailed(questSave.reason, "Quest progress");
  }

  elements.challengeSource.textContent = {
    bundled: "A trusty question card is ready."
  }[acceptedSource] ?? "Your question is ready.";
  renderMixedTrailNotice(
    acceptedDeckSource === "mixed-fallback"
      ? claimMixedTrailNotice(shellState.questProgress.questId, currentLearningDeckOption().label)
      : ""
  );
  transition({ type: "provide-question", question: acceptedQuestion });
}

export { acceptNextQuestion };
