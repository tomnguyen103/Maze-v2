/**
 * Board marks that the Run start chunk leaves out: the Pulse flaps, the Challenge band and the generation 2 marks.
 * A generation 2 Run loads this chunk on its first paint. A generation 1 Run loads it only for a Pulse or a Challenge.
 * Keeping the code out of the Run start chunk frees game row bytes (rule 12 telegraph work, ADR 0072).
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
 * The Pulse diamond is clipped only by the board edge, and the board is wider than the diamond.
 * So the origin row and the origin column each hold the most Pulse tiles, also after the Explorer moves.
 * @param {string[]} keys
 */
export function pulseOrigin(keys) {
  const rows = new Map();
  const cols = new Map();
  for (const key of keys) {
    const [row, col] = key.split(",").map(Number);
    rows.set(row, (rows.get(row) ?? 0) + 1);
    cols.set(col, (cols.get(col) ?? 0) + 1);
  }
  const most = (/** @type {Map<number, number>} */ counts) => [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];
  return { row: most(rows), col: most(cols) };
}

/**
 * The generation 2 board marks: a Remembered tile, a Warden telegraph and the Pulse range ring.
 * A tile in `run.revealed` outside `seen` (sight and Pulse) is remembered. Colours reuse the Fog and danger roles.
 * @param {Kit} kit
 * @param {{ labyrinth: unknown[], revealed: string[], pulseVisible: string[], explorer: { row: number, col: number }, wardens: Array<{ row: number, col: number, next?: { row: number, col: number } }> }} run
 * @param {Set<string>} seen
 * @param {number} tile
 */
export function drawGen2Marks(kit, run, seen, tile) {
  const { context, palette, unit, tileBox, isolated } = kit;
  const step = tile / 24;
  const remembered = run.revealed.filter((key) => !seen.has(key)).map((key) => tileBox(...(/** @type {[number, number]} */ (key.split(",").map(Number))), tile));
  isolated(() => {
    context.lineWidth = unit;
    if (remembered.length > 0) {
      // A folded paper corner on the top right of each remembered tile.
      context.beginPath();
      for (const { left, top, width } of remembered) {
        context.moveTo(left + width - 6 * step, top);
        context.lineTo(left + width, top);
        context.lineTo(left + width, top + 6 * step);
        context.closePath();
      }
      context.fillStyle = palette.fogSoft;
      context.fill();
      context.strokeStyle = palette.fogEdge;
      context.stroke();
      // The Memory dot sits on the bottom left.
      context.beginPath();
      for (const { left, top, height } of remembered) {
        context.moveTo(left + 8.5 * step, top + height - 6 * step);
        context.arc(left + 6 * step, top + height - 6 * step, 2.5 * step, 0, Math.PI * 2);
      }
      context.fillStyle = palette.fogEdge;
      context.fill();
    }
    // A paper arrow tab on the entry edge of the tile the Warden steps to, so the Explorer on that tile never hides it.
    // Both tiles must be in `seen`, and a Pulse tile counts, so a live Pulse can show a telegraph out of sight.
    for (const { row, col, next } of run.wardens) {
      if (!next || (next.row === row && next.col === col) || !seen.has(`${row},${col}`) || !seen.has(`${next.row},${next.col}`)) continue;
      const { left, top, width, height } = tileBox(next.row, next.col, tile);
      const [dx, dy] = [Math.sign(next.col - col), Math.sign(next.row - row)];
      const [x, y] = [left + width / 2 - dx * (width / 2 - 6 * step), top + height / 2 - dy * (height / 2 - 6 * step)];
      context.beginPath();
      context.moveTo(x + dx * 5 * step, y + dy * 5 * step);
      context.lineTo(x - dx * 5 * step - dy * 5 * step, y - dy * 5 * step + dx * 5 * step);
      context.lineTo(x - dx * 5 * step + dy * 5 * step, y - dy * 5 * step - dx * 5 * step);
      context.closePath();
      context.fillStyle = palette.danger;
      context.fill();
      context.strokeStyle = palette.boardInk;
      context.stroke();
    }
    if (run.pulseVisible.length === 0) return;
    // The Pulse radius is floor(size / 2) - 1. The formula stays here so the renderer never imports the engine.
    const reach = (Math.floor(run.labyrinth.length / 2) - 1 + 0.5) * tile;
    const origin = pulseOrigin(run.pulseVisible);
    const { left, top, width, height } = tileBox(origin.row, origin.col, tile);
    const [x, y] = [left + width / 2, top + height / 2];
    context.beginPath();
    context.moveTo(x, y - reach);
    context.lineTo(x + reach, y);
    context.lineTo(x, y + reach);
    context.lineTo(x - reach, y);
    context.closePath();
    context.setLineDash([3 * step, 3 * step]);
    // fogEdge, not boardInk: under forced colours boardInk equals the Passage colour.
    context.strokeStyle = palette.fogEdge;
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
