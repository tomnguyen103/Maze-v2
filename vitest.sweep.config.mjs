import { defineConfig } from "vitest/config";

// The exhaustive cases that the unit gate samples. Run with `npm run sweep`.
export default defineConfig({
  test: {
    include: ["tests/sweep/*.sweep.test.js"],
    // Same pool settings as vite.config.mjs: the fork pool loses workers on this host.
    pool: "threads",
    maxWorkers: 1,
    fileParallelism: false,
    execArgv: ["--no-experimental-webstorage"],
    testTimeout: 600_000,
    hookTimeout: 600_000
  }
});
