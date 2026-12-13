import fs from "fs/promises";
import path from "path";

// Finds the parses saved in a scoreRuns/ or testRuns/ folder, for the scripts
// that score or stamp from them without calling the LLM again.

export interface SavedRun {
    run: number;
    parse: any;
}

// A stamp key's size can be one the answer key doesn't use: "S" isn't a size of
// every pattern. Its parses are saved as stamps-<size>-run-1-parse.json.
export const stampPrefix = (size: string) => `stamps-${size.replace(/[^\w.-]+/g, "_")}-`;

const RUN_FILE_REGEX = /run-(\d+)-parse\.json$/;

// The runs saved under a prefix, in order, or null if the folder isn't there.
export async function readRuns(dir: string, prefix: string = ""): Promise<SavedRun[] | null> {
    let names: string[];
    try {
        names = await fs.readdir(dir);
    } catch {
        return null;
    }
    const runs: SavedRun[] = [];
    for (const name of names) {
        const match = RUN_FILE_REGEX.exec(name);
        if (!match || name.slice(0, match.index) !== prefix) continue;
        runs.push({ run: Number(match[1]), parse: JSON.parse(await fs.readFile(path.join(dir, name), "utf8")) });
    }
    return runs.sort((a, b) => a.run - b.run);
}

// The size each file was parsed at: report.json for a scoreRuns/ folder,
// summary.json for a testRuns/ folder.
export async function savedSizes(dir: string): Promise<Map<string, string>> {
    const sizes = new Map<string, string>();
    const sources: [string, (data: any) => [string, unknown][]][] = [
        ["report.json", data => (data.files ?? []).map((f: any) => [f.file, f.preferredSizeLabel])],
        ["summary.json", data => (data.results ?? []).map((r: any) => [r.file, r.spec?.preferredSize])],
    ];
    for (const [name, read] of sources) {
        try {
            const data = JSON.parse(await fs.readFile(path.join(dir, name), "utf8"));
            for (const [file, size] of read(data)) if (file && size != null) sizes.set(file, String(size));
        } catch {
            // that file isn't in this folder
        }
    }
    return sizes;
}

// The runs of one pattern that were parsed at one size; none if they were all
// at another size, or the folder doesn't say.
export async function runsAtSize(dir: string, file: string, size: string, sizes: Map<string, string>): Promise<SavedRun[]> {
    const fileDir = path.join(dir, file.replace(/\.pdf$/i, ""));
    return await readRuns(fileDir, sizes.get(file) === size ? "" : stampPrefix(size)) ?? [];
}
