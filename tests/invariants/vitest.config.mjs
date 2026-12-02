import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/invariants/*.test.js"],
    pool: "threads",
    maxWorkers: 1,
    fileParallelism: false,
    execArgv: ["--no-experimental-webstorage"]
  }
});
