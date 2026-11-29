// Dialog rules first: the First Light and Constellation sheets override them.
import "./game/game-dialogs.css";
import "./game/daily-constellation.css";
import "./game/first-light.css";
import { boot } from "./game/shell/boot.js";

export const gameReady = boot(() => performance.now());
