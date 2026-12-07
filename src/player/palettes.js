export const DEFAULT_PLAYER_PROFILE = Object.freeze({
  username: "",
  explorerPalette: "teal",
  playgroundPalette: "daylight"
});

const EXPLORER_IDS = new Set(["teal", "sunset", "violet", "gold"]);
const PLAYGROUND_IDS = new Set(["daylight", "twilight", "sea-glass", "dusk"]);

/**
 * @param {{ username?: string, explorerPalette?: string, playgroundPalette?: string }} profile
 * @param {{ dataset: DOMStringMap | Record<string, string> }} root
 */
export function applyPlayerPalettes(
  profile,
  root = document.documentElement
) {
  root.dataset.explorerPalette = EXPLORER_IDS.has(profile.explorerPalette ?? "")
    ? profile.explorerPalette
    : DEFAULT_PLAYER_PROFILE.explorerPalette;
  root.dataset.playgroundPalette = PLAYGROUND_IDS.has(
    profile.playgroundPalette ?? ""
  )
    ? profile.playgroundPalette
    : DEFAULT_PLAYER_PROFILE.playgroundPalette;
}
