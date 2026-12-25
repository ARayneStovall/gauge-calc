// Asks Gemini what each number in the keyed patterns counts (one call per
// pattern and size) and saves the answers for solve_relations.mjs --kinds.
//
//   npm run build && node scripts/ask_kinds.mjs <folder>
//
// A pattern whose answers are already in the folder isn't asked again.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findSamplePdf } from "./sampleDir.mjs";
import { extractPatternText } from "../dist/pipeline/extractStampText.js";
import { buildMatchContext } from "../dist/pipeline/parse.js";
import { markNumbers } from "../dist/rules/numberKinds.js";
import { askKinds } from "../dist/llm/promptingKinds.js";
import { parseStampKey } from "../dist/scoring/stampScore.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = process.argv[2];
if (!out) {
    console.error("Say which folder to save the answers in");
    process.exit(1);
}
fs.mkdirSync(out, { recursive: true });
const stampDir = path.join(root, "evalData", "stamps");
for (const name of fs.readdirSync(stampDir).filter(n => n.endsWith(".json")).sort()) {
    const key = parseStampKey(fs.readFileSync(path.join(stampDir, name), "utf8"));
    const saved = path.join(out, `${key.file.replace(/\.pdf$/i, "")}--${key.size}.json`);
    const pdfPath = fs.existsSync(saved) ? null : await findSamplePdf(key.file);
    if (!pdfPath) continue;
    const { patternText } = await extractPatternText(fs.readFileSync(pdfPath));
    const { text, offsets } = markNumbers(buildMatchContext(patternText, key.size));
    try {
        const labels = (await askKinds(text)).filter(l => offsets[l.id] !== undefined);
        fs.writeFileSync(saved, JSON.stringify(labels.map(l => ({ offset: offsets[l.id], kind: l.kind }))));
        console.log(`${key.file}: ${labels.length} of ${offsets.length} labelled`);
    } catch (error) {
        console.log(`${key.file}: failed, ${String(error?.message ?? error).slice(0, 200)}`);
    }
}
