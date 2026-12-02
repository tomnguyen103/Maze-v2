import { normalizeQuestion } from "./question-contract.js";
import { reviewedContentDigest } from "./reviewed-content-hash.js";

/**
 * Keep the exact Reviewed Question Revision contract in one place. Both the
 * bundled Mixed source and focused Learning Deck content use this digest.
 *
 * @param {unknown} rawQuestion
 * @param {unknown} [echoLens]
 */
export function reviewedQuestionContentDigest(
  rawQuestion,
  echoLens = undefined
) {
  const question = normalizeQuestion(rawQuestion);
  return reviewedContentDigest({
    id: question.id,
    prompt: question.prompt,
    choices: question.choices,
    answerId: question.answerId,
    hint: question.hint,
    explanation: question.explanation,
    difficultyBand: question.difficultyBand,
    difficultyRank: question.difficultyRank,
    topicId: question.topicId,
    learningObjectiveId: question.learningObjectiveId,
    echoLens: echoLens === undefined ? question.echoLens ?? null : echoLens
  });
}

/**
 * This digest deliberately excludes IDs and difficulty metadata. It proves
 * that a coverage count contains distinct child-visible reviewed content,
 * rather than one card relabeled several times.
 *
 * @param {unknown} rawQuestion
 */
export function reviewedQuestionPresentationDigest(rawQuestion) {
  const question = normalizeQuestion(rawQuestion);
  const correctLabel = question.choices.find(
    (choice) => choice.id === question.answerId
  )?.label;
  return reviewedContentDigest({
    prompt: question.prompt,
    choiceLabels: question.choices.map(({ label }) => label).sort(),
    correctLabel,
    hint: question.hint,
    explanation: question.explanation,
    echoLens: question.echoLens ?? null
  });
}

/**
 * Distinctness that a renamed scenario cannot fake.
 *
 * The bundled generator frames one card many ways — "Bea opens a Question
 * scroll…", "Devi opens a Question scroll…" — varying only the prompt's
 * narrative. Hashing the prompt therefore counts one question as many.
 * This digest hashes the answer-bearing content instead, so two cards that
 * ask the same thing collide however they are framed.
 *
 * @param {unknown} rawQuestion
 */
export function reviewedQuestionCoreDigest(rawQuestion) {
  const question = normalizeQuestion(rawQuestion);
  const correctLabel = question.choices.find(
    (choice) => choice.id === question.answerId
  )?.label;
  return reviewedContentDigest({
    choiceLabels: question.choices.map(({ label }) => label).sort(),
    correctLabel,
    hint: question.hint,
    explanation: question.explanation,
    echoLens: question.echoLens ?? null
  });
}

/**
 * @param {unknown} rawQuestion
 * @param {"bundled" | "learning-deck" | "quest-ii"} namespace
 * @param {unknown} [echoLens]
 */
export function createReviewedQuestionRevisionId(
  rawQuestion,
  namespace,
  echoLens = undefined
) {
  const question = normalizeQuestion(rawQuestion);
  return (
    `${namespace}:${question.id}:` +
    reviewedQuestionContentDigest(question, echoLens)
  );
}

/**
 * @template T
 * @param {(req: { levelId: string, seed: string, wardenId: number, labyrinthNumber: number, questionOrdinal: number }) => T & { learningObjectiveId: string }} getQuestion
 * @param {string} levelId
 * @param {number} labyrinthNumber
 * @param {readonly string[]} focusedObjectiveIds
 * @param {number} count
 * @param {number} [startOrdinal]
 * @param {Set<string>} [usedPresentationDigests]
 * @param {string} [missingMessage]
 * @returns {T[]}
 */
export function collectFocusedQuestions(
  getQuestion,
  levelId,
  labyrinthNumber,
  focusedObjectiveIds,
  count,
  startOrdinal = 0,
  usedPresentationDigests = new Set(),
  missingMessage = `Learning Deck focus is missing reviewed content for ${levelId}.`
) {
  /** @type {T[]} */
  const questions = [];
  const searchLimit = startOrdinal + count * 16 + 64;
  for (
    let questionOrdinal = startOrdinal;
    questions.length < count && questionOrdinal < searchLimit;
    questionOrdinal += 1
  ) {
    const question = getQuestion({
      levelId,
      seed: "PUBLISHED-LEARNING-DECK",
      wardenId: 0,
      labyrinthNumber,
      questionOrdinal
    });
    const presentationDigest = reviewedQuestionPresentationDigest(question);
    if (
      focusedObjectiveIds.includes(question.learningObjectiveId) &&
      !usedPresentationDigests.has(presentationDigest)
    ) {
      questions.push(question);
      usedPresentationDigests.add(presentationDigest);
    }
  }
  if (questions.length !== count) {
    throw new Error(missingMessage);
  }
  return questions;
}

/**
 * @param {ReturnType<typeof normalizeQuestion>} source
 * @param {string} capstoneId
 */
export function createFocusedCapstone(source, capstoneId) {
  const content = normalizeQuestion({
    id: capstoneId,
    prompt: source.prompt,
    choices: source.choices,
    answerId: source.answerId,
    hint: source.hint,
    explanation: source.explanation,
    difficultyBand: source.difficultyBand,
    difficultyRank: source.difficultyRank,
    topicId: source.topicId,
    learningObjectiveId: source.learningObjectiveId
  });
  return normalizeQuestion({
    ...content,
    reviewedRevisionId: createReviewedQuestionRevisionId(
      content,
      "learning-deck"
    )
  });
}
