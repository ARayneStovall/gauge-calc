import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readRuns, runsAtSize, savedSizes, stampPrefix } from "./savedParses.js";

async function makeFolder(files: Record<string, unknown>): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "savedParses-"));
    for (const [name, data] of Object.entries(files)) {
        await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
        await fs.writeFile(path.join(dir, name), JSON.stringify(data));
    }
    return dir;
}

test("runs come back in number order, even when the size has a number in it", async () => {
    const prefix = stampPrefix("12 Month");
    const dir = await makeFolder(Object.fromEntries([1, 2, 10, 11].flatMap(n => [[`${prefix}run-${n}-parse.json`, n], [`run-${n}-parse.json`, 100 + n]])));
    assert.deepEqual((await readRuns(dir, prefix))!.map(r => [r.run, r.parse]), [[1, 1], [2, 2], [10, 10], [11, 11]]);
    assert.deepEqual((await readRuns(dir))!.map(r => r.parse), [101, 102, 110, 111]);
    assert.equal(await readRuns(path.join(dir, "nowhere")), null);
    await fs.rm(dir, { recursive: true });
});

test("only parses made at the size asked for are used", async () => {
    const dir = await makeFolder({
        "report.json": { files: [{ file: "Hat.pdf", preferredSizeLabel: "S" }] },
        "Hat/run-1-parse.json": "S parse",
        "Hat/stamps-C-run-1-parse.json": "C parse",
        "Sock/run-1-parse.json": "size not recorded",
    });
    const sizes = await savedSizes(dir);
    const parses = async (file: string, size: string) => (await runsAtSize(dir, file, size, sizes)).map(r => r.parse);
    assert.deepEqual(await parses("Hat.pdf", "S"), ["S parse"]);
    assert.deepEqual(await parses("Hat.pdf", "C"), ["C parse"]);
    assert.deepEqual(await parses("Hat.pdf", "M"), []);
    assert.deepEqual(await parses("Sock.pdf", "S"), []);
    await fs.rm(dir, { recursive: true });
});

test("a testRuns folder's sizes are read from its summary", async () => {
    const dir = await makeFolder({ "summary.json": { results: [{ file: "Hat.pdf", spec: { preferredSize: 3 } }] } });
    assert.deepEqual([...await savedSizes(dir)], [["Hat.pdf", "3"]]);
    await fs.rm(dir, { recursive: true });
});
