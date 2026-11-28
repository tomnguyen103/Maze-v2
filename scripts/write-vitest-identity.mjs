import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { identityPath, runVitest } from "./run-vitest-gate.mjs";
import { identityLines } from "./vitest-gate.mjs";

/**
 * Regenerate `scripts/vitest-test-identity.txt` from one full Vitest run with
 * the database and object-store lanes dark, so the list holds the skip marks
 * the gate compares against. The manifest counts stay a deliberate edit.
 */
async function main() {
  if (
    process.env.RUN_DATABASE_INTEGRATION === "1" ||
    process.env.RUN_AUDIT_SINK_INTEGRATION === "1"
  ) {
    throw new Error("Regenerate the identity list with the integration lanes dark.");
  }
  const run = await runVitest();
  if (run.code !== 0 || !run.report) {
    throw new Error(`Vitest exited with code ${run.code}; no list written.`);
  }
  const lines = identityLines(run.report, resolve(import.meta.dirname, ".."));
  await writeFile(identityPath, `${lines.join("\n")}\n`);
  console.log(`Wrote ${lines.length} test identities to scripts/vitest-test-identity.txt.`);
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((error) => {
    console.error(`Identity list failed: ${error.message}`);
    process.exitCode = 1;
  });
}
