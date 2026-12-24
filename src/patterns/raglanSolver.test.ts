// The meaning-based raglan solver finds a yoke's numbers by what they add up to,
// so the wording around them shouldn't matter. These yokes are worded in ways no
// wording table knows. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import { candidates, findTaper, scrambled, solveForSize, solveRaglan } from "./raglanSolver.js";
import { readSolvedYoke, rescaleYoke, type Yoke } from "./yoke.js";

function random(seed: number): () => number {
    let a = seed;
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const between = (next: () => number, low: number, high: number) => low + Math.floor(next() * (high - low + 1));
const pickOne = <T>(next: () => number, items: T[]) => items[Math.floor(next() * items.length)]!;

const list = (values: Array<number | null>) => `${values[0] ?? "-"} (${values.slice(1).map(v => v ?? "-").join(", ")})`;
const context = (text: string, sizes: number): MatchContext => ({
    patternText: text, slots: findSizeListSlots(text), resolved: { position: 1, totalSizes: sizes, labels: [], matchedLabel: null },
});

// A yoke whose numbers add up in every size, worded by `words`.
function yoke(seed: number, options: { startParts: boolean; seam?: number; extras?: boolean; trim?: number }) {
    const next = random(seed);
    const sizes = between(next, 5, 9);
    const seam = options.seam ?? 0;
    const rows = Array.from({ length: sizes }, () => {
        // A sleeve is never wider than a front or back.
        const frontStart = between(next, 6, 40), sleeveStart = between(next, 4, Math.min(24, frontStart)), units = between(next, 6, 24);
        // Always less than the sleeve, which has at least 16 stitches.
        const underarm = 2 * between(next, 2, 6);
        const start = 2 * (frontStart + sleeveStart) + seam;
        const frontBack = frontStart + 2 * units, sleeve = sleeveStart + 2 * units;
        const total = start + 8 * units;
        // Where the pattern stops to say what the round has come to, and a sleeve picked up under the arm.
        const stops = between(next, 1, units - 1), pickUp = underarm + 2 * between(next, 0, 3);
        return { frontStart, sleeveStart, units, underarm, start, frontBack, sleeve, total, onNeedles: total - 2 * sleeve + 2 * underarm,
            stops, stageFront: frontStart + 2 * stops, stageSleeve: sleeveStart + 2 * stops, stageTotal: start + 8 * stops, pickUp, arm: sleeve + pickUp };
    });
    // The sleeve's taper: how often and how many times to decrease, a dash for the second size, and what is left.
    const tapering = random(seed * 7919);
    const tapers = rows.map((row, k) => { const times = k === 1 ? null : between(tapering, 1, 6); return { times, every: times === null ? null : between(tapering, 4, 16), end: row.arm - 2 * (times ?? 0) }; });
    // And again further down, from where the first left off. The last size loses a few more in between.
    const further = tapers.map((taper, k) => {
        const times = between(tapering, 1, 4), lost = k === sizes - 1 ? 4 : 0;
        return { times, lost, every: between(tapering, 4, 16), end: taper.end - lost - 2 * times };
    });
    const col = (pick: (r: typeof rows[number]) => number) => rows.map(pick);
    const written = between(next, 0, 2);
    // A sleeve counted with its raglan stitches is printed fewer than that where it's a part.
    const trim = options.trim ?? 0;
    const joiner = pickOne(next, ["Next", "Then", "After that", "Now"]);
    const text = [
        `Neckline: ${pickOne(next, ["you will have", "worked up to", "counting", "making"])} ${list(col(r => r.start))} sts.`,
        options.startParts ? `${joiner}: ${list(col(r => r.frontStart))} for the back and front, ${list(col(r => r.sleeveStart - trim))} for each arm.` : "",
        `${pickOne(next, ["Work the shaping round", "Increase round", "Grow the yoke"])} ${pickOne(next, ["until", "for", "doing it"])} ${list(col(r => r.units - written))} ${pickOne(next, ["times", "rounds", "reps"])}.`,
        `${pickOne(next, ["Now", "At this point", "Done"])} the round is ${list(col(r => r.total))} sts.`,
        `Slip ${list(col(r => r.sleeve))} onto waste yarn for each arm, then cast on ${list(col(r => r.underarm))} for the gap and knit across the ${list(col(r => r.frontBack))} sts of the front and back.`,
        `The body has ${list(col(r => r.onNeedles))} sts.`,
        options.extras ? `Along the way, after ${list(col(r => r.stops))} turns it is ${list(col(r => r.stageTotal))} sts: ${list(col(r => r.stageFront))} at the back and front and ${list(col(r => r.stageSleeve - trim))} at each arm. For the arms, pick up ${list(col(r => r.pickUp))} sts, a total of ${list(col(r => r.arm))} sts. At the end it divides: ${list(col(r => r.frontBack))} at the back and front, ${list(col(r => r.sleeve - trim))} for each arm. The arms then lose stitches every ${list(tapers.map(t => t.every))} rounds, ${list(tapers.map(t => t.times))} times, to ${list(tapers.map(t => t.end))} sts. Lower down, every ${list(further.map(t => t.every))} rounds take out stitches ${list(further.map(t => t.times))} times more, leaving ${list(further.map(t => t.end))} sts.` : "",
    ].join(" ");
    return { text, rows, sizes, written, tapers, further };
}

test("finds a raglan's numbers in wording no table knows", () => {
    let found = 0;
    for (let seed = 1; seed <= 150; seed++) {
        const { text, rows, sizes, written } = yoke(seed, { startParts: seed % 2 === 0 });
        const report = solveRaglan(context(text, sizes));
        const solution = report.solutions.find(s => s.total.join() === rows.map(r => r.total).join() && s.start.values.join() === rows.map(r => r.start).join() && s.sleeve.values.join() === rows.map(r => r.sleeve).join());
        assert.ok(solution, `seed ${seed}: the raglan was found\n${text}`);
        found++;
        assert.deepEqual(solution.sleeve.values, rows.map(r => r.sleeve), `seed ${seed}: the sleeve`);
        assert.deepEqual(solution.frontBack.values, rows.map(r => r.frontBack), `seed ${seed}: the front and back`);
        assert.deepEqual(solution.underarm?.values, rows.map(r => r.underarm), `seed ${seed}: the underarm`);
        assert.deepEqual(solution.onNeedles?.values, rows.map(r => r.onNeedles), `seed ${seed}: the body`);
        assert.ok(solution.repeats.some(r => r.written === written && r.perUnit === 1), `seed ${seed}: the repeat count`);
    }
    assert.equal(found, 150);
});

test("finds a raglan with a stitch at each of the four joins", () => {
    for (let seed = 1; seed <= 40; seed++) {
        const { text, rows, sizes } = yoke(seed, { startParts: true, seam: 8 });
        // The pattern prints the parts but not what the round adds up to.
        const solution = solveRaglan(context(text, sizes)).solutions.find(s => s.seam === 8 && s.start.values.join() === rows.map(r => r.start).join());
        assert.ok(solution, `seed ${seed}: the raglan was found with a seam\n${text}`);
    }
});

test("finds nothing when the numbers don't add up", () => {
    for (let seed = 1; seed <= 60; seed++) {
        const { text, sizes } = yoke(seed, { startParts: true });
        // One sleeve number off in one size.
        const broken = text.replace(/Slip (\d+)/, (_, n) => `Slip ${Number(n) + 2}`);
        assert.equal(solveRaglan(context(broken, sizes)).solutions.length, 0, `seed ${seed}: ${broken}`);
    }
});

test("finds nothing in text that isn't a raglan", () => {
    const text = "Gauge 22 (22, 22, 22, 22) sts. Cuff: cast on 48 (52, 56, 60, 64) sts and work 10 (10, 12, 12, 14) rounds of rib. Leg: work 60 (64, 70, 74, 80) rounds. Heel: 24 (26, 28, 30, 32) sts, turn after 8 (9, 10, 11, 12) rows.";
    assert.equal(solveRaglan(context(text, 5)).solutions.length, 0);
});

test("stamps a yoke in wording no table knows so it still adds up", () => {
    const gauges = [{ pattern: { sts: 20, rows: 28 }, knitter: { sts: 24, rows: 30 } }, { pattern: { sts: 22, rows: 30 }, knitter: { sts: 18, rows: 26 } }];
    let stamped = 0;
    for (let seed = 1; seed <= 100; seed++) {
        const { text, rows, sizes } = yoke(seed, { startParts: seed % 2 === 0 });
        const position = 1 + (seed % sizes);
        const row = rows[position - 1]!;
        // What a parse reads for the knitter's size.
        const counts = [row.total, row.onNeedles, row.sleeve + row.underarm];
        const ctx = { ...context(text, sizes), resolved: { position, totalSizes: sizes, labels: [], matchedLabel: null } };
        const { pattern, knitter } = gauges[seed % 2]!;
        const found = readSolvedYoke(ctx, counts, pattern, knitter);
        assert.ok(found, `seed ${seed}: the yoke was stamped\n${text}`);
        // The old numbers stand for their roles below, so two roles with the same number can't be told apart here.
        if (new Set([row.start, row.total, row.onNeedles, row.sleeve, row.frontBack, row.underarm, row.sleeve + row.underarm]).size < 7) continue;
        stamped++;
        // Every stamp replaces the number printed there for this size.
        for (const p of found.placed) assert.ok(text.slice(p.offset).startsWith(String(p.from)), `seed ${seed}: ${p.from} is printed at ${p.offset}`);
        const start = found.counts.get(row.start), total = found.counts.get(row.total), body = found.counts.get(row.onNeedles);
        const underarm = found.placed.find(p => p.from === row.underarm && text.slice(Math.max(0, (ctx.slots.get(p.offset)?.listStart ?? p.offset) - 10), p.offset).includes("cast on"))?.to;
        assert.ok(start !== undefined && total !== undefined && body !== undefined && underarm !== undefined, `seed ${seed}: the numbers were stamped`);
        assert.equal((total - start) % 8, 0, `seed ${seed}: the increases add eight a round`);
        const sleeve = found.counts.get(row.sleeve)!;
        assert.equal(body, total - 2 * sleeve + 2 * underarm, `seed ${seed}: the body is the round less the sleeves plus the underarms`);
    }
    assert.ok(stamped >= 80, `${stamped} of 100 could be checked`);
});

test("leaves a sock alone even when its numbers fit", () => {
    const { text, rows, sizes } = yoke(7, { startParts: true });
    const counts = [rows[0]!.total, rows[0]!.onNeedles, rows[0]!.sleeve + rows[0]!.underarm];
    const ctx = (words: string) => ({ ...context(`${words} ${text}`, sizes) });
    assert.ok(readSolvedYoke(ctx("A top-down pullover."), counts, { sts: 20, rows: 28 }, { sts: 24, rows: 30 }));
    assert.equal(readSolvedYoke(ctx("Toe-up socks, heel flap."), counts, { sts: 20, rows: 28 }, { sts: 24, rows: 30 }), null);
});

test("moves the stops part way through and the sleeve's pick-up with the yoke", () => {
    const gauges = [{ pattern: { sts: 20, rows: 28 }, knitter: { sts: 24, rows: 30 } }, { pattern: { sts: 22, rows: 30 }, knitter: { sts: 18, rows: 26 } }];
    // The knitter's number in the list that follows `phrase`.
    const nth = (text: string, phrase: string, position: number) => {
        const at = phrase.split("|").map(p => [text.indexOf(p), p] as const).find(([i]) => i >= 0)!;
        const from = at[0] + at[1].length;
        return from + [...text.slice(from).matchAll(/\d+|-/g)][position - 1]!.index;
    };
    let checked = 0, tapered = 0;
    for (let seed = 1; seed <= 100; seed++) {
        const trim = seed % 3 === 0 ? 2 : 0;
        const { text, rows, sizes, tapers, further } = yoke(seed, { startParts: true, extras: true, trim });
        const position = 1 + (seed % sizes);
        const taper = tapers[position - 1]!;
        const row = rows[position - 1]!;
        const counts = [row.total, row.onNeedles, row.sleeve + row.underarm];
        const ctx = { ...context(text, sizes), resolved: { position, totalSizes: sizes, labels: [], matchedLabel: null } };
        const { pattern, knitter } = gauges[seed % 2]!;
        const found = readSolvedYoke(ctx, counts, pattern, knitter);
        assert.ok(found, `seed ${seed}: the yoke was stamped\n${text}`);
        const now = (phrase: string, before: number) => found.placed.find(p => p.offset === nth(text, phrase, position) && p.from === before)?.to;
        const frontStart = now("Next: |Then: |After that: |Now: ", row.frontStart), sleeveStart = now(" for the back and front, ", row.sleeveStart - trim);
        const stageFront = now("turns it is ", row.stageTotal) === undefined ? undefined : now(" sts: ", row.stageFront);
        const stageTotal = now("turns it is ", row.stageTotal);
        const stageSleeve = now(" at the back and front and ", row.stageSleeve - trim);
        const start = now("Neckline: ", row.start) ?? now("Neckline: worked up to ", row.start);
        const hold = now("Slip ", row.sleeve);
        const pickUp = now("For the arms, pick up ", row.pickUp), arm = now(" sts, a total of ", row.arm);
        if (frontStart === undefined || sleeveStart === undefined || stageFront === undefined || stageSleeve === undefined || stageTotal === undefined || pickUp === undefined || arm === undefined || hold === undefined) continue;
        checked++;
        const stops = (stageFront - frontStart) / 2;
        assert.ok(Number.isInteger(stops) && stops >= 1, `seed ${seed}: the stop is part way through`);
        assert.equal(stageSleeve, sleeveStart + 2 * stops, `seed ${seed}: the arm at the stop`);
        if (start !== undefined) assert.equal(stageTotal, start + 8 * stops, `seed ${seed}: the round at the stop`);
        assert.equal(arm, hold + pickUp, `seed ${seed}: the arm is what is held and what is picked up`);
        // The taper still ends where it did, in as many decreases as it takes from the new arm, over as many rounds as before.
        if (taper.times !== null) {
            const every = now("The arms then lose stitches every ", taper.every!), times = now(" rounds, ", taper.times), end = now(" times, to ", taper.end);
            assert.ok(every !== undefined && times !== undefined && end !== undefined, `seed ${seed}: the taper was stamped`);
            assert.equal(arm - 2 * times, end, `seed ${seed}: the taper leaves what it should`);
            const rowRatio = knitter.rows / pattern.rows;
            assert.equal(times, Math.max(Math.min(2, taper.times), Math.round(taper.times * knitter.sts / pattern.sts)), `seed ${seed}: the stitches the taper takes out follow the gauge`);
            // The first decrease to the last takes about as long as before.
            if (taper.times > 1) assert.ok(every === 2 || Math.abs((times - 1) * every - (taper.times - 1) * taper.every! * rowRatio) <= (times - 1) / 2, `seed ${seed}: the decreases are spaced over the same length`);
            const next = further[position - 1]!;
            const nextTimes = now(" rounds take out stitches ", next.times), nextEnd = now(" times more, leaving ", next.end);
            assert.equal(nextTimes, next.times, `seed ${seed}: the second taper decreases as often as before`);
            assert.equal(now(" sts. Lower down, every ", next.every), Math.max(2, Math.round(next.every * rowRatio)), `seed ${seed}: the second taper's spacing follows the row gauge`);
            assert.equal(nextEnd, end - next.lost - 2 * next.times, `seed ${seed}: the second taper carries on from the first`);
            tapered++;
        }
        const underarm = now("then cast on ", row.underarm);
        assert.ok(underarm !== undefined && Math.abs(underarm - row.underarm * knitter.sts / pattern.sts) <= 1, `seed ${seed}: the underarm follows the gauge`);
        // The divide at the end, with the sleeve counted without its raglan stitches if it is printed that way.
        const splitFront = now("At the end it divides: ", row.frontBack), splitSleeve = now(" at the back and front, ", row.sleeve - trim);
        const total = now("the round is ", row.total);
        if (trim && splitFront !== undefined && splitSleeve !== undefined && total !== undefined) assert.equal(2 * splitFront + 2 * (splitSleeve + trim), total, `seed ${seed}: the divide adds up to the round`);
        if (trim) assert.ok(splitSleeve !== undefined, `seed ${seed}: the sleeve at the divide was stamped`);
    }
    assert.ok(checked >= 60, `${checked} of 100 could be checked`);
    assert.ok(tapered >= 40, `${tapered} tapers could be checked`);
});

test("leaves a gauge that looks like a typing slip to the general rules", () => {
    const { text, rows, sizes } = yoke(7, { startParts: true });
    const counts = [rows[0]!.total, rows[0]!.onNeedles, rows[0]!.sleeve + rows[0]!.underarm];
    const ctx = context(text, sizes);
    const pattern = { sts: 21, rows: 25 };
    assert.ok(readSolvedYoke(ctx, counts, pattern, { sts: 23, rows: 28 }), "a real gauge");
    for (const knitter of [{ sts: 200, rows: 28 }, { sts: 20, rows: 280 }, { sts: 28, rows: 20 }, { sts: 5, rows: 5 }]) {
        assert.equal(readSolvedYoke(ctx, counts, pattern, knitter), null, `${knitter.sts} x ${knitter.rows}`);
    }
});

test("keeps the body a whole number of repeats at any gauge, near where it would be", () => {
    // A yoke worked up to a 120-stitch body: 2 x (54 front + 4 underarm) + 4.
    const yoke: Yoke = { start: 88, rounds: 12, seam: 4, sleeveStart: 12, frontStart: 30, sleeve: 36, front: 54, total: 184, underarm: 4, body: 120, arm: 40 };
    for (const repeat of [8, 12, 24]) {
        for (let sts = 16; sts <= 28; sts++) {
            const fresh = rescaleYoke(yoke, { sts: 21, rows: 28 }, { sts, rows: 28 }, 1, repeat);
            assert.ok(fresh, `${sts} sts: a yoke`);
            assert.equal(fresh.body % repeat, 0, `${sts} sts, repeat ${repeat}: body ${fresh.body}`);
            assert.equal(fresh.body, 2 * (fresh.front + fresh.underarm) + fresh.seam, `${sts} sts: the body adds up`);
            assert.equal(fresh.total, 2 * (fresh.sleeve + fresh.front) + fresh.seam, `${sts} sts: the round adds up`);
            // A whole repeat either side of where it would be unconstrained, at the most.
            assert.ok(Math.abs(fresh.body - rescaleYoke(yoke, { sts: 21, rows: 28 }, { sts, rows: 28 })!.body) <= repeat, `${sts} sts, repeat ${repeat}: near`);
        }
    }
    // A repeat no body can fit leaves the body as it was.
    assert.deepEqual(rescaleYoke(yoke, { sts: 21, rows: 28 }, { sts: 23, rows: 28 }, 1, 1000), rescaleYoke(yoke, { sts: 21, rows: 28 }, { sts: 23, rows: 28 }));
});

test("fits a body repeat without moving the underarm or leaving the sleeves to take it all up", () => {
    const yoke = { start: 296, total: 416, front: 129, sleeve: 77, body: 264, underarm: 3, arm: 80, frontStart: 99, sleeveStart: 47, rounds: 15, seam: 4 };
    const pattern = { sts: 21, rows: 25 };
    for (let sts = 18; sts <= 27; sts++) {
        const knitter = { sts, rows: 28 };
        const plain = rescaleYoke(yoke, pattern, knitter)!, fitted = rescaleYoke(yoke, pattern, knitter, 1, 24)!;
        assert.equal(fitted.body % 24, 0, `${sts} sts: the body fits the repeat`);
        assert.equal(fitted.underarm, plain.underarm, `${sts} sts: the underarm stays`);
        assert.ok(Math.abs(fitted.rounds - plain.rounds) <= 1, `${sts} sts: the yoke is at most one increase round off`);
        assert.ok(Math.abs(fitted.sleeve - yoke.sleeve * sts / 21) <= 6, `${sts} sts: the sleeve is about its size`);
    }
});

test("keeps the increases that are the same in every size after a stop, and says when they don't fit", () => {
    const sizes = [13, 15, 15, 17, 18, 20], held = 8;
    const col = (pick: (units: number) => number) => list(sizes.map(pick));
    const starts = [100, 108, 116, 124, 132, 140];
    const front = (k: number) => 30 + 2 * k, sleeve = (k: number) => (starts[k]! - 2 * front(k)) / 2;
    const each = (pick: (units: number, k: number) => number) => list(sizes.map(pick));
    const text = [
        `Neckline: you have ${list(starts)} sts.`,
        `${each((_, k) => front(k))} for the back and front, ${each((_, k) => sleeve(k))} for each arm.`,
        `Increase ${col(u => u - held)} times: ${each((u, k) => starts[k]! + 8 * (u - held))} sts, ${each((u, k) => front(k) + 2 * (u - held))} at the back and front and ${each((u, k) => sleeve(k) + 2 * (u - held))} at each arm.`,
        `Now work 16 rounds as drawn (8 increases).`,
        `You have increased ${col(u => u)} times and there are ${each((u, k) => starts[k]! + 8 * u)} sts.`,
        `Slip ${each((u, k) => sleeve(k) + 2 * u)} onto waste yarn for each arm, cast on ${list([4, 4, 6, 6, 8, 8])} for the gap and knit across the ${each((u, k) => front(k) + 2 * u)} sts of the front and back.`,
        `The body has ${each((u, k) => 2 * (front(k) + 2 * u) + 2 * [4, 4, 6, 6, 8, 8][k]!)} sts.`,
    ].join(" ");
    const position = 3, k = position - 1;
    const ctx = { ...context(text, sizes.length), resolved: { position, totalSizes: sizes.length, labels: [], matchedLabel: null } };
    const total = starts[k]! + 8 * sizes[k]!;
    const counts = [total, 2 * (front(k) + 2 * sizes[k]!) + 12, sleeve(k) + 2 * sizes[k]!];
    for (const sts of [16, 18, 24, 26]) {
        const found = readSolvedYoke(ctx, counts, { sts: 20, rows: 28 }, { sts, rows: Math.round(sts * 1.35) })!;
        const at = (words: string) => text.indexOf(words) + words.length;
        const newTotal = found.counts.get(total)!, newStart = found.counts.get(starts[k]!)!;
        const repeat = found.placed.find(p => p.offset > at("Increase ") && p.offset < at("Increase ") + 30 && p.from === sizes[k]! - held)!.to;
        assert.equal(repeat + held, (newTotal - newStart) / 8, `${sts} sts: the first stretch and the held one come to the total`);
        for (const [words, value] of [["Now work ", 16], ["drawn (", 8]] as const) assert.equal(found.placed.find(p => p.offset === at(words))?.to, value, `${sts} sts: ${value} stays`);
        assert.equal(found.notes.length, 0, `${sts} sts: no note`);
    }
    const small = readSolvedYoke(ctx, counts, { sts: 20, rows: 28 }, { sts: 11, rows: 15 })!;
    assert.equal(small.notes.length, 1, "a yoke too short for the held stretch says so");
    assert.ok(!small.placed.some(p => p.from === 16 && p.to === 16), "and leaves its numbers to the general rules");
});

test("scrambling the lists for the chance count leaves the real ones as they were", () => {
    const tuple = (values: number[], at: number) => ({ values, lists: [], plain: [at] });
    // Moved along by their own amounts, these two come out the same.
    const real = new Map([["a", tuple([1, 2, 3], 10)], ["b", tuple([3, 1, 2], 20)]]);
    for (let turn = 0; turn < 5; turn++) scrambled(real, turn);
    assert.deepEqual([...real.values()].map(t => t.plain), [[10], [20]]);
});

test("takes how often a sleeve tapers from beside how many times, not from earlier in the pattern", () => {
    const text = "Rib 6 (6, 8, 8, 10) rounds. You have 60 (64, 68, 72, 76) sts. Decrease every 10 (10, 8, 8, 8) rounds 2 (3, 3, 4, 4) times to 56 (58, 62, 64, 68) sts.";
    const ctx = context(text, 5);
    const tuples = candidates(ctx, 5);
    const at = (values: string) => tuples.get(values)!;
    const lists = [...tuples.values()].flatMap(t => t.lists).sort((a, b) => a.start - b.start);
    const taper = findTaper(at("60,64,68,72,76"), lists, tuples);
    assert.deepEqual(taper?.every.values, [10, 10, 8, 8, 8]);
});

test("doesn't take a number on its own, a stitch off a start part, for that part", () => {
    const sizes = [7, 8, 11, 13, 18], front = 20, sleeve = [8, 9, 13, 14, 19];
    const col = (pick: (units: number, k: number) => number) => list(sizes.map(pick));
    const start = (k: number) => 2 * (front + sleeve[k]!);
    const text = [
        `Gauge 21 sts. Neckline: you have ${col((_, k) => start(k))} sts.`,
        `${col(() => front)} for the back and front, ${col((_, k) => sleeve[k]!)} for each arm.`,
        `Increase ${col(u => u)} times. The round is ${col((u, k) => start(k) + 8 * u)} sts.`,
        `Slip ${col((u, k) => sleeve[k]! + 2 * u)} onto waste yarn for each arm, cast on ${list([4, 4, 6, 6, 8])} for the gap and knit across the ${col(u => front + 2 * u)} sts of the front and back.`,
        `The body has ${col((u, k) => 2 * (front + 2 * u) + 2 * [4, 4, 6, 6, 8][k]!)} sts.`,
    ].join(" ");
    const ctx = { ...context(text, 5), resolved: { position: 2, totalSizes: 5, labels: [], matchedLabel: null } };
    const solved = solveForSize(ctx, [start(1) + 64, 2 * (front + 16) + 8, sleeve[1]! + 16]);
    assert.ok(solved, "the yoke was found");
    assert.ok(solved.places.some(p => p.role === "frontStart"), "the front's start is stamped");
    assert.ok(!solved.places.some(p => p.offset === text.indexOf("21")), "the gauge isn't");
});

test("starts a second taper where the stitches lost in between leave it", () => {
    let checked = 0;
    for (let seed = 1; seed <= 60; seed++) {
        const { text, rows, sizes, tapers, further } = yoke(seed, { startParts: true, extras: true });
        // The last size loses a few stitches between its tapers.
        const row = rows[sizes - 1]!, taper = tapers[sizes - 1]!, next = further[sizes - 1]!;
        const ctx = { ...context(text, sizes), resolved: { position: sizes, totalSizes: sizes, labels: [], matchedLabel: null } };
        const found = readSolvedYoke(ctx, [row.total, row.onNeedles, row.sleeve + row.underarm], { sts: 20, rows: 28 }, { sts: 24, rows: 30 });
        const second = found?.tapers?.find(t => t.times === next.times && t.end === next.end);
        if (!second) continue;
        assert.equal(second.start, taper.end - next.lost, `seed ${seed}: the second taper starts after the loss`);
        checked++;
    }
    assert.ok(checked >= 30, `${checked} of 60 could be checked`);
});
