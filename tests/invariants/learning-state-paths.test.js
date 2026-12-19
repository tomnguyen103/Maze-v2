import { expect, it } from "vitest";
import { explore } from "./path-helpers.js";
import {
  continueLanternTrail, createLanternTrail, createLanternTrailSession,
  recordLanternTrailHint, resolveLanternTrailQuestion
} from "../../src/learning/lantern-trail.js";
import {
  createLanternJournal, mergeLanternJournals, normalizeLanternJournal, recordLearningOutcome
} from "../../src/learning/lantern-journal.js";
import { getBundledQuestion } from "../../src/questions/question-bank.js";
import { getPublishedLearningDeckRevisions } from "../../src/questions/learning-decks.js";
import { createQuestionService } from "../../server/question-service.js";

const outcomes = /** @type {const} */ (["correct", "wrong", "skip", "hint"]);

it("closes the five-question Lantern Trail under repeats, early exits and optional practice", () => {
  const start = createLanternTrailSession(createLanternTrail({
    levelId: "trail-scout", difficultyBand: "capable", learningObjectiveId: "scout-multistep-arithmetic"
  }));
  /** @param {typeof start} s @param {boolean} keepPracticing */
  function advance(s, keepPracticing) {
    if (!s.outcome) {
      expect(() => continueLanternTrail(s, { keepPracticing })).toThrow(/Resolve/);
      return s;
    }
    const next = continueLanternTrail(s, { keepPracticing });
    const done = s.complete || s.index === 4 || (s.index >= 2 && !keepPracticing);
    expect(next.complete).toBe(done);
    expect(next.index).toBe(s.index + Number(!done));
    if (!done) expect([next.hintUsed, next.outcome]).toEqual([false, ""]);
    return next;
  }
  /** @param {typeof start} s @param {string} outcome */
  function resolve(s, outcome) {
    const next = resolveLanternTrailQuestion(s, outcome);
    expect(next.outcome).toBe(s.outcome || outcome);
    if (s.outcome) expect(next).toBe(s);
    return next;
  }
  const count = explore(start, {
    hint: s => {
      const next = recordLanternTrailHint(s);
      expect(next.hintUsed).toBe(s.hintUsed || !s.outcome);
      return next;
    },
    correct: s => resolve(s, "correct"),
    wrong: s => resolve(s, "wrong"),
    skip: s => resolve(s, "skip"),
    continue: s => advance(s, true),
    stop: s => advance(s, false)
  }, s => {
    expect(s.index).toBeLessThan(5);
    expect(s.requiredComplete).toBe(s.index > 2 || (s.index === 2 && Boolean(s.outcome)));
  });
  // Five positions each have two hint states and four outcomes. Three allow a terminal answer.
  expect(count).toBe(5 * 2 * 4 + 3 * 2 * 3);
});

it.each(outcomes)("preserves a valid Journal after a repeated %s event", outcome => {
  const question = getBundledQuestion({
    levelId: "trail-scout", seed: "STATE", wardenId: 0, labyrinthNumber: 9, questionOrdinal: 1
  });
  const id = () => "event_00000000-0000-4000-8000-000000000001";
  const single = recordLearningOutcome(createLanternJournal(), question, outcome, id);
  const different = getBundledQuestion({
    levelId: "trail-scout", seed: "STATE", wardenId: 0, labyrinthNumber: 9, questionOrdinal: 2
  });
  expect(different.id).not.toBe(question.id);
  expect(() => recordLearningOutcome(single, different, outcome, id)).toThrow(/different/);
  const retry = recordLearningOutcome(single, question, outcome, id);
  expect(normalizeLanternJournal(retry)).toEqual(single);
  for (const other of outcomes) {
    if (other !== outcome) expect(() => recordLearningOutcome(single, question, other, id)).toThrow();
    const second = recordLearningOutcome(createLanternJournal(), question, other,
      () => "event_00000000-0000-4000-8000-000000000002");
    const merged = mergeLanternJournals(retry, second);
    expect(merged.events).toHaveLength(2);
    expect(mergeLanternJournals(second, retry)).toEqual(merged);
    expect(mergeLanternJournals(merged, single)).toEqual(merged);
  }
});

const decks = getPublishedLearningDeckRevisions().filter(deck => deck.kind === "focused");
it.each(decks)("pins $deckId through Gate retry, pool exhaustion and bank failure", async deck => {
  expect(deck.regions.length).toBeGreaterThan(0);
  for (const region of deck.regions) {
    let calls = 0;
    const service = createQuestionService({ questionBank: {
      async publishedQuestion() { calls++; throw new Error("offline"); }
    } });
    const request = {
      levelId: region.levelId, seed: "PATH", labyrinthNumber: region.labyrinthStart,
      learningDeckId: deck.deckId, learningDeckRevision: deck.revisionId, wardenId: 0,
      questionOrdinal: 0, attempt: 0, usedQuestionIds: /** @type {string[]} */ ([])
    };
    for (const expected of [region.capstoneQuestion, ...region.normalQuestions]) {
      const result = await service.getQuestion({ ...request, challengeKind: "gate-warden" });
      expect(result.question.id, region.levelId).toBe(expected.id);
      expect(request.usedQuestionIds).not.toContain(result.question.id);
      request.usedQuestionIds.push(result.question.id);
      request.attempt++;
    }
    expect(calls).toBe(0);
    for (let retry = 0; retry < 2; retry++) {
      const result = await service.getQuestion(request);
      expect(result.learningDeckSource).toBe("mixed-fallback");
      expect(request.usedQuestionIds).not.toContain(result.question.id);
      request.usedQuestionIds.push(result.question.id);
    }
    expect(calls).toBe(2);
  }
});
