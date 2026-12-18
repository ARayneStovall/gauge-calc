import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import "../dist/llm/loadEnv.js";

// The sample pattern PDFs aren't in the repo: they belong to their designers.
// Keep them in a folder named gaugeCalcPatterns beside the main checkout, or
// name another one with SAMPLE_PATTERNS_DIR (in .env or your shell: a full
// path, one starting with ~, or one relative to this checkout's root).
const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// Beside the main checkout, so every worktree finds the same folder wherever
// it is. A copy outside git (an unpacked old commit) looks beside itself.
function defaultDir() {
  try {
    const gitDir = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return path.join(path.dirname(path.dirname(gitDir)), "gaugeCalcPatterns");
  } catch {
    return path.join(repoRoot, "..", "gaugeCalcPatterns");
  }
}

function fromEnv(value) {
  const home = value === "~" || value.startsWith("~/") ? os.homedir() + value.slice(1) : value;
  return path.resolve(repoRoot, home);
}

export const sampleDir = process.env.SAMPLE_PATTERNS_DIR ? fromEnv(process.env.SAMPLE_PATTERNS_DIR) : defaultDir();

export function hasSampleDir() {
  return Boolean(fs.statSync(sampleDir, { throwIfNoEntry: false })?.isDirectory());
}

// Where a pattern PDF is: at the top of the sample folder, or else in one of
// its subfolders (unbuilt/, heldOut/ ...), in name order. Null if it's in
// neither. For scripts that look up a PDF by name, such as score; the ones
// that run every pattern still list only the top level.
export async function findSamplePdf(name) {
  const isFile = p => fs.promises.stat(p).then(s => s.isFile(), () => false);
  const top = path.join(sampleDir, name);
  if (await isFile(top)) return top;
  let entries = [];
  try {
    entries = await fs.promises.readdir(sampleDir, { withFileTypes: true });
  } catch {
    return null;
  }
  const subfolders = entries.filter(e => e.isDirectory()).map(e => e.name).sort();
  for (const sub of subfolders) {
    const candidate = path.join(sampleDir, sub, name);
    if (await isFile(candidate)) return candidate;
  }
  return null;
}

// For interactive name/substring matching, keep subfolder paths so names that
// occur in multiple locations can be reported rather than silently picked.
export async function listSamplePdfs() {
  const dir = requireSampleDir();
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  const paths = [];
  const addPdfs = async (items, prefix = "") => {
    for (const item of items) {
      if (!/\.pdf$/i.test(item.name)) continue;
      const relative = path.join(prefix, item.name);
      if (item.isFile() || (item.isSymbolicLink() && (await fs.promises.stat(path.join(dir, relative)).catch(() => null))?.isFile())) {
        paths.push(relative);
      }
    }
  };
  await addPdfs(entries);
  for (const entry of entries) {
    if (entry.isDirectory()) {
      await addPdfs(await fs.promises.readdir(path.join(dir, entry.name), { withFileTypes: true }), entry.name);
    }
  }
  return paths.sort();
}

export const missingMessage = `No sample pattern folder at ${sampleDir}. Put the pattern PDFs there, or set SAMPLE_PATTERNS_DIR to their folder.`;

// For scripts that list the folder and can't do anything without it. Scripts
// that only read a PDF here and there (score, inspect_output) skip the ones
// they can't find instead.
export function requireSampleDir() {
  if (!hasSampleDir()) {
    console.error(missingMessage);
    process.exit(1);
  }
  return sampleDir;
}
