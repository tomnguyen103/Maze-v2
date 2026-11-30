import "./looks/popup/fonts.js";
import "./daylight.css";

import { renderLanding } from "./landing/landing-controller.js";

const rootElement = document.getElementById("game-root");
if (!(rootElement instanceof HTMLElement)) {
  throw new Error("Missing game root.");
}
const gameRoot = rootElement;
const templateElement = document.getElementById("game-template");
if (!(templateElement instanceof HTMLTemplateElement)) {
  throw new Error("Missing game template.");
}
const gameTemplate = templateElement;

if (import.meta.env.VITE_SENTRY_DSN) {
  // Optional and lazy: with the DSN unset at build time this branch is dead
  // code and the Sentry chunk never exists; a failed load must never block
  // play.
  void import("./error-reporting.js")
    .then((reporting) => reporting.initBrowserErrorTracking())
    .catch(() => {});
}

const url = new URL(window.location.href);
if (url.pathname === "/" && url.searchParams.has("seed")) {
  url.pathname = "/play";
  window.history.replaceState({}, "", `${url.pathname}${url.search}`);
  void startGameplay();
} else if (url.pathname === "/play") {
  void startGameplay();
} else if (url.pathname === "/admin") {
  // index.html inlines the landing hero statically (WP-02); every non-landing
  // route clears it before its own content can arrive, so the admin chunk's
  // network fetch never leaves it flashing on screen.
  gameRoot.innerHTML = "";
  // Loaded on demand: an Explorer who never opens /admin never pays for it.
  void import("./admin/admin-controller.js")
    .then((admin) => admin.renderAdmin(gameRoot))
    .catch(() => {
      // A stale deployment or an offline client rejects the import. Without
      // this the route renders nothing at all, which reads as a broken app
      // rather than as something to retry. The shell module is imported here
      // rather than at the top of this file so a working /admin never pays
      // for it on the eager landing path (SHELL-11) — but the same rejected
      // network is exactly the state where that second fetch can also fail,
      // so this leaf keeps its own inline fallback rather than trusting a
      // second dynamic import to always succeed.
      void import("./admin/admin-shell.js")
        .then(({ renderAdminShell }) => {
          const { main } = renderAdminShell(gameRoot, { state: "unavailable" });
          main.innerHTML = `
            <p class="section-label">Admin</p>
            <h2>Admin could not load.</h2>
            <p>Reload to try again. Your Quest is unaffected.</p>
            <a class="primary-button" href="/admin">Try again</a>
          `;
        })
        .catch(() => {
          gameRoot.dataset.adminState = "unavailable";
          gameRoot.innerHTML = `
            <main class="landing-page" id="admin-main">
              <p class="section-label">Admin</p>
              <h1>Admin could not load.</h1>
              <p>Reload to try again. Your Quest is unaffected.</p>
              <a class="primary-button" href="/admin">Try again</a>
              <a class="control-link" href="/">Back to Echo Maze</a>
            </main>
          `;
        });
    });
} else if (url.pathname === "/class") {
  // Same reason as the /admin branch above: clear the inlined landing hero
  // before the classroom chunk's fetch can leave it visible.
  gameRoot.innerHTML = "";
  // Classroom code is isolated from guest play and the public landing page.
  void import("./classroom/classroom-controller.js")
    .then((classroom) => classroom.renderClassroom(gameRoot))
    .catch(() => {
      gameRoot.dataset.classroomState = "unavailable";
      gameRoot.innerHTML = `
        <main class="landing-page" id="classroom-main">
          <p class="section-label">Classroom</p>
          <h1>Classroom could not load.</h1>
          <p>Reload to try again. Personal Play is still available.</p>
          <a class="primary-button" href="/class">Try again</a>
          <a class="control-link" href="/play">Personal Play</a>
        </main>
      `;
    });
} else {
  renderLanding(gameRoot);
}

async function startGameplay() {
  delete gameRoot.dataset.gameReady;
  gameRoot.inert = true;
  gameRoot.setAttribute("aria-busy", "true");
  gameRoot.replaceChildren(gameTemplate.content.cloneNode(true));
  try {
    const { gameReady } = await import("./main.js");
    await gameReady;
    gameRoot.dataset.gameReady = "true";
  } catch (error) {
    console.error("Echo Maze gameplay failed to load.");
    // A separate call keeps the line above exact; this one carries the token name of a MissingBoardTokenError.
    console.error(error);
    gameRoot.innerHTML = `
      <main class="landing-page" id="landing-main">
        <p class="section-label">Maze unavailable</p>
        <h1>Echo Maze could not load.</h1>
        <p>Try loading the Maze again. Your guest progress stays in this browser.</p>
        <a class="primary-button" href="/play">Try again</a>
      </main>
    `;
    const retryLink = gameRoot.querySelector(".primary-button");
    if (retryLink instanceof HTMLAnchorElement) {
      retryLink.href = window.location.href;
    }
  } finally {
    gameRoot.inert = false;
    gameRoot.removeAttribute("aria-busy");
    // A failed engine load leaves Retry as the one next step, so it takes focus instead of the board.
    const focusTarget =
      gameRoot.querySelector("#engine-notice:not([hidden]) #engine-retry") ??
      gameRoot.querySelector("#maze-canvas");
    if (
      gameRoot.dataset.gameReady === "true" &&
      document.activeElement === document.body &&
      !gameRoot.querySelector("dialog[open]") &&
      focusTarget instanceof HTMLElement
    ) {
      focusTarget.focus({ preventScroll: focusTarget.id === "maze-canvas" });
    }
  }
}
