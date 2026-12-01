/**
 * Board marks the first paint never needs: the Pulse flaps and the Challenge band.
 * The renderer loads this chunk on the first paint that needs one, which only an
 * Explorer's action after `data-game-ready` causes. Keeping the code out of the
 * Run start chunk frees game row bytes (rule 12 telegraph work, ADR 0072).
 */

/**
 * @typedef {object} Kit The renderer state a late mark draws with.
 * @property {CanvasRenderingContext2D} context
 * @property {HTMLCanvasElement} canvas
 * @property {Record<string, any>} palette
 * @property {number} ratio
 * @property {number} unit
 * @property {(value: number, width: number) => number} snapStroke
 * @property {(row: number, col: number, tile: number) => { left: number, top: number, width: number, height: number }} tileBox
 * @property {(tile: number) => number} landInset
 * @property {(tile: number) => number} coastlineWidth
 * @property {(x: number, y: number, width: number, height: number, radius: number) => void} appendRoundedRect
 * @property {(draw: () => void) => void} isolated
 */

/**
 * A tile in Pulse sight shows the chart plus a peeled Fog flap along its top edge, each from one path.
 * @param {Kit} kit
 * @param {Array<[number, number]>} cells
 * @param {number} tile
 * @param {number[][]} labyrinth
 */
export function drawPulseFlaps(kit, cells, tile, labyrinth) {
  const { context, palette, unit, snapStroke, tileBox, landInset, coastlineWidth, appendRoundedRect, isolated } = kit;
  if (cells.length === 0) return;
  const step = tile / 24;
  const cardInset = landInset(tile);
  const outline = coastlineWidth(tile);
  // A flap on a Land card starts inside the Coastline, so it never covers the outline.
  const landFlapInset = snapStroke(cardInset + outline + unit / 2, unit);
  // A compact Run Replay tile whose span inside the Coastline is under half the tile width draws its Land flap as a Passage flap.
  const roomy = tile - 2 * (cardInset + outline) >= tile / 2;
  const insideCoastline = (/** @type {number} */ row, /** @type {number} */ col) => roomy && labyrinth[row][col] === 0;
  isolated(() => {
    // The clip follows the inner edge of the Coastline, so the flap corners stay off its rounded corners too.
    context.beginPath();
    for (const [row, col] of cells) {
      const { left, top, width, height } = tileBox(row, col, tile);
      if (!insideCoastline(row, col)) {
        context.rect(left, top, width, height);
        continue;
      }
      const edge = cardInset + outline;
      appendRoundedRect(left + edge, top + edge, width - 2 * edge, height - 2 * edge, Math.max(0, 5 * step - outline));
    }
    context.clip();
    context.beginPath();
    for (const [row, col] of cells) {
      const { left, top, width, height } = tileBox(row, col, tile);
      const land = insideCoastline(row, col);
      const inset = land ? landFlapInset : snapStroke(step, unit);
      const near = left + inset;
      const far = left + width - inset;
      const edge = top + inset;
      // A wide Coastline leaves less room on a Land card, so the lower stroke stays above the clip edge.
      const floor = land ? snapStroke(top + height - cardInset - outline - unit / 2, unit) : Infinity;
      const low = Math.min(snapStroke(edge + 16 * step, unit), floor);
      // On a small tile the snapped lower corners can swap sides, so the clamp keeps the flap from crossing itself.
      const lowNear = snapStroke(near + 6 * step, unit);
      const lowFar = Math.max(snapStroke(far - 6 * step, unit), lowNear);
      context.moveTo(near, edge);
      context.lineTo(far, edge);
      context.lineTo(lowFar, low);
      context.lineTo(lowNear, low);
      context.closePath();
    }
    context.fillStyle = palette.fogSoft;
    context.fill();
    context.strokeStyle = palette.fogEdge;
    context.lineWidth = unit;
    context.lineJoin = "miter";
    context.stroke();
  });
}

/**
 * A paper band across the board centre with the Challenge heading.
 * @param {Kit} kit
 * @param {{ challenge?: { kind?: string } | null }} run
 */
export function drawChallengeBand({ context, canvas, palette, ratio, unit }, run) {
  const fontSize = Math.max(22 * ratio, canvas.width * 0.045);
  const subSize = Math.max(14 * ratio, canvas.width * 0.022);
  const gap = Math.max(28 * ratio, canvas.width * 0.055);
  const gateWarden = run.challenge?.kind === "gate-warden";
  const height = gap + fontSize * 2.4;
  const top = Math.round((canvas.height - height) / 2);
  const band = Math.round(height);
  context.fillStyle = palette.casing;
  context.fillRect(0, top, canvas.width, band);
  context.fillStyle = palette.boardInk;
  context.fillRect(0, top, canvas.width, unit);
  context.fillRect(0, top + band - unit, canvas.width, unit);
  context.textAlign = "center";
  context.textBaseline = "middle";
  const headingY = canvas.height / 2 - gap / 2;
  context.fillStyle = palette.boardInk;
  context.font = `700 ${fontSize}px ${palette.fontBody}`;
  context.fillText(gateWarden ? "GATE WARDEN" : "WARDEN CHALLENGE", canvas.width / 2, headingY);
  context.font = `500 ${subSize}px ${palette.fontBody}`;
  context.fillText(
    gateWarden ? "Break the seal with your answer." : "Your knowledge clears the path.",
    canvas.width / 2,
    headingY + gap
  );
  if (gateWarden) {
    // The Signal light marks the Gate Warden only.
    context.beginPath();
    context.arc(canvas.width / 2, headingY - fontSize * 0.95, fontSize * 0.2, 0, Math.PI * 2);
    context.fillStyle = palette.light;
    context.fill();
  }
}
