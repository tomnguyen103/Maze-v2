export function mountPlayer() {
  document.body.innerHTML = `
    <button id="player-auth-button"></button>
    <button id="player-close"></button>
    <dialog id="player-dialog">
      <p id="player-dialog-intro"></p>
      <form id="player-form">
        <input id="player-username" name="username" />
        <input type="radio" name="explorerPalette" value="teal" checked />
        <input type="radio" name="playgroundPalette" value="daylight" checked />
        <button id="player-save" type="submit">Save profile</button>
      </form>
      <p id="player-form-status"></p>
    </dialog>
    <span id="global-max-score"></span>
    <span id="player-name"></span>
    <button id="player-button"></button>
    <span id="player-score"></span>
    <button id="scoreboard-close"></button>
    <dialog id="scoreboard-dialog"></dialog>
    <label for="scoreboard-partition">Rules</label>
    <select id="scoreboard-partition"></select>
    <p id="scoreboard-partition-label"></p>
    <ol id="scoreboard-list"></ol>
    <button id="scoreboard-button"></button>
    <p id="scoreboard-status"></p>
    <button id="player-sign-out"></button>
    <a id="classroom-link" href="/class" hidden>Classroom</a>
  `;
}
