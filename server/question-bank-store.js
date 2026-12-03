import { normalizeQuestion } from "../src/questions/question-contract.js";
import { QUEST_LEVELS } from "../src/questions/quest-levels.js";

const LEVEL_IDS = /** @type {Set<string>} */ (
  new Set(QUEST_LEVELS.map((level) => level.id))
);

/**
 * Reads the published question bank. Ordinary Quest reads see only the current
 * published version. Offline replay also has a narrow exact-revision path for
 * versions that were published when an outstanding receipt was issued.
 *
 * @param {{
 *   query: (
 *     sql: string,
 *     values?: unknown[]
 *   ) => Promise<{ rows: Record<string, unknown>[] }>,
 *   connect?: () => Promise<{
 *     query: (
 *       sql: string,
 *       values?: unknown[]
 *     ) => Promise<{ rows: Record<string, unknown>[] }>,
 *     release: () => void
 *   }>
 * }} pool
 */
export function createQuestionBankStore(pool) {
  return {
    /**
     * @param {{
     *   levelId: string,
     *   difficultyBand: string,
     *   questionOrdinal: number
     * }} request
     * @returns {Promise<
     *   import("./question-service.js").WardenQuestion | null
     * >}
     */
    async publishedQuestion({ levelId, difficultyBand, questionOrdinal }) {
      const result = await pool.query(
        `SELECT q.id, v.version, v.content
         FROM questions q
         JOIN question_versions v
           ON v.question_id = q.id AND v.status = 'published'
         WHERE q.level_id = $1
           AND q.difficulty_band = $2
           AND q.question_ordinal = $3
         LIMIT 1`,
        [levelId, difficultyBand, Math.max(0, Math.trunc(questionOrdinal))]
      );
      // Published rows are ordinal-specific overlays. A missing ordinal returns
      // null so the service falls through to the unbounded bundled generator;
      // publishing one reviewed card can never collapse a whole band to one id.
      if (result.rows.length === 0) {
        return null;
      }
      return normalizePublishedQuestion(result.rows[0], difficultyBand);
    },

    /**
     * Loads the exact published revisions named by an offline action log. The
     * revision id is part of the replay contract, so an ordinal lookup is not
     * sufficient after editorial content changes.
     *
     * @param {{ questionId: string, version: number }[]} revisions
     */
    async publishedQuestionRevisions(revisions) {
      const unique = [
        ...new Map(
          revisions
            .filter(
              (revision) =>
                typeof revision?.questionId === "string" &&
                Number.isSafeInteger(revision.version) &&
                revision.version > 0
            )
            .map((revision) => [
              `${revision.questionId}\u0000${revision.version}`,
              revision
            ])
        ).values()
      ];
      if (unique.length === 0) {
        return [];
      }
      const result = await pool.query(
        `SELECT q.id, q.level_id, q.difficulty_band, q.question_ordinal,
                v.version, v.content
         FROM questions q
         JOIN question_versions v
           ON v.question_id = q.id AND v.published_at IS NOT NULL
         WHERE (q.id, v.version) IN (
           SELECT requested.question_id, requested.version
           FROM unnest($1::text[], $2::smallint[])
             AS requested(question_id, version)
         )`,
        [
          unique.map((revision) => revision.questionId),
          unique.map((revision) => revision.version)
        ]
      );
      const requested = new Set(
        unique.map((revision) => `${revision.questionId}\u0000${revision.version}`)
      );
      return result.rows
        .filter((row) =>
          requested.has(`${String(row.id)}\u0000${Number(row.version)}`)
        )
        .map(publishedRevisionFromRow);
    },

    /**
     * Loads the exact named (question id, version) pairs in one receipt's
     * scope that were published at or before the cutoff, the Run's checked
     * `terminalAt`. A version published after the Run ended never loads, so a
     * later edit cannot rewrite an earlier Run. One name loads one revision,
     * never the whole band.
     *
     * @param {{ levelId: string, difficultyBand: string, publishedBefore: string, revisions: { questionId: string, version: number }[] }} scope
     */
    async publishedQuestionRevisionsForScope({
      levelId,
      difficultyBand,
      publishedBefore,
      revisions
    }) {
      const result = await pool.query(
        `SELECT q.id, q.level_id, q.difficulty_band, q.question_ordinal,
                v.version, v.content
         FROM questions q
         JOIN question_versions v
           ON v.question_id = q.id
          AND v.published_at IS NOT NULL
          AND v.published_at <= $3::timestamptz
         WHERE q.level_id = $1 AND q.difficulty_band = $2
           AND (q.id, v.version) IN (
             SELECT * FROM unnest($4::text[], $5::smallint[])
           )
         ORDER BY q.id, v.version`,
        [
          levelId,
          difficultyBand,
          publishedBefore,
          revisions.map((revision) => revision.questionId),
          revisions.map((revision) => revision.version)
        ]
      );
      return result.rows.map(publishedRevisionFromRow);
    },

    async listQuestions() {
      const result = await pool.query(
        `SELECT q.id, q.level_id, q.difficulty_band, q.question_ordinal,
                v.version, v.status, v.content, v.created_at, v.published_at
         FROM questions q
         LEFT JOIN question_versions v ON v.question_id = q.id
         ORDER BY q.level_id, q.difficulty_band, q.question_ordinal,
                  v.version DESC
         LIMIT 1000`
      );
      /** @type {Map<string, Record<string, unknown>>} */
      const questions = new Map();
      for (const row of result.rows) {
        const id = String(row.id);
        let question = questions.get(id);
        if (!question) {
          question = {
            id,
            levelId: String(row.level_id),
            difficultyBand: String(row.difficulty_band),
            questionOrdinal: Number(row.question_ordinal),
            versions: []
          };
          questions.set(id, question);
        }
        if (row.version !== null && row.version !== undefined) {
          /** @type {Record<string, unknown>[]} */ (question.versions).push({
            version: Number(row.version),
            status: String(row.status),
            content: row.content,
            createdAt: asIso(row.created_at),
            publishedAt: asIso(row.published_at)
          });
        }
      }
      return [...questions.values()];
    },

    /**
     * @param {{
     *   id: string,
     *   levelId: string,
     *   difficultyBand: string,
     *   questionOrdinal: number,
     *   content: unknown
     * }} input
     * @param {string} editedBy
     */
    async saveDraft(input, editedBy) {
      const normalized = validateDraft(input);
      if (typeof editedBy !== "string" || !editedBy) {
        throw new QuestionBankInputError("Draft editor is required.");
      }
      const client = await transactionalClient(pool);
      let destroyClient = false;
      try {
        await client.query("BEGIN");
        await client.query(
          `INSERT INTO questions (
             id, level_id, difficulty_band, question_ordinal
           ) VALUES ($1, $2, $3, $4)
           ON CONFLICT (id) DO NOTHING`,
          [
            input.id,
            input.levelId,
            input.difficultyBand,
            input.questionOrdinal
          ]
        );
        const placement = await client.query(
          `SELECT level_id, difficulty_band, question_ordinal
           FROM questions
           WHERE id = $1
           FOR UPDATE`,
          [input.id]
        );
        if (
          !placement.rows[0] ||
          String(placement.rows[0].level_id) !== input.levelId ||
          String(placement.rows[0].difficulty_band) !== input.difficultyBand ||
          Number(placement.rows[0].question_ordinal) !== input.questionOrdinal
        ) {
          throw new QuestionBankInputError(
            "An existing Warden Question cannot change its live placement."
          );
        }
        const next = await client.query(
          `SELECT COALESCE(MAX(version), 0) + 1 AS version
           FROM question_versions
           WHERE question_id = $1`,
          [input.id]
        );
        const version = Number(next.rows[0]?.version ?? 1);
        const versionedContent = normalizeQuestion({
          ...normalized,
          reviewedRevisionId: databaseRevisionId(input.id, version)
        });
        const inserted = await client.query(
           `INSERT INTO question_versions (
              question_id, version, status, content, edited_by
            ) VALUES ($1, $2, 'draft', $3, $4)
            RETURNING question_id AS id, version`,
          [input.id, version, versionedContent, editedBy]
        );
        await client.query("COMMIT");
        return {
          id: String(inserted.rows[0]?.id ?? input.id),
          version: Number(inserted.rows[0]?.version ?? version)
        };
      } catch (error) {
        destroyClient = !(await rollback(client));
        throw draftWriteError(error);
      } finally {
        client.release(destroyClient);
      }
    },

    /** @param {string} questionId @param {number} version */
    async publishVersion(questionId, version) {
      const client = await transactionalClient(pool);
      let destroyClient = false;
      try {
        await client.query("BEGIN");
        const target = await client.query(
          `SELECT content
           FROM question_versions
           WHERE question_id = $1 AND version = $2
           FOR UPDATE`,
          [questionId, version]
        );
        if (!target.rows[0]) {
          throw new QuestionBankInputError(
            "That Warden Question version does not exist."
          );
        }
        const content =
          target.rows[0].content &&
          typeof target.rows[0].content === "object"
            ? /** @type {Record<string, unknown>} */ (
                target.rows[0].content
              )
            : {};
        const reviewedRevisionId = databaseRevisionId(questionId, version);
        if (
          content.reviewedRevisionId !== undefined &&
          content.reviewedRevisionId !== reviewedRevisionId
        ) {
          throw new QuestionBankInputError(
            "Echo Lens does not match its Reviewed Question Revision."
          );
        }
        const normalized = normalizeQuestion({
          ...content,
          reviewedRevisionId
        });
        if (normalized.id !== questionId) {
          throw new QuestionBankInputError(
            "Warden Question content does not match its id."
          );
        }
        await client.query(
          `UPDATE question_versions
           SET status = 'draft'
           WHERE question_id = $1 AND status = 'published'`,
          [questionId]
        );
        const published = await client.query(
          `UPDATE question_versions
           SET status = 'published', published_at = COALESCE(published_at, now())
           WHERE question_id = $1 AND version = $2
           RETURNING question_id AS id, version`,
          [questionId, version]
        );
        await client.query("COMMIT");
        return {
          id: String(published.rows[0]?.id ?? questionId),
          version: Number(published.rows[0]?.version ?? version)
        };
      } catch (error) {
        destroyClient = !(await rollback(client));
        throw error;
      } finally {
        client.release(destroyClient);
      }
    },

    /** @param {string} questionId */
    async deleteQuestion(questionId) {
      const result = await pool.query(
        `DELETE FROM questions WHERE id = $1 RETURNING id`,
        [questionId]
      );
      if (!result.rows[0]) {
        throw new QuestionBankInputError(
          "That Warden Question does not exist."
        );
      }
      return { id: questionId, deleted: true };
    }
  };
}

export class QuestionBankInputError extends Error {}

/**
 * @param {Record<string, unknown>} row
 * @param {string | null} expectedDifficultyBand
 */
function normalizePublishedQuestion(row, expectedDifficultyBand = null) {
  // The same validation the bundled bank passes, plus the one thing the
  // schema cannot express: content lives in `question_versions` and the band
  // it is filed under lives in `questions`, so no CHECK can hold them
  // together. A mismatch means a Warden Question is miscategorized, which
  // would serve a foundation prompt at mastery.
  const reviewedRevisionId = databaseRevisionId(
    String(row.id),
    Number(row.version)
  );
  const content =
    row.content && typeof row.content === "object"
      ? /** @type {Record<string, unknown>} */ (row.content)
      : {};
  if (
    content.echoLens !== undefined &&
    content.reviewedRevisionId !== reviewedRevisionId
  ) {
    throw new Error(
      "Published Echo Lens does not match its Reviewed Question Revision."
    );
  }
  const question = normalizeQuestion({
    ...content,
    reviewedRevisionId
  });
  if (question.id !== String(row.id)) {
    throw new Error("Published Warden Question content does not match its id.");
  }
  if (
    expectedDifficultyBand !== null &&
    question.difficultyBand !== expectedDifficultyBand
  ) {
    throw new Error("Published Warden Question does not match its difficulty band.");
  }
  return question;
}

/**
 * @param {{
 *   id: string,
 *   levelId: string,
 *   difficultyBand: string,
 *   questionOrdinal: number,
 *   content: unknown
 * }} input
 */
function validateDraft(input) {
  if (
    !input ||
    typeof input !== "object" ||
    typeof input.id !== "string" ||
    !input.id ||
    typeof input.levelId !== "string" ||
    !LEVEL_IDS.has(input.levelId) ||
    typeof input.difficultyBand !== "string" ||
    !Number.isSafeInteger(input.questionOrdinal) ||
    Number(input.questionOrdinal) < 0 ||
    Number(input.questionOrdinal) > 32_767
  ) {
    throw new QuestionBankInputError(
      "Warden Question metadata is not valid."
    );
  }
  const content =
    input.content && typeof input.content === "object"
      ? /** @type {Record<string, unknown>} */ (input.content)
      : {};
  if (content.reviewedRevisionId !== undefined) {
    throw new QuestionBankInputError(
      "A new draft cannot claim an existing Reviewed Question Revision."
    );
  }
  let normalized;
  try {
    normalized = normalizeQuestion({
      ...content,
      ...(content.echoLens === undefined
        ? {}
        : { reviewedRevisionId: "database:draft:v0" })
    });
  } catch {
    throw new QuestionBankInputError(
      "Warden Question content is not valid."
    );
  }
  if (normalized.id !== input.id) {
    throw new QuestionBankInputError(
      "Warden Question content does not match its id."
    );
  }
  if (normalized.difficultyBand !== input.difficultyBand) {
    throw new QuestionBankInputError(
      "Warden Question content does not match its difficulty band."
    );
  }
  const draftContent = { ...normalized };
  delete draftContent.reviewedRevisionId;
  return draftContent;
}

/** @param {unknown} error */
function draftWriteError(error) {
  const databaseError =
    error && typeof error === "object"
      ? /** @type {Record<string, unknown>} */ (error)
      : {};
  if (
    databaseError.code === "23505" &&
    databaseError.constraint ===
      "questions_level_id_difficulty_band_question_ordinal_key"
  ) {
    return new QuestionBankInputError(
      "That Quest Level, difficulty band, and question ordinal are already in use."
    );
  }
  return error;
}

/**
 * @param {{
 *   connect?: () => Promise<{
 *     query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>,
 *     release: (destroy?: boolean) => void
 *   }>
 * }} pool
 */
async function transactionalClient(pool) {
  if (typeof pool.connect !== "function") {
    throw new Error("Question bank writes require a database transaction.");
  }
  return pool.connect();
}

/**
 * @param {{
 *   query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>
 * }} client
 */
async function rollback(client) {
  try {
    await client.query("ROLLBACK");
    return true;
  } catch {
    // Preserve the operation error; a dropped connection cannot roll back.
    return false;
  }
}

/** @param {unknown} value */
function asIso(value) {
  if (value === null || value === undefined) {
    return null;
  }
  return value instanceof Date ? value.toISOString() : String(value);
}

/** @param {string} questionId @param {number} version */
function databaseRevisionId(questionId, version) {
  return `database:${questionId}:v${version}`;
}

/** @param {Record<string, unknown>} row */
function publishedRevisionFromRow(row) {
  return {
    question: normalizePublishedQuestion(row, String(row.difficulty_band)),
    levelId: String(row.level_id),
    difficultyBand: String(row.difficulty_band),
    questionOrdinal: Number(row.question_ordinal)
  };
}
