# Revision-id literals left in `src/` after E0d2b

Input for E0c part (g). Source: `grep -rnE "\b(classic|echo-hush|windways|echo-bridges|tide-doors|warden-bells)-v[0-9]+\b" src --include=*.js`, without `engine-gen1/`. The successor table and `twist-family.js` also hold ids by design.

| File | Lines | Kind | E0c action |
| --- | --- | --- | --- |
| `src/game/run-ruleset.js` | 3, 9-42 | identity: the current and legacy revision tables | Add the successor ids to the table here. The normalizer must accept them. |
| `src/game/engine-handle.js` | 15-21 | identity: the generation 1 revision list | Add a successor list that loads generation 2. |
| `src/game/quest-content.js` | 56-197 | data key: `gameplayTie` strings | Add a successor key per tie, or key by `twistFamily`. |
| `src/game/quest-content.js` | 206-210 | data key: the `trailTwistRevision` of each Region | Point each Region at its successor revision. |
| `src/game/tactics-lab.js` | 21-25 | data key: the Trail Twist drill ids | None. A drill id is not a run revision. Its run uses `getQuestRunRuleset`. |
| `src/game/tactics-lab.js` | 30-34 | data key: Labyrinth Number per drill id | None, for the same reason. |
| `src/learning/tactics-lab-view.js` | 15-19 | data key: label per drill id | None. |
| `src/game/shell/run-finish-shell.js` | 116 | identity: the Classic default of a record with no revision | Compare by `twistFamily`, or default to `classic-v2`. |
| `src/player/player-controller.js` | 55, 717, 719 | identity: the stored default and the Classic Rules choice | Add a `classic-v2` choice when generation 2 serves Classic Runs. |

The three family checks in `src/game/trail-compass.js` now use `twistFamily`, so that file holds no literal.

## Family checks through a constant or a helper

The grep above finds only literals. These checks compare a revision through a constant or a helper, so E0c must also cover them.

| File | Lines | Kind | E0c action |
| --- | --- | --- | --- |
| `src/game/shell/audio.js` | 94 | family check: compares a revision with a constant | Compare by `twistFamily`. |
| `src/game/shell/helpers.js` | 112 | family check: compares a revision with a constant | Compare by `twistFamily`. |
| `src/game/tactics-lab.js` | 44, 58, 72 | family check: `CLASSIC_RULESET_REVISION` | Compare by `twistFamily`. |
| Callers of `isWindwaysRevision` | all | family check: a helper with a fixed id list | Base the helper on `twistFamily`. |
| `src/player/player-controller.js` | 717 | family check: the Classic Rules choice, not an identity | Compare by `twistFamily`. |
