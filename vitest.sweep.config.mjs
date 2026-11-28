import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.mjs";

// The exhaustive cases that the unit gate samples. Run with `npm run sweep`.
// The pool settings come from vite.config.mjs.
export default defineConfig((env) => {
  const merged = mergeConfig(
    viteConfig(env),
    defineConfig({ test: { testTimeout: 600_000, hookTimeout: 600_000 } })
  );
  // mergeConfig concatenates arrays, so the include list is replaced here.
  merged.test = { ...merged.test, include: ["tests/sweep/*.sweep.test.js"] };
  return merged;
});
