/** @typedef {ReturnType<typeof import("../../questions/question-contract.js").normalizeQuestion>} NormalizedQuestion */

/**
 * Renders the post-answer Echo Lens. Loaded after the first answer, so the
 * main game chunk does not carry it. The caller passes its shell modules in:
 * a static import here would hoist them into a shared chunk that loads before ready.
 *
 * @param {{
 *   elements: typeof import("./elements.js").elements,
 *   shellState: typeof import("./state.js").shellState,
 *   announce: typeof import("./hud.js").announce
 * }} shell
 * @param {NormalizedQuestion & { echoLens: NonNullable<NormalizedQuestion["echoLens"]> }} question
 * @param {"trail" | "challenge"} placement
 * @param {number} requestId
 */
async function renderPostAnswerEchoLens(
  { elements, shellState, announce },
  question,
  placement,
  requestId
) {
  if (!shellState.echoLensViewPromise) {
    shellState.echoLensViewPromise = import("../../learning/echo-lens-view.js").catch(() => null);
  }
  const view = await shellState.echoLensViewPromise;
  if (requestId !== shellState.echoLensRequestId) {
    return;
  }
  const details =
    placement === "challenge"
      ? elements.challengeEchoLens
      : elements.echoLens;
  const content =
    placement === "challenge"
      ? elements.challengeEchoLensContent
      : elements.echoLensContent;
  delete content.dataset.presentation;
  if (view) {
    view.renderEchoLensContent(content, question.echoLens);
  } else {
    const title = document.createElement("h3");
    title.className = "echo-lens__title";
    title.textContent = question.echoLens.title;
    const reasoning = document.createElement("p");
    reasoning.className = "echo-lens__reasoning";
    reasoning.textContent = question.echoLens.reasoning;
    const steps = document.createElement("ol");
    steps.className = "echo-lens__steps";
    for (const step of question.echoLens.steps) {
      const item = document.createElement("li");
      item.textContent = step;
      steps.append(item);
    }
    content.replaceChildren(title, reasoning, steps);
    content.dataset.presentation = "text-only";
  }
  if (placement === "challenge") {
    elements.challengeLensPanel.hidden = false;
  }
  details.hidden = false;
  details.open = true;
  announce(
    view
      ? "Echo Lens opened with a reviewed explanation."
      : "Echo Lens opened in text-only mode."
  );
  if (placement === "challenge") {
    requestAnimationFrame(() =>
      details.querySelector("summary")?.focus({ preventScroll: true })
    );
  }
}

export { renderPostAnswerEchoLens };
