import "./classroom.css";
import { createClerkBrowser } from "../player/clerk-browser.js";
import { createPlayerApiClient } from "../player/player-client.js";
import { getPublishedLearningDeckOptions } from "../questions/learning-deck-catalog.js";
import {
  buildPrivateReflectionPrompts,
  buildReviewedNextStepCards
} from "./classroom-debrief.js";
import {
  createQuestProgress,
  saveQuestProgress
} from "../game/quest-progress.js";
import {
  clearClassExpeditionSelection,
  saveClassExpeditionSelection
} from "./class-expedition-selection.js";
import {
  clearSelectedClassroom,
  loadSelectedClassroom,
  saveSelectedClassroom
} from "./classroom-selection.js";

const CLASSROOM_ID_PATTERN = /^org_[A-Za-z0-9_-]{3,120}$/;
const CHECKOUT_SESSION_ID_PATTERN = /^cs_[A-Za-z0-9_]{6,255}$/;
const PENDING_EXPEDITION_CHECKOUT_KEY = "echo-maze:expedition-checkout:v1";
const EXPEDITION_CAPACITY_POLL_ATTEMPTS = 5;
const EXPEDITION_CAPACITY_POLL_INTERVAL_MS = 1500;
const CHECKOUT_BANNER_CANCELED = "Checkout canceled. No charge applies.";
const CHECKOUT_BANNER_PENDING =
  "Payment received. Confirmation updates seat capacity now.";
const CHECKOUT_BANNER_CONFIRMED = "License confirmed. Seats are ready.";
const CHECKOUT_BANNER_TIMEOUT =
  "Payment received. Refresh shortly if seats stay locked.";

/**
 * @typedef {{
 *   classroomId: string,
 *   expeditionId: string,
 *   kind: "base" | "extension",
 *   baselineTotal: number
 * }} PendingExpeditionCheckout
 */

/** @returns {PendingExpeditionCheckout | null} */
function consumePendingExpeditionCheckout() {
  try {
    const store = globalThis.sessionStorage;
    const raw = store?.getItem(PENDING_EXPEDITION_CHECKOUT_KEY);
    if (raw) {
      store.removeItem(PENDING_EXPEDITION_CHECKOUT_KEY);
    }
    if (!raw) return null;
    const parsed = /** @type {Record<string, unknown>} */ (JSON.parse(raw));
    if (
      typeof parsed?.classroomId === "string" &&
      typeof parsed?.expeditionId === "string" &&
      (parsed.kind === "base" || parsed.kind === "extension") &&
      typeof parsed.baselineTotal === "number" &&
      Number.isFinite(parsed.baselineTotal)
    ) {
      return {
        classroomId: parsed.classroomId,
        expeditionId: parsed.expeditionId,
        kind: parsed.kind,
        baselineTotal: parsed.baselineTotal
      };
    }
  } catch {
    // Private browsing or blocked sessionStorage falls back to workspace polling.
  }
  return null;
}

/** @param {PendingExpeditionCheckout} context */
function savePendingExpeditionCheckout(context) {
  try {
    globalThis.sessionStorage?.setItem(
      PENDING_EXPEDITION_CHECKOUT_KEY,
      JSON.stringify(context)
    );
  } catch {
    // Ignore storage quota or private-mode failures before navigation.
  }
}

/** @type {WeakMap<HTMLElement, () => void>} */
const activeClassroomCleanups = new WeakMap();

/**
 * Parse and strip Class Expedition Stripe Checkout return parameters.
 *
 * @param {string} href
 * @returns {{
 *   outcome: "success" | "canceled",
 *   sessionId: string | null,
 *   cleanUrl: string
 * } | null}
 */
export function parseExpeditionCheckoutReturn(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const outcome = url.searchParams.get("expedition-checkout");
  if (outcome !== "success" && outcome !== "canceled") {
    return null;
  }
  const rawSessionId = url.searchParams.get("session_id");
  const sessionId =
    rawSessionId && CHECKOUT_SESSION_ID_PATTERN.test(rawSessionId)
      ? rawSessionId
      : null;
  url.searchParams.delete("expedition-checkout");
  url.searchParams.delete("session_id");
  return {
    outcome,
    sessionId,
    cleanUrl: `${url.pathname}${url.search}${url.hash}`
  };
}

/**
 * Enforce HTTPS Stripe Checkout origin before browser navigation.
 *
 * @param {unknown} checkoutUrl
 * @returns {string | null}
 */
export function validateStripeCheckoutUrl(checkoutUrl) {
  if (typeof checkoutUrl !== "string" || checkoutUrl.length === 0) {
    return null;
  }
  let destination;
  try {
    destination = new URL(checkoutUrl);
  } catch {
    return null;
  }
  if (
    destination.protocol !== "https:" ||
    destination.hostname !== "checkout.stripe.com" ||
    destination.port !== "" ||
    destination.username !== "" ||
    destination.password !== ""
  ) {
    return null;
  }
  return destination.href;
}

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   role: "teacher" | "student"
 * }} Classroom
 */

/**
 * @param {HTMLElement} root
 * @param {{
 *   clerk?: {
 *     initialize: () => Promise<boolean>,
 *     getToken: () => Promise<string | null>,
 *     user: { id?: string } | null,
 *     openSignIn: () => Promise<boolean>,
 *     openSignUp: () => Promise<boolean>,
 *     signOut: () => Promise<void>
 *   },
 *   client?: {
 *     listClassrooms: () => Promise<{ classrooms?: unknown }>,
 *     createClassroom: (name: string) => Promise<{
 *       classroom: { id: string, name: string }
 *     }>,
     *     getClassroomProgress: (classroomId: string) => Promise<{
     *       progress?: Record<string, unknown>[],
     *       truncated?: boolean
     *     }>,
 *     getClassroomDomain: (classroomId: string) => Promise<{
 *       domain: string | null
 *     }>,
 *     registerClassroomDomain: (
 *       classroomId: string,
 *       domain: string
 *     ) => Promise<{ domain: string }>,
 *     inviteClassroomStudent: (
 *       classroomId: string,
 *       email: string
 *     ) => Promise<{
 *       invitation: {
 *         id: string,
 *         emailAddress: string,
 *         status: string,
 *         url: string | null
 *       }
 *     }>,
 *     listClassExpeditions: (classroomId: string) => Promise<{
 *       expeditions?: unknown
 *     }>,
 *     createClassExpedition: (
 *       classroomId: string,
 *       input: {
 *         atlasRegion: number,
 *         levelId: string,
 *         learningDeckId: string,
 *         learningDeckRevision: string,
 *         completionDate?: string | null
 *       }
 *     ) => Promise<{ expedition: Record<string, unknown> }>,
 *     setClassExpeditionStatus: (
 *       classroomId: string,
 *       expeditionId: string,
 *       status: "open" | "closed"
 *     ) => Promise<{ expedition: Record<string, unknown> }>,
 *     getClassExpeditionCapacity: (
 *       classroomId: string,
 *       expeditionId: string
 *     ) => Promise<{ capacity?: Record<string, unknown> }>,
 *     listClassExpeditionGrants: (
 *       classroomId: string,
 *       expeditionId: string
 *     ) => Promise<{ grants?: unknown }>,
 *     getClassExpeditionProgress: (
 *       classroomId: string,
 *       expeditionId: string
 *     ) => Promise<{ progress?: Record<string, unknown> }>,
 *     getClassExpeditionConstellation: (
 *       classroomId: string,
 *       expeditionId: string
 *     ) => Promise<{ constellation?: Record<string, unknown> }>,
 *     purchaseClassExpeditionLicense: (
 *       classroomId: string,
 *       expeditionId: string,
 *       kind: "base" | "extension"
 *     ) => Promise<{ checkoutUrl?: string, purchaseId?: string }>
 *   },
 *   navigate?: (path: string) => void,
 *   clipboard?: { writeText: (value: string) => Promise<void> },
 *   storage?: {
 *     getItem: (key: string) => string | null,
 *     setItem: (key: string, value: string) => unknown,
 *     removeItem: (key: string) => unknown
 *   },
 *   pollIntervalMs?: number,
 *   signal?: AbortSignal
 * }} [dependencies]
 */
export async function renderClassroom(root, dependencies = {}) {
  activeClassroomCleanups.get(root)?.();
  let initialized = false;
  let destroyed = false;
  /** @type {Set<() => void>} */
  const activePollCancels = new Set();

  function cancelActivePolls() {
    for (const cancel of activePollCancels) {
      cancel();
    }
    activePollCancels.clear();
  }

  /** @param {PageTransitionEvent} event */
  function handlePageHide(event) {
    if (event.persisted) {
      cancelActivePolls();
      return;
    }
    teardown();
  }

  /** @param {PageTransitionEvent} event */
  function handlePageShow(event) {
    if (event.persisted && !destroyed && initialized) {
      void loadWorkspace();
    }
  }

  function teardown() {
    if (destroyed) return;
    destroyed = true;
    cancelActivePolls();
    window.removeEventListener("pagehide", handlePageHide);
    window.removeEventListener("pageshow", handlePageShow);
    dependencies.signal?.removeEventListener("abort", teardown);
    if (activeClassroomCleanups.get(root) === teardown) {
      activeClassroomCleanups.delete(root);
    }
  }

  activeClassroomCleanups.set(root, teardown);
  window.addEventListener("pagehide", handlePageHide);
  window.addEventListener("pageshow", handlePageShow);
  if (dependencies.signal) {
    if (dependencies.signal.aborted) {
      teardown();
      return;
    }
    dependencies.signal.addEventListener("abort", teardown, { once: true });
  }

  const checkoutReturn = parseExpeditionCheckoutReturn(window.location.href);
  const pendingCheckoutContext = checkoutReturn
    ? consumePendingExpeditionCheckout()
    : null;
  if (checkoutReturn) {
    window.history.replaceState({}, "", checkoutReturn.cleanUrl);
  }
  /**
   * @type {{
   *   state: "canceled" | "pending" | "confirmed" | "timeout",
   *   message: string
   * } | null}
   */
  let checkoutBanner =
    checkoutReturn?.outcome === "canceled"
      ? { state: "canceled", message: CHECKOUT_BANNER_CANCELED }
      : checkoutReturn?.outcome === "success"
        ? { state: "pending", message: CHECKOUT_BANNER_PENDING }
        : null;
  /** @type {Set<HTMLElement>} */
  const checkoutBannerElements = new Set();
  const pollIntervalMs =
    typeof dependencies.pollIntervalMs === "number" &&
    dependencies.pollIntervalMs >= 0
      ? dependencies.pollIntervalMs
      : EXPEDITION_CAPACITY_POLL_INTERVAL_MS;

  /**
   * @param {"canceled" | "pending" | "confirmed" | "timeout"} nextState
   * @param {string} nextMessage
   */
  function updateCheckoutBanner(nextState, nextMessage) {
    checkoutBanner = { state: nextState, message: nextMessage };
    for (const bannerEl of checkoutBannerElements) {
      if (!bannerEl.isConnected) {
        checkoutBannerElements.delete(bannerEl);
        continue;
      }
      bannerEl.dataset.checkoutState = nextState;
      bannerEl.textContent = nextMessage;
      bannerEl.hidden = false;
    }
  }

  const clerk =
    dependencies.clerk ??
    createClerkBrowser({
      onChange: () => {
        if (initialized && !destroyed) {
          void loadWorkspace();
        }
      }
    });
  const client =
    dependencies.client ??
    createPlayerApiClient({ getToken: clerk.getToken });
  const rawNavigate =
    dependencies.navigate ?? ((path) => window.location.assign(path));
  /** @param {string} path */
  function navigate(path) {
    rawNavigate(path);
    cancelActivePolls();
  }
  const clipboard = Object.hasOwn(dependencies, "clipboard")
    ? dependencies.clipboard
    : globalThis.navigator?.clipboard;
  const storage = dependencies.storage ?? globalThis.localStorage;
  /** @type {Classroom[] | null} */
  let lastClassrooms = null;
  /** @type {string | null} */
  let lastUserId = null;
  let workspaceEpoch = 0;

  root.innerHTML = `
    <a class="skip-link" href="#classroom-main">Skip to Classroom</a>
    <nav class="classroom-nav" aria-label="Classroom navigation">
      <a class="wordmark" href="/">Echo Maze</a>
      <p>Classroom field guide</p>
      <div class="classroom-nav__actions">
        <button class="control-button" data-action="refresh" type="button">Refresh</button>
        <a class="control-link" href="/play">Play</a>
        <button class="control-button" data-action="sign-out" type="button" hidden>Sign out</button>
      </div>
    </nav>
    <main class="classroom-workbench" id="classroom-main" tabindex="-1">
      <header class="classroom-heading">
        <div>
          <p class="section-label">Classroom</p>
          <h1>Choose where this Quest belongs.</h1>
        </div>
        <p>
          Personal Play stays yours. Class Play shares only thresholded,
          Classroom-wide objective signals with your Teacher—never prompts,
          answers, identities, or question timelines.
        </p>
      </header>
      <p class="classroom-status" id="classroom-status" role="status" aria-live="polite">
        Opening the field guide…
      </p>
      <div id="classroom-content" aria-busy="true"></div>
    </main>
  `;

  const content = requiredElement(root, "classroom-content", HTMLElement);
  const status = requiredElement(root, "classroom-status", HTMLElement);
  const refresh = root.querySelector("[data-action='refresh']");
  const signOut = root.querySelector("[data-action='sign-out']");
  refresh?.addEventListener("click", () => void loadWorkspace());
  signOut?.addEventListener("click", async () => {
    await clerk.signOut();
    await loadWorkspace();
  });

  let clerkReady;
  try {
    clerkReady = await clerk.initialize();
  } catch {
    clerkReady = false;
  }
  if (destroyed) {
    return;
  }
  initialized = true;
  if (!clerkReady) {
    renderUnavailable();
    return;
  }
  await loadWorkspace();

  async function loadWorkspace() {
    cancelActivePolls();
    const requestEpoch = ++workspaceEpoch;
    const userId = clerk.user?.id;
    if (!userId) {
      lastClassrooms = null;
      lastUserId = null;
      renderSignedOut();
      return;
    }
    if (lastUserId !== userId) {
      lastClassrooms = null;
      lastUserId = userId;
    }
    if (signOut instanceof HTMLButtonElement) {
      signOut.hidden = false;
    }
    root.dataset.classroomState = "loading";
    status.textContent = "Loading synchronized Classroom Memberships…";
    content.setAttribute("aria-busy", "true");
    if (lastClassrooms === null) {
      content.innerHTML = loadingMarkup();
    }
    try {
      const result = await client.listClassrooms();
      if (
        requestEpoch !== workspaceEpoch ||
        clerk.user?.id !== userId
      ) {
        return;
      }
      const classrooms = normalizeClassrooms(result.classrooms);
      const selectedClassroom = loadSelectedClassroom(storage, userId);
      const selectionWasRemoved =
        selectedClassroom !== null &&
        !classrooms.some((entry) => entry.id === selectedClassroom);
      if (selectionWasRemoved) {
        clearSelectedClassroom(storage, userId);
        root.dataset.classroomSelectionFallback = "true";
      } else {
        delete root.dataset.classroomSelectionFallback;
      }
      lastClassrooms = classrooms;
      root.dataset.classroomState = "ready";
      status.textContent =
        selectionWasRemoved
          ? "The selected Classroom Membership is no longer available. Personal Play is active."
          : classrooms.length === 0
          ? "No synchronized Classroom Memberships yet."
          : `${classrooms.length} synchronized Classroom${
              classrooms.length === 1 ? "" : "s"
            }.`;
      content.removeAttribute("aria-busy");
      renderReady(classrooms);
    } catch {
      if (
        requestEpoch !== workspaceEpoch ||
        clerk.user?.id !== userId
      ) {
        return;
      }
      content.removeAttribute("aria-busy");
      if (lastClassrooms !== null) {
        root.dataset.classroomState = "stale";
        status.textContent =
          "Showing the last loaded view. Refresh when the connection returns.";
        renderReady(lastClassrooms);
        return;
      }
      root.dataset.classroomState = "error";
      status.textContent = "Classroom data could not load.";
      content.innerHTML = `
        <section class="classroom-message classroom-message--error" role="alert">
          <p class="section-label">Connection lost</p>
          <h2>Your Classroom view is unavailable.</h2>
          <p>Try again. Personal Play is still ready.</p>
          <button class="primary-button" data-action="retry" type="button">Try again</button>
        </section>
      `;
      content
        .querySelector("[data-action='retry']")
        ?.addEventListener("click", () => void loadWorkspace());
    }
  }

  function renderSignedOut() {
    root.dataset.classroomState = "signed-out";
    if (signOut instanceof HTMLButtonElement) {
      signOut.hidden = true;
    }
    status.textContent = "Sign in is required for Classroom Memberships.";
    content.removeAttribute("aria-busy");
    content.innerHTML = `
      <section class="classroom-message">
        <p class="section-label">Signed out</p>
        <h2>Sign in to open your Classroom.</h2>
        <p>Guest and Personal Play still work without a Classroom.</p>
        <div class="classroom-actions">
          <button class="primary-button" data-action="sign-in" type="button">Sign in</button>
          <button class="control-button" data-action="sign-up" type="button">Create account</button>
          <a class="control-link" href="/play">Personal Play</a>
        </div>
      </section>
    `;
    content
      .querySelector("[data-action='sign-in']")
      ?.addEventListener("click", () => void clerk.openSignIn());
    content
      .querySelector("[data-action='sign-up']")
      ?.addEventListener("click", () => void clerk.openSignUp());
  }

  function renderUnavailable() {
    root.dataset.classroomState = "unavailable";
    status.textContent = "Classroom sign-in is unavailable.";
    content.removeAttribute("aria-busy");
    content.innerHTML = `
      <section class="classroom-message classroom-message--error" role="alert">
        <p class="section-label">Classroom unavailable</p>
        <h2>Sign-in services could not open.</h2>
        <p>Reload to retry, or keep exploring in Personal Play.</p>
        <div class="classroom-actions">
          <a class="primary-button" href="/class">Reload</a>
          <a class="control-link" href="/play">Personal Play</a>
        </div>
      </section>
    `;
  }

  /** @param {Classroom[]} classrooms */
  function renderReady(classrooms) {
    checkoutBannerElements.clear();
    content.replaceChildren();
    const grid = document.createElement("div");
    grid.className = "classroom-grid";
    const memberships = document.createElement("section");
    memberships.className = "classroom-panel classroom-panel--memberships";
    memberships.innerHTML = `
      <div class="classroom-panel__heading">
        <div>
          <p class="section-label">Play context</p>
          <h2>Your synchronized Classrooms</h2>
        </div>
        <button class="control-button" data-action="personal-play" type="button">
          Personal Play
        </button>
      </div>
      <div class="classroom-list"></div>
    `;
    memberships
      .querySelector("[data-action='personal-play']")
      ?.addEventListener("click", () => {
        clearSelectedClassroom(storage, clerk.user?.id);
        clearClassExpeditionSelection(storage, clerk.user?.id);
        navigate("/play");
      });
    const list = /** @type {HTMLElement} */ (
      memberships.querySelector(".classroom-list")
    );
    if (classrooms.length === 0) {
      const empty = document.createElement("div");
      empty.className = "classroom-empty";
      empty.innerHTML = `
        <p class="section-label">No Membership yet</p>
        <h3>Start a Classroom, or accept an invitation.</h3>
        <p>After Clerk confirms it, refresh this page to see it here.</p>
      `;
      list.append(empty);
    } else {
      for (const entry of classrooms) {
        list.append(classroomCard(entry));
      }
    }
    grid.append(memberships, createClassroomPanel());
    const teacherClassrooms = classrooms.filter(
      (entry) => entry.role === "teacher"
    );
    const matchingTargetClassroom = pendingCheckoutContext
      ? teacherClassrooms.some(
          (entry) => entry.id === pendingCheckoutContext.classroomId
        )
      : false;
    const workspaceReturnTracker = {
      workspaceEpoch,
      shouldPoll: checkoutBanner?.state === "pending",
      pendingPanelLoads: matchingTargetClassroom ? 1 : teacherClassrooms.length,
      pendingInitialChecks: 0,
      activePolls: 0,
      confirmed: false,
      sawPaidCard: false,
      sawPollTimeout: false,
      target: matchingTargetClassroom ? pendingCheckoutContext : null
    };
    for (const teacherClassroom of teacherClassrooms) {
      grid.append(teacherPanel(teacherClassroom, workspaceReturnTracker));
    }
    content.append(grid);
  }

  /** @param {Classroom} entry */
  function classroomCard(entry) {
    const card = document.createElement("article");
    card.className = "classroom-card";
    const label = document.createElement("p");
    label.className = "section-label";
    label.textContent = entry.role === "teacher" ? "Teacher" : "Student";
    const heading = document.createElement("h3");
    heading.textContent = entry.name;
    const copy = document.createElement("p");
    copy.textContent =
      entry.role === "teacher"
        ? "Guide this class or enter its Maze."
        : "Enter this class without changing the Quest rules.";
    const play = document.createElement("button");
    play.className = "primary-button";
    play.type = "button";
    play.dataset.classPlay = entry.id;
    play.textContent = "Class Play";
    play.addEventListener("click", () => {
      // Plain Class Play is not an assigned Expedition: retire any stale
      // Expedition selection so Grants only govern explicit Expedition play.
      clearClassExpeditionSelection(storage, clerk.user?.id);
      if (saveSelectedClassroom(entry.id, storage, clerk.user?.id)) {
        navigate("/play");
        return;
      }
      status.textContent =
        "This browser could not save the Class Play choice. Personal Play remains active.";
    });
    card.append(label, heading, copy, play);
    if (entry.role === "student") {
      card.append(studentExpeditionSection(entry));
    }
    return card;
  }

  /** @param {Classroom} entry */
  function studentExpeditionSection(entry) {
    const section = document.createElement("div");
    section.className = "classroom-student-expeditions";
    section.innerHTML = `
      <p class="section-label">Class Expeditions</p>
      <div class="classroom-student-expeditions__list" aria-busy="true">
        ${loadingMarkup()}
      </div>
    `;
    const list = /** @type {HTMLElement} */ (
      section.querySelector(".classroom-student-expeditions__list")
    );
    void (async () => {
      try {
        const result = await client.listClassExpeditions(entry.id);
        const expeditions = Array.isArray(result.expeditions)
          ? /** @type {Record<string, unknown>[]} */ (result.expeditions)
          : [];
        list.removeAttribute("aria-busy");
        list.replaceChildren();
        if (expeditions.length === 0) {
          const note = document.createElement("p");
          note.textContent =
            "No Class Expedition is assigned yet. Class Play above still works.";
          list.append(note);
          return;
        }
        for (const record of expeditions) {
          list.append(await studentExpeditionCard(entry, record));
        }
      } catch {
        list.removeAttribute("aria-busy");
        list.innerHTML = `
          <p class="classroom-inline-error" role="alert">
            Class Expeditions are unavailable right now.
          </p>
        `;
      }
    })();
    return section;
  }

  /**
   * @param {Classroom} entry
   * @param {Record<string, unknown>} record
   */
  async function studentExpeditionCard(entry, record) {
    const card = document.createElement("article");
    card.className = "classroom-expedition-card";
    card.dataset.studentExpedition = String(record.id);
    /** @type {Record<string, unknown>[]} */
    let grants = [];
    // "The lookup failed" and "there are no Grants" must stay distinguishable:
    // treating a blip as no Grants would re-seed Quest Progress back to the
    // Region's first Labyrinth and erase what the Explorer already escaped.
    let grantsKnown = true;
    try {
      const result = await client.listClassExpeditionGrants(
        entry.id,
        String(record.id)
      );
      grants = Array.isArray(result.grants)
        ? /** @type {Record<string, unknown>[]} */ (result.grants)
        : [];
    } catch {
      grants = [];
      grantsKnown = false;
    }
    const escaped = grants.filter(
      (grant) => grant.status === "escaped"
    ).length;
    const heading = document.createElement("h4");
    heading.textContent = `Region ${Number(record.atlasRegion)}`;
    const facts = document.createElement("p");
    facts.textContent = `${escaped} of 4 Labyrinths escaped · ${
      record.status === "open" ? "Open" : "Closed"
    }${
      record.completionDate
        ? ` · finish by ${String(record.completionDate)} (advisory)`
        : ""
    }`;
    const start = document.createElement("button");
    start.className = "primary-button";
    start.type = "button";
    start.dataset.action = "start-class-expedition";
    start.textContent =
      grants.length > 0 || !grantsKnown
        ? "Continue Class Expedition"
        : "Start Class Expedition";
    if (record.status !== "open" && grantsKnown && grants.length === 0) {
      start.disabled = true;
    }
    if (escaped >= 4) {
      start.disabled = true;
      start.textContent = "Class Expedition complete";
    }
    start.addEventListener("click", () => {
      const userId = clerk.user?.id;
      if (!saveSelectedClassroom(entry.id, storage, userId)) {
        status.textContent =
          "This browser could not save the Class Play choice. Personal Play remains active.";
        return;
      }
      const atlasRegion = Number(record.atlasRegion);
      if (grantsKnown && grants.length === 0) {
        /** @type {ReturnType<typeof saveQuestProgress>} */
        let questSave;
        try {
          questSave = saveQuestProgress(
            createQuestProgress(
              String(record.levelId),
              (atlasRegion - 1) * 4 + 1,
              undefined,
              {
                deckId: String(record.learningDeckId),
                revisionId: String(record.learningDeckRevision)
              }
            ),
            storage
          );
        } catch {
          // createQuestProgress rejects an unknown Quest Level or a Learning
          // Deck revision that is no longer published — exactly what a Deck
          // republished after assignment produces. Saying so beats a button
          // that silently does nothing.
          status.textContent =
            "This Class Expedition needs a fresh assignment from your Teacher before it can start.";
          return;
        }
        if (!questSave.saved) {
          status.textContent =
            "This browser could not save the Class Expedition. Personal Play remains active.";
          return;
        }
      }
      saveClassExpeditionSelection(storage, userId, {
        classroomId: entry.id,
        expeditionId: String(record.id),
        atlasRegion,
        levelId: String(record.levelId),
        learningDeckId: String(record.learningDeckId),
        learningDeckRevision: String(record.learningDeckRevision)
      });
      navigate("/play");
    });
    card.append(heading, facts, start);
    const reflectionPrompts = buildPrivateReflectionPrompts({
      escapedCount: escaped,
      regionComplete: escaped >= 4
    });
    if (reflectionPrompts.length > 0) {
      card.append(privateReflectionCard(reflectionPrompts));
    }
    return card;
  }

  function createClassroomPanel() {
    const panel = document.createElement("section");
    panel.className = "classroom-panel classroom-panel--create";
    panel.innerHTML = `
      <p class="section-label">New Classroom</p>
      <h2>Open a field guide for your group.</h2>
      <p>
        Clerk creates the Classroom first. It appears here only after the
        signed webhook synchronizes your Teacher Membership.
      </p>
      <form class="classroom-form" id="classroom-create-form">
        <label for="classroom-name">Classroom name</label>
        <div class="classroom-form__row">
          <input
            id="classroom-name"
            name="name"
            type="text"
            minlength="1"
            maxlength="120"
            autocomplete="organization"
            required
          />
          <button class="primary-button" type="submit">Create</button>
        </div>
        <p class="classroom-form__status" role="status" aria-live="polite"></p>
      </form>
    `;
    const form = /** @type {HTMLFormElement} */ (
      panel.querySelector("#classroom-create-form")
    );
    const input = /** @type {HTMLInputElement} */ (
      panel.querySelector("#classroom-name")
    );
    const formStatus = /** @type {HTMLElement} */ (
      panel.querySelector(".classroom-form__status")
    );
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const submit = form.querySelector("button[type='submit']");
      if (submit instanceof HTMLButtonElement) submit.disabled = true;
      formStatus.textContent = "Creating in Clerk…";
      try {
        const result = await client.createClassroom(input.value);
        input.value = "";
        formStatus.textContent = `${result.classroom.name} was created. Waiting for signed webhook synchronization—use Refresh shortly.`;
      } catch (error) {
        formStatus.textContent = readableError(
          error,
          "Classroom creation failed. Check the name and try again."
        );
      } finally {
        if (submit instanceof HTMLButtonElement) submit.disabled = false;
      }
    });
    return panel;
  }

  /**
   * @param {Classroom} entry
   * @param {{
   *   workspaceEpoch: number,
   *   shouldPoll: boolean,
   *   pendingPanelLoads: number,
   *   pendingInitialChecks: number,
   *   activePolls: number,
   *   confirmed: boolean,
   *   sawPaidCard: boolean,
   *   sawPollTimeout: boolean,
   *   target: PendingExpeditionCheckout | null
   * }} workspaceReturnTracker
   */
  function teacherPanel(entry, workspaceReturnTracker) {
    const panel = document.createElement("section");
    let progressEpoch = 0;
    let domainEpoch = 0;
    let expeditionEpoch = 0;
    let panelReturnLoadSettled = false;
    let panelPendingChecks = 0;
    let panelActivePolls = 0;
    /** @type {Set<() => void>} */
    const panelPollCancels = new Set();

    function cancelPanelPolls() {
      for (const cancel of panelPollCancels) {
        cancel();
        activePollCancels.delete(cancel);
      }
      panelPollCancels.clear();
      if (panelActivePolls > 0) {
        workspaceReturnTracker.activePolls = Math.max(
          0,
          workspaceReturnTracker.activePolls - panelActivePolls
        );
        panelActivePolls = 0;
      }
      if (panelPendingChecks > 0) {
        workspaceReturnTracker.pendingInitialChecks = Math.max(
          0,
          workspaceReturnTracker.pendingInitialChecks - panelPendingChecks
        );
        panelPendingChecks = 0;
      }
    }
    panel.className = "classroom-panel classroom-panel--teacher";
    panel.dataset.teacherClassroom = entry.id;
    const inviteInputId = `classroom-invite-email-${entry.id}`;
    const domainInputId = `classroom-domain-${entry.id}`;
    const domainStatusId = `classroom-domain-status-${entry.id}`;
    panel.innerHTML = `
      <div class="classroom-panel__heading">
        <div>
          <p class="section-label">Teacher tools</p>
          <h2></h2>
        </div>
        <span class="classroom-privacy">Counts only</span>
      </div>
      <div class="classroom-domain">
        <p class="section-label">Automatic roster</p>
        <h3>Verified school domain</h3>
        <p class="classroom-domain__copy">
          Students can join after Clerk verifies a primary email on this exact
          domain. Public email domains are not accepted.
        </p>
        <form
          class="classroom-form"
          data-classroom-domain="${entry.id}"
          aria-busy="true"
        >
          <label for="${domainInputId}">School email domain</label>
          <div class="classroom-form__row">
            <input
              id="${domainInputId}"
              name="domain"
              type="text"
              inputmode="url"
              autocapitalize="none"
              autocomplete="off"
              spellcheck="false"
              placeholder="students.school.example"
              pattern="(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)+[A-Za-z]{2,63}"
              aria-describedby="${domainStatusId}"
              required
            />
            <button class="primary-button" type="submit" disabled>
              Save domain
            </button>
          </div>
          <p
            class="classroom-form__status"
            id="${domainStatusId}"
            role="status"
            aria-live="polite"
          >Checking the current domain...</p>
        </form>
      </div>
      <form class="classroom-form" data-classroom-invite="${entry.id}">
        <label for="${inviteInputId}">Student email</label>
        <div class="classroom-form__row">
          <input
            id="${inviteInputId}"
            name="email"
            type="email"
            autocomplete="email"
            inputmode="email"
            required
          />
          <button class="primary-button" type="submit">Send invite</button>
        </div>
        <p class="classroom-form__status" role="status" aria-live="polite"></p>
        <div class="classroom-invitation-result"></div>
      </form>
      <div class="classroom-expeditions">
        <div class="classroom-progress__heading">
          <div>
            <p class="section-label">Class Expeditions</p>
            <h3>Assigned Region journeys</h3>
          </div>
          <button class="control-button" data-action="refresh-expeditions" type="button">
            Refresh Expeditions
          </button>
        </div>
        <p class="classroom-domain__copy">
          One Class Expedition assigns one four-Labyrinth Atlas Region at one
          Quest Level and one published Learning Deck revision. Students never
          see a paywall, and a completion date is advice, not a lock.
        </p>
        <p
          class="classroom-inline-note"
          data-expedition-checkout-banner
          role="status"
          aria-live="polite"
          hidden
        ></p>
        <div class="classroom-expeditions__list" aria-busy="true">
          ${loadingMarkup()}
        </div>
        <form class="classroom-form" data-classroom-expedition="${entry.id}">
          <label for="expedition-region-${entry.id}">Atlas Region</label>
          <select id="expedition-region-${entry.id}" name="atlasRegion">
            <option value="1">Region 1 — Labyrinths 1 to 4</option>
            <option value="2">Region 2 — Labyrinths 5 to 8</option>
            <option value="3">Region 3 — Labyrinths 9 to 12</option>
            <option value="4">Region 4 — Labyrinths 13 to 16</option>
            <option value="5">Region 5 — Labyrinths 17 to 20</option>
          </select>
          <label for="expedition-level-${entry.id}">Quest Level</label>
          <select id="expedition-level-${entry.id}" name="levelId">
            <option value="bright-start">Bright Start</option>
            <option value="trail-scout">Trail Scout</option>
            <option value="maze-master">Maze Master</option>
          </select>
          <label for="expedition-deck-${entry.id}">Learning Deck</label>
          <select id="expedition-deck-${entry.id}" name="learningDeckId"></select>
          <label for="expedition-date-${entry.id}">
            Completion date (advisory, optional)
          </label>
          <input
            id="expedition-date-${entry.id}"
            name="completionDate"
            type="date"
          />
          <button class="primary-button" type="submit">
            Assign Class Expedition
          </button>
          <p class="classroom-form__status" role="status" aria-live="polite"></p>
        </form>
      </div>
      <div class="classroom-progress">
        <div class="classroom-progress__heading">
          <div>
            <p class="section-label">Expedition debrief</p>
            <h3>Classroom objective signals</h3>
          </div>
          <button class="control-button" data-action="refresh-progress" type="button">
            Refresh counts
          </button>
        </div>
        <p class="classroom-domain__copy">
          Signals appear only after three or more Classroom responses. Reviewed
          next-step activities stay supportive and never diagnose a Student.
        </p>
        <div class="classroom-progress__content" aria-busy="true">
          ${loadingMarkup()}
        </div>
      </div>
    `;
    const title = panel.querySelector("h2");
    if (title) title.textContent = entry.name;
    const checkoutBannerEl = /** @type {HTMLElement} */ (
      panel.querySelector("[data-expedition-checkout-banner]")
    );
    const showsCheckoutBanner =
      !workspaceReturnTracker.target ||
      workspaceReturnTracker.target.classroomId === entry.id;
    if (showsCheckoutBanner) {
      checkoutBannerElements.add(checkoutBannerEl);
      if (checkoutBanner) {
        checkoutBannerEl.dataset.checkoutState = checkoutBanner.state;
        checkoutBannerEl.textContent = checkoutBanner.message;
        checkoutBannerEl.hidden = false;
      }
    }
    const domainForm = /** @type {HTMLFormElement} */ (
      panel.querySelector("[data-classroom-domain]")
    );
    const domainInput = /** @type {HTMLInputElement} */ (
      domainForm.querySelector("input[name='domain']")
    );
    const domainSubmit = /** @type {HTMLButtonElement} */ (
      domainForm.querySelector("button[type='submit']")
    );
    const domainStatus = /** @type {HTMLElement} */ (
      domainForm.querySelector(".classroom-form__status")
    );
    let domainWasEdited = false;
    domainInput.addEventListener("input", () => {
      domainWasEdited = true;
      domainInput.removeAttribute("aria-invalid");
      if (domainForm.dataset.state === "error") {
        delete domainForm.dataset.state;
        domainStatus.setAttribute("role", "status");
        domainStatus.textContent =
          "Use the domain after @ in your verified school email.";
      }
    });
    domainInput.addEventListener("blur", () => {
      if (domainInput.value && !domainInput.checkValidity()) {
        showDomainError(
          "Enter a full school domain, such as students.school.example."
        );
      }
    });
    domainForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!domainInput.checkValidity()) {
        showDomainError(
          "Enter a full school domain, such as students.school.example."
        );
        domainInput.focus();
        return;
      }
      domainSubmit.disabled = true;
      domainSubmit.textContent = "Saving...";
      domainForm.dataset.state = "loading";
      domainForm.setAttribute("aria-busy", "true");
      domainStatus.setAttribute("role", "status");
      domainStatus.textContent = "Verifying your Clerk primary email...";
      try {
        const result = await client.registerClassroomDomain(
          entry.id,
          domainInput.value
        );
        domainInput.value = result.domain;
        domainWasEdited = false;
        domainForm.dataset.state = "success";
        domainStatus.textContent =
          `${result.domain} is ready for verified student accounts.`;
      } catch (error) {
        showDomainError(
          readableError(
            error,
            "Domain registration failed. Check the domain and try again."
          )
        );
      } finally {
        domainForm.removeAttribute("aria-busy");
        domainSubmit.disabled = false;
        domainSubmit.textContent = "Save domain";
      }
    });
    /**
     * @param {HTMLFormElement} targetForm
     * @param {HTMLElement} statusEl
     * @param {string} pendingText
     * @param {() => Promise<void>} run
     * @param {string} fallbackError
     */
    function bindSubmit(targetForm, statusEl, pendingText, run, fallbackError) {
      targetForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const submit = targetForm.querySelector("button[type='submit']");
        if (submit instanceof HTMLButtonElement) submit.disabled = true;
        statusEl.textContent = pendingText;
        try {
          await run();
        } catch (error) {
          statusEl.textContent = readableError(error, fallbackError);
        } finally {
          if (submit instanceof HTMLButtonElement) submit.disabled = false;
        }
      });
    }

    const form = /** @type {HTMLFormElement} */ (
      panel.querySelector("[data-classroom-invite]")
    );
    const email = /** @type {HTMLInputElement} */ (
      panel.querySelector("input[name='email']")
    );
    const formStatus = /** @type {HTMLElement} */ (
      form.querySelector(".classroom-form__status")
    );
    bindSubmit(
      form,
      formStatus,
      "Sending through Clerk…",
      async () => {
        const result = await client.inviteClassroomStudent(entry.id, email.value);
        formStatus.textContent = `Invitation sent to ${result.invitation.emailAddress}.`;
        renderInvitationResult(
          /** @type {HTMLElement} */ (
            form.querySelector(".classroom-invitation-result")
          ),
          result.invitation
        );
        email.value = "";
      },
      "Invitation failed. Confirm the email and try again."
    );
    panel
      .querySelector("[data-action='refresh-progress']")
      ?.addEventListener("click", () => void loadProgress());
    const expeditionForm = /** @type {HTMLFormElement} */ (
      panel.querySelector("[data-classroom-expedition]")
    );
    const expeditionDeckSelect = /** @type {HTMLSelectElement} */ (
      expeditionForm.querySelector("select[name='learningDeckId']")
    );
    for (const option of getPublishedLearningDeckOptions()) {
      const element = el("option", "", `${option.label} — ${option.description}`);
      element.value = option.deckId;
      element.dataset.revision = option.revisionId;
      expeditionDeckSelect.append(element);
    }
    const expeditionStatus = /** @type {HTMLElement} */ (
      expeditionForm.querySelector(".classroom-form__status")
    );
    bindSubmit(
      expeditionForm,
      expeditionStatus,
      "Assigning the Class Expedition…",
      async () => {
        const region = Number(
          /** @type {HTMLSelectElement} */ (
            expeditionForm.querySelector("select[name='atlasRegion']")
          ).value
        );
        const levelId = /** @type {HTMLSelectElement} */ (
          expeditionForm.querySelector("select[name='levelId']")
        ).value;
        const deckOption =
          expeditionDeckSelect.selectedOptions[0] ??
          expeditionDeckSelect.options[0];
        const completionDate = /** @type {HTMLInputElement} */ (
          expeditionForm.querySelector("input[name='completionDate']")
        ).value;
        await client.createClassExpedition(entry.id, {
          atlasRegion: region,
          levelId,
          learningDeckId: deckOption.value,
          learningDeckRevision: deckOption.dataset.revision ?? "",
          completionDate: completionDate || null
        });
        expeditionStatus.textContent =
          "Class Expedition assigned. Students can start from their Classroom page once the License is paid.";
        void loadExpeditions();
      },
      "The Class Expedition could not be assigned. Try again."
    );
    panel
      .querySelector("[data-action='refresh-expeditions']")
      ?.addEventListener("click", () => void loadExpeditions());
    void loadDomain();
    void loadProgress();
    void loadExpeditions();
    return panel;

    /** @param {string} message */
    function showDomainError(message) {
      domainForm.dataset.state = "error";
      domainInput.setAttribute("aria-invalid", "true");
      domainStatus.setAttribute("role", "alert");
      domainStatus.textContent = message;
    }

    async function loadDomain() {
      const requestEpoch = ++domainEpoch;
      try {
        const result = await client.getClassroomDomain(entry.id);
        if (requestEpoch !== domainEpoch) return;
        if (!domainWasEdited && typeof result.domain === "string") {
          domainInput.value = result.domain;
        }
        domainForm.dataset.state =
          typeof result.domain === "string" ? "success" : "ready";
        domainStatus.textContent =
          typeof result.domain === "string"
            ? `${result.domain} is the verified automatic-join domain.`
            : "Use the domain after @ in your verified school email.";
      } catch (error) {
        if (requestEpoch !== domainEpoch) return;
        showDomainError(
          readableError(
            error,
            "The current domain could not load. You can still try to save it."
          )
        );
      } finally {
        if (requestEpoch === domainEpoch) {
          domainForm.removeAttribute("aria-busy");
          domainSubmit.disabled = false;
        }
      }
    }

    /**
     * @template T
     * @param {string} selector
     * @param {() => number} bumpEpoch
     * @param {() => number} currentEpoch
     * @param {() => Promise<T>} loadFn
     * @param {(container: HTMLElement, data: T) => void} render
     * @param {string} errorFallback
     */
    async function loadSection(
      selector,
      bumpEpoch,
      currentEpoch,
      loadFn,
      render,
      errorFallback
    ) {
      const requestEpoch = bumpEpoch();
      const container = /** @type {HTMLElement} */ (panel.querySelector(selector));
      container.setAttribute("aria-busy", "true");
      try {
        const result = await loadFn();
        if (requestEpoch !== currentEpoch()) return;
        container.removeAttribute("aria-busy");
        container.replaceChildren();
        render(container, result);
      } catch (error) {
        if (requestEpoch !== currentEpoch()) return;
        container.removeAttribute("aria-busy");
        container.innerHTML = `
          <p class="classroom-inline-error" role="alert">
            ${escapeHtml(readableError(error, errorFallback))}
          </p>
        `;
      }
    }

    function settleWorkspaceReturnIfDone() {
      if (
        destroyed ||
        workspaceReturnTracker.workspaceEpoch !== workspaceEpoch ||
        !workspaceReturnTracker.shouldPoll ||
        workspaceReturnTracker.confirmed ||
        checkoutBanner?.state !== "pending"
      ) {
        return;
      }
      if (
        workspaceReturnTracker.pendingPanelLoads === 0 &&
        workspaceReturnTracker.pendingInitialChecks === 0 &&
        workspaceReturnTracker.activePolls === 0
      ) {
        if (
          workspaceReturnTracker.sawPaidCard &&
          !workspaceReturnTracker.sawPollTimeout
        ) {
          workspaceReturnTracker.confirmed = true;
          updateCheckoutBanner("confirmed", CHECKOUT_BANNER_CONFIRMED);
        } else {
          updateCheckoutBanner("timeout", CHECKOUT_BANNER_TIMEOUT);
        }
      }
    }

    function markPanelReturnLoaded() {
      if (panelReturnLoadSettled || !showsCheckoutBanner) {
        return;
      }
      panelReturnLoadSettled = true;
      workspaceReturnTracker.pendingPanelLoads = Math.max(
        0,
        workspaceReturnTracker.pendingPanelLoads - 1
      );
    }

    function loadExpeditions() {
      cancelPanelPolls();
      const loadPromise = loadSection(
        ".classroom-expeditions__list",
        () => ++expeditionEpoch,
        () => expeditionEpoch,
        () => client.listClassExpeditions(entry.id),
        (listContent, result) => {
          const expeditions = Array.isArray(result.expeditions)
            ? /** @type {Record<string, unknown>[]} */ (result.expeditions)
            : [];
          const trackReturn =
            showsCheckoutBanner &&
            workspaceReturnTracker.workspaceEpoch === workspaceEpoch &&
            workspaceReturnTracker.shouldPoll &&
            !workspaceReturnTracker.confirmed &&
            checkoutBanner?.state === "pending";
          markPanelReturnLoaded();
          if (expeditions.length === 0) {
            settleWorkspaceReturnIfDone();
            listContent.innerHTML = `
              <div class="classroom-empty">
                <p class="section-label">No Expeditions yet</p>
                <h3>Assign the first Region journey below.</h3>
              </div>
            `;
            return;
          }
          const cardEpoch = expeditionEpoch;
          const target = workspaceReturnTracker.target;
          let matchedCards = 0;
          for (const record of expeditions) {
            const participatesInReturn =
              trackReturn &&
              (!target ||
                (target.classroomId === entry.id &&
                  target.expeditionId === String(record.id)));
            if (participatesInReturn) {
              workspaceReturnTracker.pendingInitialChecks += 1;
              panelPendingChecks += 1;
              matchedCards += 1;
            }
            listContent.append(
              expeditionCard(record, cardEpoch, participatesInReturn)
            );
          }
          if (trackReturn && matchedCards === 0) {
            settleWorkspaceReturnIfDone();
          }
        },
        "Class Expeditions are unavailable. Try again."
      );
      return loadPromise.then(() => {
        if (!panelReturnLoadSettled && showsCheckoutBanner) {
          markPanelReturnLoaded();
          settleWorkspaceReturnIfDone();
        }
      });
    }

    /**
     * @param {Record<string, unknown>} record
     * @param {number} cardEpoch
     * @param {boolean} participatesInReturn
     */
    function expeditionCard(record, cardEpoch, participatesInReturn) {
      const card = document.createElement("article");
      card.className = "classroom-expedition-card";
      card.dataset.expedition = String(record.id);
      card.dataset.expeditionStatus = String(record.status);
      const heading = document.createElement("h4");
      heading.textContent = `Region ${Number(record.atlasRegion)}`;
      const facts = document.createElement("p");
      const deckOption = getPublishedLearningDeckOptions().find(
        (option) => option.deckId === record.learningDeckId
      );
      const dateNote = record.completionDate
        ? ` · finish by ${String(record.completionDate)} (advisory)`
        : "";
      facts.textContent = `${levelLabel(String(record.levelId))} · ${
        deckOption?.label ?? String(record.learningDeckId)
      } · ${record.status === "open" ? "Open" : "Closed"}${dateNote}`;
      const toggle = document.createElement("button");
      toggle.className = "control-button";
      toggle.type = "button";
      toggle.dataset.action = "toggle-expedition";
      toggle.textContent =
        record.status === "open" ? "Close assignment" : "Reopen assignment";
      toggle.addEventListener("click", async () => {
        toggle.disabled = true;
        try {
          await client.setClassExpeditionStatus(
            entry.id,
            String(record.id),
            record.status === "open" ? "closed" : "open"
          );
          void loadExpeditions();
        } catch (error) {
          expeditionStatus.textContent = readableError(
            error,
            "The assignment status could not change. Try again."
          );
          toggle.disabled = false;
        }
      });
      const capacityLine = document.createElement("p");
      capacityLine.className = "classroom-expedition-card__capacity";
      capacityLine.setAttribute("role", "status");
      capacityLine.textContent = "Checking seats and License…";
      const progressLine = document.createElement("p");
      progressLine.className = "classroom-expedition-card__progress";
      const constellationPanel = document.createElement("section");
      constellationPanel.className =
        "classroom-expedition-card__constellation";
      constellationPanel.dataset.classConstellation = "true";
      const constellationLabel = document.createElement("p");
      constellationLabel.className = "section-label";
      constellationLabel.textContent = "Class Constellation";
      const constellationStatus = document.createElement("p");
      constellationStatus.className = "classroom-constellation__status";
      constellationStatus.setAttribute("role", "status");
      constellationStatus.textContent = "Checking shared milestones...";
      const constellationMarkers = document.createElement("div");
      constellationMarkers.className = "classroom-constellation__markers";
      constellationMarkers.setAttribute("aria-busy", "true");
      constellationPanel.append(
        constellationLabel,
        constellationStatus,
        constellationMarkers
      );
      progressLine.textContent = "Checking class progress…";
      const actions = document.createElement("div");
      actions.className = "classroom-form__row";
      actions.append(toggle);
      card.append(
        heading,
        facts,
        progressLine,
        constellationPanel,
        capacityLine,
        actions
      );
      void (async () => {
        try {
          const result = await client.getClassExpeditionProgress(
            entry.id,
            String(record.id)
          );
          const summary = /** @type {Record<string, unknown>} */ (
            result.progress ?? {}
          );
          const labyrinths = Array.isArray(summary.labyrinths)
            ? /** @type {Record<string, unknown>[]} */ (summary.labyrinths)
            : [];
          const perLabyrinth = labyrinths
            .map(
              (lab) =>
                `L${Number(lab.labyrinthNumber)}: ${Number(
                  lab.completedCount
                )}`
            )
            .join(" · ");
          progressLine.textContent =
            `${Number(summary.startedStudentCount ?? 0)} started · ` +
            `${Number(summary.regionCompleteCount ?? 0)} finished the Region` +
            (perLabyrinth ? ` · ${perLabyrinth}` : "");
        } catch {
          progressLine.textContent =
            "Class progress counts are unavailable right now.";
        }
      })();
      void (async () => {
        try {
          const result = await client.getClassExpeditionConstellation(
            entry.id,
            String(record.id)
          );
          const constellation =
            result.constellation && typeof result.constellation === "object"
              ? result.constellation
              : {};
          constellationMarkers.removeAttribute("aria-busy");
          constellationMarkers.replaceChildren();
          if (constellation.published !== true) {
            constellationStatus.textContent =
              "Paths are still forming. Shared milestones appear after enough independent Class Play escapes.";
            return;
          }
          const markers = Array.isArray(constellation.markers)
            ? constellation.markers
            : [];
          constellationStatus.textContent =
            "Shared milestone view. Density bands only; this is not an individual replay.";
          for (const marker of markers) {
            if (!marker || typeof marker !== "object") continue;
            const value = /** @type {Record<string, unknown>} */ (marker);
            const labyrinthNumber = Number(value.labyrinthNumber);
            const band = String(value.band);
            if (
              !Number.isInteger(labyrinthNumber) ||
              !["quiet", "glowing", "bright"].includes(band)
            ) {
              continue;
            }
            const item = document.createElement("article");
            item.className = "classroom-constellation-marker";
            item.dataset.band = band;
            const title = document.createElement("h4");
            title.textContent = `Labyrinth ${labyrinthNumber}`;
            const bandLabel = document.createElement("p");
            bandLabel.textContent =
              band.charAt(0).toUpperCase() + band.slice(1);
            item.append(title, bandLabel);
            constellationMarkers.append(item);
          }
        } catch {
          constellationMarkers.removeAttribute("aria-busy");
          constellationMarkers.replaceChildren();
          constellationStatus.textContent =
            "Class Constellation is unavailable right now.";
        }
      })();
      /** @type {HTMLButtonElement | null} */
      let buyButton = null;

      /**
       * @param {Record<string, unknown>} capacity
       * @param {boolean} disableBuyWhilePolling
       */
      function applyCapacity(capacity, disableBuyWhilePolling) {
        const assigned = Number(capacity.seatsAssigned ?? 0);
        const total = Number(capacity.seatsTotal ?? 30);
        const basePaid = capacity.baseStatus === "paid";
        const billingAvailable = capacity.billingAvailable !== false;
        capacityLine.textContent = billingAvailable
          ? basePaid
            ? `${assigned} of ${total} seats assigned · License paid (Stripe test mode)`
            : "No paid License yet — Students cannot start until a sponsor completes the test-mode purchase."
          : basePaid
            ? `${assigned} of ${total} seats assigned · License active`
            : "Class Expedition Licenses are not available in live mode yet.";
        /** @type {"base" | "extension" | null} */
        const purchaseKind = !billingAvailable
          ? null
          : !basePaid
            ? "base"
            : assigned >= total
              ? "extension"
              : null;
        if (buyButton) {
          buyButton.remove();
          buyButton = null;
        }
        if (purchaseKind) {
          const buy = document.createElement("button");
          buy.className = "primary-button";
          buy.type = "button";
          buy.dataset.action = "buy-expedition-license";
          buy.textContent =
            purchaseKind === "base"
              ? "Buy the License (Stripe test mode)"
              : "Buy a 5-seat extension (Stripe test mode)";
          buy.disabled = disableBuyWhilePolling;
          buy.addEventListener("click", async () => {
            buy.disabled = true;
            try {
              const purchase = await client.purchaseClassExpeditionLicense(
                entry.id,
                String(record.id),
                purchaseKind
              );
              if (isCardStale()) {
                return;
              }
              const safeCheckoutUrl = validateStripeCheckoutUrl(
                purchase?.checkoutUrl
              );
              if (!safeCheckoutUrl) {
                expeditionStatus.textContent =
                  "Checkout URL is invalid. Try again.";
                buy.disabled = false;
                return;
              }
              savePendingExpeditionCheckout({
                classroomId: entry.id,
                expeditionId: String(record.id),
                kind: purchaseKind,
                baselineTotal: total
              });
              navigate(safeCheckoutUrl);
            } catch (error) {
              if (isCardStale()) {
                return;
              }
              expeditionStatus.textContent = readableError(
                error,
                "Checkout cannot start. Try again."
              );
              buy.disabled = false;
            }
          });
          buyButton = buy;
          actions.append(buy);
        }
        return { assigned, total, basePaid, purchaseKind };
      }

      function isCardStale() {
        return (
          destroyed ||
          !card.isConnected ||
          cardEpoch !== expeditionEpoch ||
          workspaceReturnTracker.workspaceEpoch !== workspaceEpoch
        );
      }

      /**
       * @param {{ kind: "base" | "extension", baselineTotal: number }} pollTarget
       */
      function startCapacityReturnPoll(pollTarget) {
        let attempts = 0;
        let cancelled = false;
        let countedActivePoll = true;
        /** @type {number | null} */
        let timerId = null;
        workspaceReturnTracker.activePolls += 1;
        panelActivePolls += 1;

        function releaseActivePollCount() {
          if (!countedActivePoll) return;
          countedActivePoll = false;
          workspaceReturnTracker.activePolls = Math.max(
            0,
            workspaceReturnTracker.activePolls - 1
          );
          panelActivePolls = Math.max(0, panelActivePolls - 1);
        }

        function cancel() {
          if (cancelled) return;
          cancelled = true;
          if (timerId !== null) {
            window.clearTimeout(timerId);
            timerId = null;
          }
          if (buyButton) {
            buyButton.disabled = false;
          }
          releaseActivePollCount();
          panelPollCancels.delete(cancel);
          activePollCancels.delete(cancel);
        }

        panelPollCancels.add(cancel);
        activePollCancels.add(cancel);

        function scheduleNext() {
          if (cancelled || isCardStale()) {
            cancel();
            return;
          }
          timerId = window.setTimeout(() => {
            timerId = null;
            void pollOnce();
          }, pollIntervalMs);
        }

        async function pollOnce() {
          if (
            cancelled ||
            isCardStale() ||
            checkoutBanner?.state !== "pending"
          ) {
            cancel();
            return;
          }
          attempts += 1;
          try {
            const nextResult = await client.getClassExpeditionCapacity(
              entry.id,
              String(record.id)
            );
            if (cancelled || isCardStale()) {
              cancel();
              return;
            }
            const nextCapacity = /** @type {Record<string, unknown>} */ (
              nextResult.capacity ?? {}
            );
            const nextBasePaid = nextCapacity.baseStatus === "paid";
            const nextTotal = Number(nextCapacity.seatsTotal ?? 30);
            const confirmed =
              pollTarget.kind === "base"
                ? nextBasePaid
                : nextTotal > pollTarget.baselineTotal;
            if (confirmed) {
              workspaceReturnTracker.confirmed = true;
              applyCapacity(nextCapacity, false);
              updateCheckoutBanner("confirmed", CHECKOUT_BANNER_CONFIRMED);
              cancelActivePolls();
              return;
            }
          } catch {
            // Keep polling within the bounded cap on transient fetch errors.
          }
          if (cancelled || isCardStale()) {
            cancel();
            return;
          }
          if (attempts < EXPEDITION_CAPACITY_POLL_ATTEMPTS) {
            scheduleNext();
            return;
          }
          workspaceReturnTracker.sawPollTimeout = true;
          cancel();
          settleWorkspaceReturnIfDone();
        }

        scheduleNext();
      }

      void (async () => {
        try {
          const result = await client.getClassExpeditionCapacity(
            entry.id,
            String(record.id)
          );
          if (isCardStale()) {
            return;
          }
          const capacity = /** @type {Record<string, unknown>} */ (
            result.capacity ?? {}
          );
          const basePaid = capacity.baseStatus === "paid";
          const assigned = Number(capacity.seatsAssigned ?? 0);
          const total = Number(capacity.seatsTotal ?? 30);
          const target = workspaceReturnTracker.target;
          const activeReturn =
            participatesInReturn &&
            workspaceReturnTracker.shouldPoll &&
            checkoutBanner?.state === "pending";
          /** @type {{ kind: "base" | "extension", baselineTotal: number } | null} */
          let pollTarget = null;
          let alreadyConfirmed = false;
          if (activeReturn) {
            if (target) {
              if (target.kind === "base") {
                if (basePaid) {
                  alreadyConfirmed = true;
                } else {
                  pollTarget = { kind: "base", baselineTotal: target.baselineTotal };
                }
              } else if (total > target.baselineTotal) {
                alreadyConfirmed = true;
              } else {
                pollTarget = {
                  kind: "extension",
                  baselineTotal: target.baselineTotal
                };
              }
            } else if (!basePaid) {
              pollTarget = { kind: "base", baselineTotal: total };
            } else if (assigned >= total) {
              pollTarget = { kind: "extension", baselineTotal: total };
            } else {
              workspaceReturnTracker.sawPaidCard = true;
            }
          }
          applyCapacity(capacity, pollTarget !== null);
          if (participatesInReturn) {
            workspaceReturnTracker.pendingInitialChecks = Math.max(
              0,
              workspaceReturnTracker.pendingInitialChecks - 1
            );
            panelPendingChecks = Math.max(0, panelPendingChecks - 1);
          }
          if (alreadyConfirmed) {
            workspaceReturnTracker.confirmed = true;
            updateCheckoutBanner("confirmed", CHECKOUT_BANNER_CONFIRMED);
            cancelActivePolls();
          } else if (pollTarget) {
            startCapacityReturnPoll(pollTarget);
          } else if (participatesInReturn) {
            settleWorkspaceReturnIfDone();
          }
        } catch {
          if (isCardStale()) {
            return;
          }
          capacityLine.textContent =
            "Seat and License details are unavailable right now.";
          if (participatesInReturn) {
            workspaceReturnTracker.sawPollTimeout = true;
            workspaceReturnTracker.pendingInitialChecks = Math.max(
              0,
              workspaceReturnTracker.pendingInitialChecks - 1
            );
            panelPendingChecks = Math.max(0, panelPendingChecks - 1);
            settleWorkspaceReturnIfDone();
          }
        }
      })();
      return card;
    }

    /** @param {string} levelId */
    function levelLabel(levelId) {
      if (levelId === "bright-start") return "Bright Start";
      if (levelId === "trail-scout") return "Trail Scout";
      if (levelId === "maze-master") return "Maze Master";
      return levelId;
    }

    function loadProgress() {
      return loadSection(
        ".classroom-progress__content",
        () => ++progressEpoch,
        () => progressEpoch,
        () => client.getClassroomProgress(entry.id),
        (progressContent, result) => {
          const progress = Array.isArray(result.progress) ? result.progress : [];
          if (progress.length === 0) {
            progressContent.innerHTML = `
              <div class="classroom-empty">
                <p class="section-label">No counts yet</p>
                <h3>Class Play practice has not reached the privacy threshold yet.</h3>
                <p>Objective signals appear after three or more Classroom responses.</p>
              </div>
            `;
            return;
          }
          const list = el("div", "progress-list");
          for (const row of progress) {
            list.append(progressCard(row));
          }
          const nextSteps = buildReviewedNextStepCards(progress);
          if (nextSteps.length > 0) {
            const nextStepSection = el("section", "classroom-debrief__next-steps");
            const nextStepList = el("div", "next-step-list");
            for (const nextStep of nextSteps) {
              const card = el("article", "next-step-card");
              card.append(
                el("h4", "", nextStep.title),
                el("p", "next-step-card__topic", nextStep.topicLabel),
                el("p", "", nextStep.activity)
              );
              nextStepList.append(card);
            }
            nextStepSection.append(
              el("p", "section-label", "Reviewed next steps"),
              el("h3", "", "Activities ready for your next session"),
              nextStepList
            );
            progressContent.append(nextStepSection);
          }
          if (result.truncated === true) {
            progressContent.append(
              el(
                "p",
                "classroom-inline-note",
                "Showing the first 100 thresholded objective signals. Refresh after more Classroom practice syncs."
              )
            );
          }
          progressContent.append(list);
        },
        "Progress counts are unavailable. Try again."
      );
    }
  }

  /**
   * @param {HTMLElement} container
   * @param {{ emailAddress: string, url: string | null }} invitation
   */
  function renderInvitationResult(container, invitation) {
    container.replaceChildren();
    if (!invitation.url) {
      const note = document.createElement("p");
      note.textContent = "Clerk sent the invitation email.";
      container.append(note);
      return;
    }
    const invitationUrl = invitation.url;
    const mail = document.createElement("a");
    mail.className = "control-link";
    mail.textContent = "Open email draft";
    mail.href = `mailto:${encodeURIComponent(
      invitation.emailAddress
    )}?subject=${encodeURIComponent(
      "Your Echo Maze Classroom invitation"
    )}&body=${encodeURIComponent(
      `Join our Echo Maze Classroom: ${invitationUrl}`
    )}`;
    if (typeof clipboard?.writeText === "function") {
      const copy = document.createElement("button");
      copy.className = "control-button";
      copy.type = "button";
      copy.dataset.action = "copy-invitation";
      copy.textContent = "Copy invitation";
      copy.addEventListener("click", async () => {
        try {
          await clipboard.writeText(invitationUrl);
          copy.textContent = "Copied";
        } catch {
          copy.textContent = "Copy unavailable";
        }
      });
      container.append(copy);
    }
    container.append(mail);
  }
}

/** @param {unknown} value */
function normalizeClassrooms(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (entry) =>
        entry &&
        typeof entry === "object" &&
        typeof entry.id === "string" &&
        CLASSROOM_ID_PATTERN.test(entry.id) &&
        typeof entry.name === "string" &&
        entry.name.length >= 1 &&
        entry.name.length <= 120 &&
        (entry.role === "teacher" || entry.role === "student")
    )
    .slice(0, 100);
}

/** @param {Record<string, unknown>} row */
function progressCard(row) {
  const card = el("article", "progress-card");
  const counts = document.createElement("ul");
  for (const [label, value] of [
    ["correct", row.correct],
    ["wrong", row.wrong],
    ["hints", row.hints],
    ["skips", row.skips]
  ]) {
    counts.append(el("li", "", `${Number(value) || 0} ${label}`));
  }
  card.append(
    el("h4", "", "Classroom objective signal"),
    el(
      "p",
      "progress-card__objective",
      typeof row.objectiveId === "string"
        ? row.objectiveId.replaceAll("-", " ")
        : "Learning objective"
    ),
    counts
  );
  return card;
}

/** @param {string[]} prompts */
function privateReflectionCard(prompts) {
  const section = el("section", "classroom-reflection");
  section.dataset.privateReflection = "true";
  const list = document.createElement("ul");
  for (const prompt of prompts) {
    list.append(el("li", "", prompt));
  }
  section.append(
    el("p", "section-label", "Private reflection"),
    el("h5", "", "Think about your Expedition"),
    el("p", "", "These prompts stay on this device. No answers are sent to your Teacher."),
    list
  );
  return section;
}

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElementTagNameMap[K]}
 */
function el(tag, className = "", text = undefined) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function loadingMarkup() {
  return `
    <div class="classroom-loading" aria-hidden="true">
      <span></span><span></span><span></span>
    </div>
  `;
}

/** @param {unknown} error @param {string} fallback */
function readableError(error, fallback) {
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return fallback;
}

/** @param {string} value */
function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

/**
 * @template {typeof HTMLElement} T
 * @param {ParentNode} root
 * @param {string} id
 * @param {T} type
 * @returns {InstanceType<T>}
 */
function requiredElement(root, id, type) {
  const element = root.querySelector(`#${id}`);
  if (!(element instanceof type)) {
    throw new Error(`Missing Classroom element: ${id}`);
  }
  return /** @type {InstanceType<T>} */ (element);
}
