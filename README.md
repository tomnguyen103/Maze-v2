<div align="center">

# Echo Maze

*A kid-friendly learning adventure inside a deterministic browser maze — recover every Echo, outsmart Wardens with knowledge, then find the Gate.*

![Version](https://img.shields.io/badge/version-2.0.0-blue)
![Node](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ES%20modules-F7DF1E?logo=javascript&logoColor=black)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)

</div>

![Echo Maze gameplay — a Trail Scout run on Labyrinth 1](docs/screenshot.png)

## What it does

Echo Maze is a browser maze game that turns curriculum questions into gameplay.
Players explore a seeded, deterministic Labyrinth, recover Echoes, and face
Wardens: a correct answer defeats the Warden, and a wrong answer or Skip costs
Vitality. The server delivers reviewed curriculum cards directly from the
database, and falls back to a bundled deterministic deck when offline.

## Features

- Three Quest Levels (Bright Start, Trail Scout, Maze Master) across 20 Labyrinths each, with scaling mazes, Echoes, Wardens, and regional Trail Twists
- Popup storybook visual identity (`design.md`, `src/looks/popup/`) with light and Night appearances and high-contrast modes
- Deterministic generation 1 and generation 2 rulesets (`src/game/engine-gen1/`, `src/game/engine-gen2/`) — share links and Echo Postcards reproduce the exact maze
- Readable Warden tactics (Patrol, Hunt, Intercept, and Signal Bell Lure) with generation 2 line-of-sight Fog, Remembered tiles, and Warden telegraphs
- First Light Tutorial, Warden Tactics Lab drills, Daily Shared Labyrinth, Echo Atlas, Lantern Journal, and Offline Run Continuity
- Optional Clerk sign-in with boundary-only cloud Quest sync, conflict recovery, Class Play, and a ruleset-partitioned Global Scoreboard
- One-time Stripe Lifetime Membership gating Run Access server-side (guest and free signed-in runs included)
- Accessibility settings: fog contrast, larger marks, reader-friendly question text, reduced effects, Trail Compass, Read Aloud, Quiet Expedition, and touch/swipe controls

## How it works

The Vite front end renders the maze on a Canvas from pure, deterministic game
rules in `src/game/`. An Express server (local dev and `api/` serverless
functions on Vercel) owns question serving, run admission, replay verification,
scores, and payments, backed by Neon PostgreSQL — the browser never holds
secrets or authoritative state.

## Documentation and setup

- Setup, migrations, and validation: [docs/SETUP.md](docs/SETUP.md)
- Documentation index and ADRs: [docs/README.md](docs/README.md)
- Domain glossary: [GLOSSARY.md](GLOSSARY.md)
- Visual design system: [design.md](design.md)

## Tech stack

Vanilla JavaScript (ES modules, strict `tsc` checking) · Canvas · Vite · Express 5 · PostgreSQL (Neon) · Clerk · Stripe · Vitest · Playwright

The original project is preserved at [tomnguyen103/Maze](https://github.com/tomnguyen103/Maze).
