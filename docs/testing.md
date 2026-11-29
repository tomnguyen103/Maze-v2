# Testing and local gates

`npm run check` runs the pre-push code and bundle gate steps in order. `.githooks/pre-push` verifies a clean tracked tree, checks that pushed refs match `HEAD`, and runs each `check` step followed by `npm run test:e2e`.

## Gate timings on this machine

Measured on Windows (Node v26.13.1, single Vitest worker `maxWorkers: 1` for unit tests, 4 Playwright workers for browser tests):

| Command / Step | Measured Duration | Budget | Scope |
| --- | --- | --- | --- |
| `npm run lint` | 14.20 s | — | `eslint . --max-warnings 0` |
| `npm run typecheck` | 2.41 s | — | `tsc --noEmit` + `tsconfig.sw.json` |
| `npm run test` | 68.38 s | <= 240 s | 231 files, 2,526 active + 33 lane-skipped tests |
| `npm run build` | 0.94 s | — | Vite production client bundle (`dist/`) |
| `npm run check:bundle` | 0.34 s | — | Gzip budget check against `dist/assets/` |
| `npm run check` (total) | ~86.3 s | < 15 min | All five steps above |
| `npm run test:e2e` | 175.23 s (2.9 m) | < 20 min | `desktop`, `mobile`, `production`, plus skip pin |

## Database and object-store lanes

See [testing-database-lane.md](testing-database-lane.md) for live PostgreSQL and object-store environment variables (`npm run test:db`).
