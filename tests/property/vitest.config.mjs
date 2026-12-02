import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "../../vite.config.mjs";

// Runs the grouped bug-fix property test suites independently from the pinned unit gate.
export default defineConfig((env) => {
  const merged = mergeConfig(viteConfig(env), defineConfig({}));
  merged.test = {
    ...merged.test,
    include: ["tests/property/*.property.test.js"]
  };
  return merged;
});
