import {
  createDailyContract,
  getDailyQuestion,
  isDailyCurrent,
  loadDailyRecord,
  resolveDailyRequest,
  saveDailyResult,
  utcDateKey
} from "../daily-labyrinth.js";
import { getLabyrinthConfig } from "../../questions/quest-levels.js";
import { dailyDateIsStale, dailyVersionFor } from "../run-ruleset.js";
import { SUCCESSOR_BY_REVISION } from "../engine-gen2/successor-revisions.js";

const DAILY_COPY_MESSAGES = {
  copied: "Today’s Daily link copied.",
  failed: "Copy failed. Try again."
};

/**
 * @typedef {ReturnType<typeof createDailyContract>} DailyContract
 * @typedef {{
 *   elements: Record<string, any>,
 *   playerController: {
 *     hasAuthenticatedUser: () => boolean,
 *     getRunAccessConfig: () => Promise<unknown>,
 *     getDailyConstellation: () => Promise<any>,
 *     getVerifiedDailyLeaderboard: () => Promise<any>,
 *     submitVerifiedDaily: (submission: Record<string, unknown>) => Promise<any>
 *   },
 *   lazyShellView: <T>(
 *     first: () => Promise<T>,
 *     retry: () => Promise<T>,
 *     name: string,
 *     onFail?: (retrying: boolean) => void
 *   ) => (note?: string) => Promise<T | null>,
 *   openDialog: (dialog: HTMLDialogElement) => void,
 *   togglePause: () => void,
 *   updateInterface: () => void,
 *   startRun: (locator: any, daily: DailyContract) => Promise<boolean | void> | void,
 *   returnToQuest: () => void,
 *   announce: (message: string) => void,
 *   announceCopyResult: (
 *     write: Promise<void>,
 *     messages: { copied: string, failed: string },
 *     announceFn: (message: string) => void
 *   ) => Promise<void>,
 *   formatTime: (elapsedMs: number) => string,
 *   errorStatus: (error: unknown) => number,
 *   setSimpleResultCard: (won: boolean) => void,
 *   getRun: () => any,
 *   getActiveDaily: () => DailyContract | null,
 *   getDailyRequest: () => { status: string, requestedDate: string | null },
 *   getRunActionLog: () => any,
 *   isRunActionLogOverflowed: () => boolean
 * }} DailyShellDependencies
 */

/**
 * Coordinates the lazy Daily Shared Labyrinth dialog, Verified Daily Board,
 * Constellation preview, and Daily Run completion flows.
 *
 * @param {DailyShellDependencies} deps
 */
export function createDailyShell(deps) {
  const {
    elements,
    playerController,
    lazyShellView,
    openDialog,
    togglePause,
    updateInterface,
    startRun,
    returnToQuest,
    announce,
    announceCopyResult,
    formatTime,
    errorStatus,
    setSimpleResultCard,
    getRun,
    getActiveDaily,
    getDailyRequest,
    getRunActionLog,
    isRunActionLogOverflowed
  } = deps;

  let resumeAfterDaily = false;
  /** @type {HTMLElement | null} */
  let dailyOpener = null;
  let dailyQuestionIndex = 0;
  let dailyConstellationRequestId = 0;
  let dailyConstellationBoardFailures = 0;
  let dailyBoardRequest = 0;

  const dailyBoardElements = {
    note: elements.dailyBoardNote,
    list: elements.dailyBoardList,
    retry: elements.dailyBoardRetry,
    status: elements.dailyBoardStatus,
    date: elements.dailyBoardDate
  };

  const loadDailyConstellationBoard = lazyShellView(
    () => import("./daily-constellation-board.js"),
    () =>
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      import("./daily-constellation-board.js?retry=1"),
    "The Constellation",
    () => {
      dailyConstellationBoardFailures += 1;
    }
  );
  const loadVerifiedDailyBoard = lazyShellView(
    () => import("./verified-daily-board.js"),
    () =>
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      import("./verified-daily-board.js?retry=1"),
    "The Verified Daily Board"
  );

  /** @type {string | null} The UTC date of the last stale-date refresh. */
  let refreshedFor = null;

  function currentDailyContract() {
    const date = utcDateKey();
    // A stale Daily date starts one background refresh per date; this call uses version 1.
    const version = dailyVersionFor(date, SUCCESSOR_BY_REVISION, () => {
      if (refreshedFor === date) return;
      refreshedFor = date;
      playerController.getRunAccessConfig().catch(() => {});
    });
    return createDailyContract(date, version);
  }

  /** @param {DailyContract} daily */
  function createDailyShareLink(daily) {
    const url = new URL("/play", window.location.origin);
    url.searchParams.set("daily", daily.date);
    return url.toString();
  }

  /** Starts the clipboard write inside the click: WebKit drops the activation after an await. */
  async function writeDailyLink() {
    await navigator.clipboard.writeText(
      createDailyShareLink(currentDailyContract())
    );
  }

  // The board copy lives in index.html so it shows before the board chunk loads.
  function renderDailyBoardNote() {
    dailyBoardElements.note.textContent =
      dailyBoardElements.note.dataset[
        playerController.hasAuthenticatedUser() ? "signedIn" : "guest"
      ] ?? "";
  }

  /** @param {"loading" | "error"} state */
  function setDailyBoardStatus(state) {
    dailyBoardElements.list.replaceChildren();
    dailyBoardElements.retry.hidden = state !== "error";
    dailyBoardElements.status.dataset.state = state;
    dailyBoardElements.status.textContent =
      dailyBoardElements.status.dataset[state] ?? "";
  }

  /** @param {DailyContract} daily */
  async function refreshVerifiedDailyBoard(daily) {
    const request = ++dailyBoardRequest;
    renderDailyBoardNote();
    setDailyBoardStatus("loading");
    dailyBoardElements.list.parentElement?.setAttribute("aria-busy", "true");
    const board = await loadVerifiedDailyBoard();
    if (
      request !== dailyBoardRequest ||
      dailyBoardElements.date.textContent !== daily.date
    ) {
      return;
    }
    dailyBoardElements.list.parentElement?.removeAttribute("aria-busy");
    if (!board) {
      setDailyBoardStatus("error");
      return;
    }
    await board.refreshVerifiedDailyBoard(
      dailyBoardElements,
      {
        load: () => playerController.getVerifiedDailyLeaderboard(),
        errorStatus
      },
      daily.date
    );
  }

  /**
   * @param {DailyContract} daily
   * @param {boolean} escaped
   */
  async function refreshDailyConstellation(daily, escaped) {
    const requestId = ++dailyConstellationRequestId;
    elements.dailyConstellation.hidden = !escaped;
    elements.dailyConstellationRetry.hidden = true;
    if (!escaped) {
      return;
    }
    const board = await loadDailyConstellationBoard();
    if (!board) {
      if (requestId === dailyConstellationRequestId) {
        elements.dailyConstellationMap.hidden = true;
        elements.dailyConstellationStatus.dataset.state = "error";
        elements.dailyConstellationStatus.textContent =
          dailyConstellationBoardFailures > 1
            ? "The Constellation is unavailable. Reload to try again."
            : "The Constellation could not be loaded. Your Daily result is unaffected.";
        elements.dailyConstellationRetry.hidden =
          dailyConstellationBoardFailures > 1;
      }
      return;
    }
    await board.refreshDailyConstellation(
      {
        map: elements.dailyConstellationMap,
        status: elements.dailyConstellationStatus,
        retry: elements.dailyConstellationRetry,
        load: () => playerController.getDailyConstellation(),
        errorStatus,
        sizeFor: (/** @type {DailyContract} */ current) =>
          getLabyrinthConfig(current.levelId, current.labyrinthNumber).size
      },
      daily,
      () => requestId !== dailyConstellationRequestId
    );
  }

  let dailyStartToken = 0;

  async function startDailyRun() {
    // A missing or stale Daily date fetches the config once; a failure keeps version 1.
    if (dailyDateIsStale(utcDateKey())) {
      // A Close during the read cancels a start from the open dialog only.
      const start = elements.dailyDialog.open ? dailyStartToken : -1;
      await playerController.getRunAccessConfig().catch(() => {});
      if (start >= 0 && start !== dailyStartToken) {
        return false;
      }
    }
    const daily = currentDailyContract();
    const locator = /** @type {{
     *   version: 2,
     *   runId: string,
     *   pending: boolean,
     *   seed: string,
     *   levelId: string,
     *   labyrinthNumber: number
     * }} */ ({
      version: 2,
      runId: `daily-${daily.date}`,
      pending: false,
      seed: daily.seed,
      levelId: daily.levelId,
      labyrinthNumber: daily.labyrinthNumber
    });
    // A failed or superseded start keeps the current URL.
    if ((await startRun(locator, daily)) === false) {
      return false;
    }
    window.history.replaceState(
      {},
      "",
      `/play?daily=${encodeURIComponent(daily.date)}`
    );
    return true;
  }

  /** @param {HTMLElement | null} [opener] */
  function openDailyDialog(opener) {
    const activeDaily = getActiveDaily();
    const dailyRequest = getDailyRequest();
    if (!elements.dailyDialog.open) {
      const active = document.activeElement;
      dailyOpener =
        opener ??
        (active instanceof HTMLElement && !elements.dailyDialog.contains(active)
          ? active
          : null);
    }
    const currentDaily = currentDailyContract();
    if (!elements.dailyDialog.open && getRun().status === "active") {
      resumeAfterDaily = true;
      togglePause();
    }
    const record = loadDailyRecord(currentDaily.date);
    elements.dailyDate.textContent = `${currentDaily.date} UTC`;
    elements.dailyBoardDate.textContent = currentDaily.date;
    // N-08: a signed-in Explorer's first escape is final on the board, so the
    // device record gets its own label and a pre-Run notice.
    const signedIn = playerController.hasAuthenticatedUser();
    const recordLabel = signedIn ? "Best on this device" : "Personal Best";
    // The signed-in label already names the device, so the suffix would repeat it.
    const storedNote = signedIn ? "" : " Stored only on this device.";
    const finalNotice = signedIn
      ? " Your first escape today is final on the Verified Daily Board."
      : "";
    elements.dailyRecord.textContent = `${
      record?.completed
        ? `${recordLabel} ${formatTime(record.bestElapsedMs ?? 0)} · ${record.bestMoves} moves.${storedNote}`
        : "No Daily escape recorded today. Results stay only on this device."
    }${finalNotice}`;
    const expiredRequest =
      dailyRequest.status === "expired" && activeDaily === null;
    const expiredActive =
      activeDaily !== null && !isDailyCurrent(activeDaily);
    const expiredDate = expiredActive
      ? activeDaily?.date ?? null
      : dailyRequest.requestedDate;
    elements.dailyExpired.hidden = !expiredRequest && !expiredActive;
    elements.dailyExpired.textContent =
      expiredRequest || expiredActive
        ? expiredDate
          ? `${expiredDate} has expired. Daily links change at the UTC date boundary; today is ${currentDaily.date}.`
          : `That Daily link has an invalid date. Today’s UTC Daily is ${currentDaily.date}.`
        : "";
    elements.dailyStart.textContent =
      activeDaily && !expiredActive
        ? "Restart today’s Daily"
        : "Start today’s Daily";
    elements.dailyClose.textContent =
      expiredRequest || expiredActive ? "Return to Quest" : "Close";
    void refreshVerifiedDailyBoard(currentDaily);
    void refreshDailyConstellation(currentDaily, record?.completed === true);
    openDialog(elements.dailyDialog);
    requestAnimationFrame(() => {
      elements.dailyTitle?.focus?.({ preventScroll: true });
    });
  }

  function closeDailyDialog() {
    dailyStartToken += 1;
    const activeDaily = getActiveDaily();
    const dailyRequest = getDailyRequest();
    if (
      (dailyRequest.status === "expired" && activeDaily === null) ||
      (activeDaily !== null && !isDailyCurrent(activeDaily))
    ) {
      returnToQuest();
      return;
    }
    elements.dailyDialog.close();
    if (dailyOpener?.isConnected) {
      dailyOpener.focus();
    }
    dailyOpener = null;
    if (resumeAfterDaily && getRun().status === "paused") {
      togglePause();
    }
    resumeAfterDaily = false;
  }

  function clearDialogState() {
    dailyOpener = null;
    resumeAfterDaily = false;
  }

  function resetQuestionIndex() {
    dailyQuestionIndex = 0;
  }

  /** @param {DailyContract} daily */
  function nextQuestion(daily) {
    const question = getDailyQuestion(daily, dailyQuestionIndex);
    dailyQuestionIndex += 1;
    return question;
  }

  async function copyDailyLink() {
    const write = writeDailyLink();
    // Handle the rejection now: the chunk import below can outlast it.
    write.catch(() => {});
    try {
      const { finishDailyCopy } = await import("../echo-postcard.js");
      await finishDailyCopy(
        write,
        elements.dailyCopy,
        currentDailyContract().date,
        announce
      );
    } catch {
      await announceCopyResult(write, DAILY_COPY_MESSAGES, announce);
    }
  }

  function retryConstellation() {
    // Re-read the record rather than assuming it: the retry control must not be
    // the one path that reaches the surface without the escape gate.
    const currentDaily = currentDailyContract();
    void refreshDailyConstellation(
      currentDaily,
      loadDailyRecord(currentDaily.date)?.completed === true
    );
  }

  function retryVerifiedBoard() {
    void refreshVerifiedDailyBoard(
      createDailyContract(elements.dailyBoardDate.textContent ?? utcDateKey())
    );
  }

  /** @param {DailyContract} daily */
  async function submitVerifiedDailyRun(daily) {
    const run = getRun();
    const submittedLog = getRunActionLog();
    const localKicker = elements.resultKicker.textContent ?? "";
    const localSummary = elements.resultSummary.textContent ?? "";
    const localRank = elements.resultRank.textContent ?? "";
    if (isRunActionLogOverflowed()) {
      elements.resultKicker.textContent =
        `${localKicker} · replay limit reached`;
      elements.resultSummary.textContent =
        `${localSummary} This long Run stayed playable, but its replay was too long for the verified board.`;
      elements.resultRank.textContent = localRank;
      announce("Daily replay limit reached. Your local result is unchanged.");
      return;
    }
    const { createVerifiedDailySubmission, describeVerifiedDailyOutcome } =
      await import("../../player/daily-submission.js");
    if (
      getRun() !== run ||
      getActiveDaily()?.date !== daily.date ||
      getRunActionLog() !== submittedLog
    ) {
      return;
    }
    const submission = createVerifiedDailySubmission(daily, submittedLog, run);
    if (playerController.hasAuthenticatedUser()) {
      elements.resultKicker.textContent = "Checking Daily replay";
      elements.resultRank.textContent = "Checking";
    }
    const result = await playerController.submitVerifiedDaily(submission);
    if (
      getRun() !== run ||
      getActiveDaily()?.date !== daily.date ||
      getRunActionLog() !== submittedLog
    ) {
      return;
    }
    const outcome = describeVerifiedDailyOutcome(result);
    elements.resultRank.textContent = outcome?.verified
      ? `${localRank} · Verified`
      : localRank;
    if (outcome) {
      elements.resultKicker.textContent = `${localKicker} · ${outcome.kicker}`;
      elements.resultSummary.textContent = `${localSummary} ${outcome.summary}`;
      announce(outcome.say);
    }
  }

  /**
   * @param {DailyContract} daily
   * @param {boolean} won
   */
  function persistDailyOutcome(daily, won) {
    const run = getRun();
    const wasCurrent = isDailyCurrent(daily);
    if (!wasCurrent) {
      return {
        daily,
        won,
        wasCurrent: false,
        previous: null,
        savedResult: null
      };
    }
    const previous = loadDailyRecord(daily.date);
    const savedResult = saveDailyResult(daily, {
      outcome: won ? "escaped" : "defeated",
      elapsedMs: run.elapsedMs,
      moves: run.moves
    });
    return { daily, won, wasCurrent: true, previous, savedResult };
  }

  /**
   * @param {DailyContract} daily
   * @param {boolean} won
   * @param {ReturnType<typeof persistDailyOutcome> | null} [persistedOutcome]
   */
  function finishDailyRun(daily, won, persistedOutcome) {
    const run = getRun();
    const resolvedOutcome = persistedOutcome ?? persistDailyOutcome(daily, won);
    if (!resolvedOutcome.wasCurrent || !resolvedOutcome.savedResult) {
      elements.resultKicker.textContent = "UTC date changed";
      elements.resultTitle.textContent = "This Daily has expired.";
      elements.resultSummary.textContent =
        "The UTC date changed before this Run ended, so the result was not saved. Today’s current Daily is ready, and your Quest remains unchanged.";
      elements.resultAtlas.hidden = true;
      elements.resultAccessNote.hidden = true;
      elements.resultAccessNote.textContent = "";
      elements.replay.dataset.resultAction = "daily-return";
      elements.replay.textContent = "Return to Quest";
      elements.freshRun.hidden = false;
      elements.freshRun.textContent = "Start current Daily";
      elements.resultTime.textContent = formatTime(run.elapsedMs);
      elements.resultMoves.textContent = String(run.moves).padStart(3, "0");
      setSimpleResultCard(won);
      elements.resultSeed.textContent = daily.seed;
      elements.resultRank.textContent = "Expired";
      updateInterface();
      openDialog(elements.resultDialog);
      return;
    }
    const { previous, savedResult } = resolvedOutcome;
    const { record, persisted } = savedResult;
    const newBest =
      won &&
      (!previous?.completed ||
        previous.bestElapsedMs === null ||
        run.elapsedMs < previous.bestElapsedMs ||
        (run.elapsedMs === previous.bestElapsedMs &&
          (previous.bestMoves === null || run.moves < previous.bestMoves)));

    elements.resultKicker.textContent = persisted
      ? "Casual Daily · stored locally"
      : "Casual Daily · storage unavailable";
    elements.resultTitle.textContent = won
      ? "Daily Labyrinth complete."
      : "Today’s Daily ended.";
    const resultSummary = won
      ? "You escaped today’s shared maze. Your Quest, Atlas, Run Access, and Global Scoreboard did not change."
      : "You can try today’s shared maze again. Your Quest, Atlas, Run Access, and Global Scoreboard did not change.";
    elements.resultSummary.textContent = persisted
      ? resultSummary
      : `${resultSummary} This result could not be saved on this device.`;
    elements.resultAtlas.hidden = true;
    elements.resultAccessNote.hidden = true;
    elements.resultAccessNote.textContent = "";
    elements.replay.dataset.resultAction = "daily-return";
    elements.replay.textContent = "Return to Quest";
    elements.freshRun.hidden = false;
    elements.freshRun.textContent = "Play Daily again";
    elements.resultTime.textContent = formatTime(run.elapsedMs);
    elements.resultMoves.textContent = String(run.moves).padStart(3, "0");
    setSimpleResultCard(won);
    elements.resultSeed.textContent = daily.seed;
    elements.resultRank.textContent = !persisted
      ? "Not saved"
      : won
        ? newBest
          ? playerController.hasAuthenticatedUser()
            ? "Best on this device"
            : "Personal Best"
          : `Best ${formatTime(record.bestElapsedMs ?? 0)}`
        : "Not complete";
    updateInterface();
    openDialog(elements.resultDialog);
    if (won) {
      const localKicker = elements.resultKicker.textContent ?? "";
      const localSummary = elements.resultSummary.textContent ?? "";
      const localRank = elements.resultRank.textContent ?? "";
      const submittedLog = getRunActionLog();
      void submitVerifiedDailyRun(daily).catch(() => {
        if (
          getRun() !== run ||
          getActiveDaily()?.date !== daily.date ||
          getRunActionLog() !== submittedLog
        ) {
          return;
        }
        elements.resultKicker.textContent =
          `${localKicker} · verification unavailable`;
        elements.resultSummary.textContent =
          `${localSummary} Verified board check could not complete; your local Daily result stays saved.`;
        elements.resultRank.textContent = localRank;
        announce(
          "Daily verification could not complete. Your local result stays saved."
        );
      });
    }
  }

  elements.dailyClose.addEventListener("click", closeDailyDialog);
  elements.dailyDialog.addEventListener("cancel", (/** @type {Event} */ event) => {
    event.preventDefault();
    closeDailyDialog();
  });
  elements.dailyCopy.addEventListener("click", () => {
    void copyDailyLink();
  });
  elements.dailyConstellationRetry.addEventListener("click", retryConstellation);
  elements.dailyBoardRetry.addEventListener("click", retryVerifiedBoard);
  elements.dailyReturn.addEventListener("click", returnToQuest);

  return {
    resolveDailyRequest,
    loadDailyRecord,
    writeDailyLink,
    renderDailyBoardNote,
    startDailyRun,
    openDailyDialog,
    closeDailyDialog,
    clearDialogState,
    resetQuestionIndex,
    nextQuestion,
    copyDailyLink,
    retryConstellation,
    retryVerifiedBoard,
    persistDailyOutcome,
    finishDailyRun
  };
}
