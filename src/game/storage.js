import { normalizeRunRuleset } from "./run-ruleset.js";
import { normalizeRunReplay } from "./run-replay-contract.js";

const BEST_RUN_KEY = "echo-maze:best-run:v1";
const RUN_RECORDS_KEY = "echo-maze:run-records:v1";
const RUN_RECORD_LIMIT = 5;
const QUEST_RECORD_LIMIT = 20;
const RETAINED_QUEST_LIMIT = 2;
export const GUEST_REPLAY_OWNER_ID = "guest-replay";

/**
 * @param {StorageLike | null | undefined} storage
 * @returns {StorageLike | null | undefined}
 */
function resolveStorage(storage) {
  if (storage !== undefined) {
    return storage;
  }
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * @param {unknown} error
 * @returns {"quota" | "storage"}
 */
function storageFailureReason(error) {
  if (
    error &&
    typeof error === "object" &&
    (("name" in error &&
      (error.name === "QuotaExceededError" ||
        error.name === "NS_ERROR_DOM_QUOTA_REACHED")) ||
      ("code" in error && (error.code === 22 || error.code === 1014)))
  ) {
    return "quota";
  }
  return "storage";
}

/**
 * @typedef {{ elapsedMs: number, moves: number, seed: string }} BestRun
 * @typedef {"escaped" | "defeated"} RunOutcome
 * @typedef {BestRun & {
 *   outcome: RunOutcome,
 *   echoesCollected: number,
 *   echoTotal?: number,
 *   labyrinthNumber?: number,
 *   questId?: string,
 *   questLevelId?: "bright-start" | "trail-scout" | "maze-master",
 *   atlasRegionId?: string,
 *   rulesetRevision?: string,
 *   replayOwnerId?: string,
 *   replay?: import("./run-replay-contract.js").RunReplay
 * }} RunRecord
 * @typedef {BestRun & {
 *   outcome?: RunOutcome,
 *   echoesCollected?: number,
 *   echoTotal?: number,
 *   labyrinthNumber?: number,
 *   questId?: string,
 *   questLevelId?: "bright-start" | "trail-scout" | "maze-master",
 *   atlasRegionId?: string,
 *   rulesetRevision?: string,
 *   replayOwnerId?: unknown,
 *   replay?: unknown
 * }} RunRecordCandidate
 * @typedef {{
 *   getItem: (key: string) => string | null,
 *   setItem: (key: string, value: string) => unknown
 * }} StorageLike
 */

/**
 * @param {StorageLike | null | undefined} [storage]
 * @returns {BestRun | null}
 */
export function loadBestRun(storage) {
  const resolvedStorage = resolveStorage(storage);
  if (!resolvedStorage) {
    return null;
  }

  try {
    const parsed = JSON.parse(resolvedStorage.getItem(BEST_RUN_KEY) ?? "null");
    if (!isBestRun(parsed)) {
      return null;
    }
    return {
      elapsedMs: parsed.elapsedMs,
      moves: parsed.moves,
      seed: parsed.seed
    };
  } catch {
    return null;
  }
}

/**
 * @param {BestRun} candidate
 * @param {StorageLike | null | undefined} [storage]
 * @returns {BestRun}
 */
export function saveBestRun(candidate, storage) {
  const resolvedStorage = resolveStorage(storage);
  const current = loadBestRun(resolvedStorage);
  const normalizedCandidate = {
    elapsedMs: candidate.elapsedMs,
    moves: candidate.moves,
    seed: candidate.seed
  };
  const best =
    current &&
    (current.elapsedMs < normalizedCandidate.elapsedMs ||
      (current.elapsedMs === normalizedCandidate.elapsedMs &&
        current.moves <= normalizedCandidate.moves))
      ? current
      : normalizedCandidate;

  try {
    resolvedStorage?.setItem(BEST_RUN_KEY, JSON.stringify(best));
  } catch {
    return best;
  }
  return best;
}

/**
 * @param {StorageLike | null | undefined} [storage]
 * @param {string | null} [replayOwnerId]
 * @returns {RunRecord[]}
 */
export function loadRunRecords(storage, replayOwnerId = null) {
  return projectRunRecords(
    loadStoredRunRecords(resolveStorage(storage)),
    replayOwnerId
  );
}

/**
 * @param {RunRecord[]} records
 * @param {string | null} replayOwnerId
 */
function projectRunRecords(records, replayOwnerId) {
  const effectiveOwnerId = replayOwnerId ?? GUEST_REPLAY_OWNER_ID;
  return records.map((record) => {
    if (!record.replay) {
      return record;
    }
    const recordOwnerId = record.replayOwnerId ?? GUEST_REPLAY_OWNER_ID;
    if (recordOwnerId === effectiveOwnerId) {
      return record;
    }
    const retained = { ...record };
    delete retained.replay;
    delete retained.replayOwnerId;
    return retained;
  });
}

/**
 * @param {string | null} replayOwnerId
 * @param {StorageLike | null | undefined} [storage]
 */
export function hasRunReplayOwnerMismatch(replayOwnerId, storage) {
  const effectiveOwnerId = replayOwnerId ?? GUEST_REPLAY_OWNER_ID;
  return loadStoredRunRecords(resolveStorage(storage)).some((record) => {
    if (!record.replay) {
      return false;
    }
    const recordOwnerId = record.replayOwnerId ?? GUEST_REPLAY_OWNER_ID;
    return recordOwnerId !== effectiveOwnerId;
  });
}

/**
 * @param {StorageLike | null | undefined} storage
 * @returns {RunRecord[]}
 */
function loadStoredRunRecords(storage) {
  if (!storage) {
    return [];
  }

  try {
    const stored = storage.getItem(RUN_RECORDS_KEY);
    if (stored !== null) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        return rankRunRecords(
          parsed
            .map(normalizeRunRecord)
            .filter((record) => record !== null)
        );
      }
    }
  } catch {
    // Fall through to the compatible single-record key.
  }

  const bestRun = loadBestRun(storage);
  const migrated = normalizeRunRecord(bestRun);
  return migrated ? [migrated] : [];
}

/**
 * @typedef {{
 *   records: RunRecord[],
 *   saved: boolean,
 *   reason?: "quota" | "storage" | "invalid"
 * }} SaveRunRecordResult
 *
 * @param {RunRecordCandidate} candidate
 * @param {StorageLike | null | undefined} [storage]
 * @param {string | null} [replayOwnerId]
 * @returns {SaveRunRecordResult}
 */
export function saveRunRecord(candidate, storage, replayOwnerId = null) {
  const resolvedStorage = resolveStorage(storage);
  const existing = loadStoredRunRecords(resolvedStorage);
  const effectiveCandidate =
    candidate &&
    typeof candidate === "object" &&
    candidate.replay &&
    candidate.replayOwnerId === undefined
      ? { ...candidate, replayOwnerId: replayOwnerId ?? GUEST_REPLAY_OWNER_ID }
      : candidate;
  const normalized = normalizeRunRecord(effectiveCandidate);
  if (!normalized) {
    return {
      records: projectRunRecords(existing, replayOwnerId),
      saved: false,
      reason: "invalid"
    };
  }
  const records = rankRunRecords([...existing, normalized]);

  if (!resolvedStorage) {
    return {
      records: projectRunRecords(records, replayOwnerId),
      saved: false,
      reason: "storage"
    };
  }

  try {
    resolvedStorage.setItem(RUN_RECORDS_KEY, JSON.stringify(records));
  } catch (error) {
    return {
      records: projectRunRecords(records, replayOwnerId),
      saved: false,
      reason: storageFailureReason(error)
    };
  }

  const bestEscape = records.find((record) => record.outcome === "escaped");
  if (bestEscape) {
    saveBestRun(bestEscape, resolvedStorage);
  }
  return {
    records: projectRunRecords(records, replayOwnerId),
    saved: true
  };
}

/**
 * Removes detailed local Replay data while preserving the retained Record list.
 * @param {StorageLike | null | undefined} [storage]
 */
export function scrubRunReplays(storage) {
  const resolvedStorage = resolveStorage(storage);
  if (!resolvedStorage) {
    return false;
  }
  const records = loadStoredRunRecords(resolvedStorage).map((record) => {
    const retained = { ...record };
    delete retained.replay;
    delete retained.replayOwnerId;
    return retained;
  });
  try {
    resolvedStorage.setItem(RUN_RECORDS_KEY, JSON.stringify(records));
    const bestRun = loadBestRun(resolvedStorage);
    if (bestRun) {
      resolvedStorage.setItem(BEST_RUN_KEY, JSON.stringify(bestRun));
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {unknown} value
 * @returns {value is BestRun}
 */
function isBestRun(value) {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = /** @type {Partial<BestRun>} */ (value);
  return Boolean(
    Number.isFinite(record.elapsedMs) &&
      Number(record.elapsedMs) >= 0 &&
      Number.isFinite(record.moves) &&
      Number(record.moves) >= 0 &&
      typeof record.seed === "string" &&
      record.seed.length > 0
  );
}

/**
 * @param {unknown} value
 * @returns {RunRecord | null}
 */
function normalizeRunRecord(value) {
  if (!isBestRun(value)) {
    return null;
  }
  const candidate = /** @type {Partial<RunRecord>} */ (value);
  if (
    candidate.outcome !== undefined &&
    candidate.outcome !== "escaped" &&
    candidate.outcome !== "defeated"
  ) {
    return null;
  }
  const outcome = candidate.outcome ?? "escaped";
  const echoTotal = candidate.echoTotal ?? 3;
  if (
    !Number.isInteger(echoTotal) ||
    echoTotal < 1 ||
    echoTotal > 20
  ) {
    return null;
  }
  const echoesCollected =
    outcome === "escaped"
      ? echoTotal
      : candidate.echoesCollected === undefined
        ? 0
      : candidate.echoesCollected;
  if (
    !Number.isInteger(echoesCollected) ||
    echoesCollected < 0 ||
    echoesCollected > echoTotal
  ) {
    return null;
  }
  const questLevelId =
    candidate.questLevelId === "bright-start" ||
    candidate.questLevelId === "trail-scout" ||
    candidate.questLevelId === "maze-master"
      ? candidate.questLevelId
      : undefined;
  const questId =
    typeof candidate.questId === "string" &&
    /^(?:quest|legacy)_[a-z0-9_-]{7,92}$/i.test(candidate.questId)
      ? candidate.questId
      : undefined;
  const labyrinthNumber =
    Number.isInteger(candidate.labyrinthNumber) &&
    Number(candidate.labyrinthNumber) >= 1 &&
    Number(candidate.labyrinthNumber) <= 20
      ? Number(candidate.labyrinthNumber)
      : undefined;
  const hasRuleset =
    candidate.atlasRegionId !== undefined ||
    candidate.rulesetRevision !== undefined;
  const ruleset = normalizeRunRuleset(
    hasRuleset
      ? {
          atlasRegionId: candidate.atlasRegionId,
          revision: candidate.rulesetRevision
        }
      : undefined,
    labyrinthNumber ?? 1
  );
  if (!ruleset) {
    return null;
  }
  const replayOwnerId =
    typeof candidate.replayOwnerId === "string" &&
    /^[a-z0-9_-]{1,128}$/i.test(candidate.replayOwnerId)
      ? candidate.replayOwnerId
      : undefined;
  const replay =
    candidate.replayOwnerId !== undefined && !replayOwnerId
      ? null
      : normalizeRunReplay(candidate.replay);
  return {
    elapsedMs: value.elapsedMs,
    moves: value.moves,
    seed: value.seed,
    outcome,
    echoesCollected,
    ...(candidate.echoTotal === undefined ? {} : { echoTotal }),
    ...(labyrinthNumber ? { labyrinthNumber } : {}),
    ...(questId ? { questId } : {}),
    ...(questLevelId ? { questLevelId } : {}),
    ...(hasRuleset
      ? {
          atlasRegionId: ruleset.atlasRegionId,
          rulesetRevision: ruleset.revision
        }
      : {}),
    ...(replay
      ? {
          replay,
          ...(replayOwnerId ? { replayOwnerId } : {})
        }
      : {})
  };
}

/**
 * @param {RunRecord[]} records
 * @returns {RunRecord[]}
 */
function rankRunRecords(records) {
  /** @type {Map<string, RunRecord>} */
  const bestByQuest = new Map();
  /** @type {string[]} */
  const recentQuestIds = [];

  for (const record of records) {
    if (record.questId) {
      const existingIndex = recentQuestIds.indexOf(record.questId);
      if (existingIndex !== -1) {
        recentQuestIds.splice(existingIndex, 1);
      }
      recentQuestIds.push(record.questId);
    }
    const ruleset = normalizeRunRuleset(
      record.atlasRegionId !== undefined ||
        record.rulesetRevision !== undefined
        ? {
            atlasRegionId: record.atlasRegionId,
            revision: record.rulesetRevision
          }
        : undefined,
      record.labyrinthNumber ?? 1
    );
    const questKey =
      `${record.questId ?? "legacy"}:` +
      `${record.questLevelId ?? "trail-scout"}:${record.labyrinthNumber ?? 1}:` +
      `${ruleset?.revision ?? "invalid"}:${record.seed}`;
    const current = bestByQuest.get(questKey);
    if (!current || compareRuns(record, current) < 0) {
      bestByQuest.set(questKey, record);
    }
  }

  const deduped = [...bestByQuest.values()];
  const activeQuestIds = new Set(recentQuestIds.slice(-RETAINED_QUEST_LIMIT));
  /** @type {Map<string, RunRecord>} */
  const questEscapes = new Map();
  /** @type {RunRecord[]} */
  const unscopedEscapes = [];
  /** @type {RunRecord[]} */
  const defeats = [];

  for (const record of deduped) {
    if (record.outcome === "defeated") {
      defeats.push(record);
      continue;
    }
    if (!record.questId) {
      unscopedEscapes.push(record);
      continue;
    }
    if (!activeQuestIds.has(record.questId)) {
      continue;
    }
    const slot = `${record.questId}:${record.questLevelId ?? "trail-scout"}:${record.labyrinthNumber ?? 1}`;
    const existing = questEscapes.get(slot);
    if (!existing || compareRuns(record, existing) < 0) {
      questEscapes.set(slot, record);
    }
  }

  const retainedQuestEscapes = [...questEscapes.values()]
    .sort((left, right) => {
      if (left.questId === right.questId) {
        return compareRuns(left, right);
      }
      return recentQuestIds.indexOf(right.questId ?? "") - recentQuestIds.indexOf(left.questId ?? "");
    })
    .slice(0, RETAINED_QUEST_LIMIT * QUEST_RECORD_LIMIT);

  return [
    ...retainedQuestEscapes,
    ...unscopedEscapes.sort(compareRuns).slice(0, RUN_RECORD_LIMIT)
  ]
    .sort(compareRuns)
    .concat(defeats.slice(-RUN_RECORD_LIMIT).sort(compareRuns));
}

/**
 * @param {RunRecord} left
 * @param {RunRecord} right
 * @returns {number}
 */
function compareRuns(left, right) {
  if (left.outcome !== right.outcome) {
    return left.outcome === "escaped" ? -1 : 1;
  }
  if (left.outcome === "defeated") {
    return (
      right.echoesCollected - left.echoesCollected ||
      left.elapsedMs - right.elapsedMs ||
      left.moves - right.moves
    );
  }
  return left.elapsedMs - right.elapsedMs || left.moves - right.moves;
}
