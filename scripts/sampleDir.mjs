import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import "../dist/llm/loadEnv.js";

// The sample pattern PDFs aren't in the repo: they belong to their designers.
// Keep them in a folder beside it, ../gaugeCalcPatterns, or name another one
// with SAMPLE_PATTERNS_DIR (in .env or your shell; a path relative to the repo
// root is fine).
const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

export const sampleDir = path.resolve(repoRoot, process.env.SAMPLE_PATTERNS_DIR || path.join("..", "gaugeCalcPatterns"));

// For scripts that list the folder and can't do anything without it. Scripts
// that only read a PDF here and there (score, inspect_output) skip the ones
// they can't find instead.
export function requireSampleDir() {
  if (!fs.statSync(sampleDir, { throwIfNoEntry: false })?.isDirectory()) {
    console.error(`No sample pattern folder at ${sampleDir}. Put the pattern PDFs there, or set SAMPLE_PATTERNS_DIR to their folder.`);
    process.exit(1);
  }
  return sampleDir;
}
