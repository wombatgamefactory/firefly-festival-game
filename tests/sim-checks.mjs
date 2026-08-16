#!/usr/bin/env node
/**
 * Run the design-analysis conformance checks, IF this working copy has them.
 *
 * WHY THIS SHIM EXISTS. `tests/sim/` is gitignored — it is internal measurement
 * tooling, not part of the playable game — but two of the checks in it guard the
 * ENGINE, not the harness:
 *
 *   driver-check.mjs  fails if the engine grows an action type the shared
 *                     simulation driver has not been taught, which is how three
 *                     separate harnesses ended up silently truncating turns.
 *   stats-check.mjs   fails if any VP or coin the engine moves goes unreported,
 *                     which is what makes the collector trustworthy rather than
 *                     merely tidy.
 *
 * Those need to run on every `npm test` for anyone who has the harness. They also
 * must not break `npm test` for anyone who clones the public repo and never sees
 * `tests/sim/` at all.
 *
 * So: run them when present, say so clearly when absent. Silence in either
 * direction would be worse — a skipped check that looks like a passing one is the
 * exact failure mode the checks themselves were written to prevent.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SIM_DIR = path.join(__dirname, 'sim');

const CHECKS = ['driver-check.mjs', 'stats-check.mjs'];

if (!fs.existsSync(SIM_DIR)) {
  console.log('SKIP  design-analysis checks — tests/sim/ is not in this working copy.');
  console.log('      That is expected for a clone of the public repo; the harness is internal.');
  process.exit(0);
}

let failed = 0;
for (const check of CHECKS) {
  const file = path.join(SIM_DIR, check);
  if (!fs.existsSync(file)) {
    console.log(`SKIP  ${check} — not present`);
    continue;
  }
  const r = spawnSync(process.execPath, [file], { stdio: 'inherit' });
  if (r.status !== 0) failed++;
}

if (failed) {
  console.error(`\n${failed} design-analysis check${failed === 1 ? '' : 's'} failed.`);
  process.exit(1);
}
