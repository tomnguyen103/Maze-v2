import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { assertNodeRange, identityPath, root, runVitest } from "./run-vitest-gate.mjs";
import { identityLines, integrationLanesArmed } from "./vitest-gate.mjs";

/**
 * Regenerate `scripts/vitest-test-identity.txt` from one full Vitest run with
 * the database and object-store lanes dark, so the list holds the skip marks
 * the gate compares against. The manifest counts stay a deliberate edit.
 */
async function main() {
  if (integrationLanesArmed(process.env)) {
    throw new Error("Regenerate the identity list with the integration lanes dark.");
  }
  assertNodeRange(process.versions.node);
  const run = await runVitest();
  // Vitest can exit 0 after a lost worker, and the list would then be short.
  if (run.code !== 0 || !run.report || run.workerLossDetected) {
    throw new Error(`Vitest exited with code ${run.code}${run.workerLossDetected ? " after a lost worker" : ""}; no list written.`);
  }
  const lines = identityLines(run.report, root);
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
