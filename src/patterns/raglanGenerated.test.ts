// Invented raglans in many sizes, wordings and gauges, to check the shared raglan
// reader's arithmetic holds for yokes nobody wrote a test for. The wordings are
// only ones the tables already accept, so this checks the numbers, not how many
// ways of writing them the tables know. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import type { Gauge, YokeResult } from "./placements.js";
import { findYoke } from "./yoke.js";
import { raglanProblems, sleeveProblems } from "./raglanModel.js";

// A small seeded random source, so a failure can be reproduced from its seed.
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

interface Size { start: number; units: number; total: number; frontBack: number; sleeve: number; underarm: number; onNeedles: number; arm: number; more: number; end: number; every: number }

// One size of a yoke whose numbers add up: each round adds 8, two to each section.
function size(next: () => number): Size {
    const frontStart = between(next, 6, 40), sleeveStart = between(next, 4, 24), units = between(next, 5, 24);
    const start = 2 * (frontStart + sleeveStart);
    const sleeve = sleeveStart + 2 * units, frontBack = frontStart + 2 * units;
    const underarm = 2 * between(next, 2, 8);
    const arm = sleeve + underarm, more = between(next, 3, Math.max(3, Math.min(12, Math.floor((arm - 8) / 2) - 1)));
    return { start, units, total: start + 8 * units, frontBack, sleeve, underarm, onNeedles: start + 8 * units - 2 * sleeve + 2 * underarm, arm, more, end: arm - 2 * (more + 1), every: between(next, 3, 8) };
}

// A size list written "a (b, c)", with where each number sits in the text.
class Builder {
    text = "";
    offsets = new Map<string, number[]>();
    say(words: string) { this.text += words; }
    list(name: string, values: number[]) {
        const at: number[] = [];
        values.forEach((v, i) => {
            if (i === 1) this.text += " (";
            else if (i > 1) this.text += ", ";
            at.push(this.text.length);
            this.text += String(v);
        });
        this.text += ")";
        this.offsets.set(name, at);
    }
}

const REPEATS = [
    { before: "Repeat Raglan Rounds 1 & 2 ", after: " more times.", count: (n: Size) => n.units - 1 },
    { before: "Repeat rounds 1 and 2 another ", after: " times.", count: (n: Size) => n.units - 1 },
    { before: "Work rounds 1 and 2 a total of ", after: " times.", count: (n: Size) => n.units },
    { before: "Repeat these two rounds ", after: " more times.", count: (n: Size) => n.units - 1 },
];
const CAST_ON_WORDS = ["CO ", "Cast on "];
const BODY_WORDS = [" sts on the needles.", " sts remain for body."];

// What the reader did to the numbers at the chosen position of each list.
function stamped(found: YokeResult, built: Builder, name: string, position: number, printed: number): number {
    const offset = built.offsets.get(name)![position]!;
    const placed = found.placed.find(p => p.offset === offset);
    if (!placed) return printed;
    assert.equal(placed.from, printed, `${name}: the printed number`);
    return placed.to;
}

test("invented raglans stay adding up at any gauge, and stay as printed at their own", () => {
    let read = 0, rescaled = 0;
    for (let seed = 1; seed <= 300; seed++) {
        const next = random(seed);
        const count = between(next, 3, 6), position = between(next, 0, count - 1);
        const sizes = Array.from({ length: count }, () => size(next));
        const repeat = REPEATS[between(next, 0, REPEATS.length - 1)]!;
        const castOn = CAST_ON_WORDS[between(next, 0, 1)]!, bodyWords = BODY_WORDS[between(next, 0, 1)]!;
        const withSleeve = next() < 0.6, constantEvery = next() < 0.4;
        const col = (pick: (s: Size) => number) => sizes.map(pick);

        const built = new Builder();
        built.say("[");
        built.list("start", col(s => s.start));
        built.say(" sts] Raglan Round 1: knit and increase. (8 sts increased). Raglan Round 2: Knit. " + repeat.before);
        built.list("repeats", col(repeat.count));
        built.say(repeat.after + " ");
        built.list("total", col(s => s.total));
        built.say(" sts: ");
        built.list("frontBack", col(s => s.frontBack));
        built.say(" sts for each front and back; ");
        built.list("sleeve", col(s => s.sleeve));
        built.say(" sts for each sleeve. Put the sleeves on hold, " + castOn);
        built.list("underarm", col(s => s.underarm));
        built.say(" sts for underarm. ");
        built.list("onNeedles", col(s => s.onNeedles));
        built.say(bodyWords);
        if (withSleeve) {
            built.say(" Place ");
            built.list("held", col(s => s.sleeve));
            built.say(" sts of one sleeve on needles. Pick up and knit ");
            built.list("pickUp", col(s => s.underarm / 2));
            built.say(" sts in underarm, work across, then pick up and knit ");
            built.list("pickUpAgain", col(s => s.underarm / 2));
            built.say(" more sts in underarm - ");
            built.list("arm", col(s => s.arm));
            built.say(" sts. Rep Dec rnd every ");
            if (constantEvery) built.say(String(sizes[0]!.every));
            else built.list("every", col(s => s.every));
            built.say(" rnds ");
            built.list("more", col(s => s.more));
            built.say(" more times - ");
            built.list("end", col(s => s.end));
            built.say(" sts remain.");
        }
        const text = built.text;
        const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: { position: position + 1, totalSizes: count, labels: [], matchedLabel: null } };
        const mine = sizes[position]!;
        const label = `seed ${seed}: ${text}`;

        // At its own gauge nothing is rewritten.
        const own: Gauge = { sts: between(next, 16, 30), rows: between(next, 22, 40) };
        const same = findYoke(context, [], own, own);
        if (!same) continue;
        read++;
        assert.deepEqual(same.placed.filter(p => p.to !== p.from).map(p => [p.from, p.to]), [], label);

        // At any other gauge the numbers still add up.
        for (const scale of [0.7, 0.85, 1.15, 1.3, 1.5]) {
            const knitter: Gauge = { sts: Math.round(own.sts * scale * 2) / 2, rows: Math.round(own.rows * (1.4 - scale / 2)) };
            const found = findYoke(context, [], own, knitter);
            if (!found) continue;
            rescaled++;
            const now = (name: string, printed: number) => stamped(found, built, name, position, printed);
            const units = now("repeats", repeat.count(mine)) + (repeat.count(mine) === mine.units ? 0 : 1);
            const facts = {
                perUnit: 8, seam: 0, start: now("start", mine.start), units, total: now("total", mine.total),
                frontBack: now("frontBack", mine.frontBack), sleeve: now("sleeve", mine.sleeve),
                underarm: now("underarm", mine.underarm), onNeedles: now("onNeedles", mine.onNeedles),
            };
            const why = `${label}\n  at ${own.sts} sts to ${knitter.sts}: ${JSON.stringify(facts)}`;
            assert.deepEqual(raglanProblems(facts), [], why);
            for (const [name, value] of Object.entries(facts)) assert.ok(Number.isInteger(value), `${name} is whole. ${why}`);
            assert.equal(facts.underarm % 2, 0, `underarm is even. ${why}`);
            // A sleeve whose decrease line the tables don't read (a plain "every 5 rnds"
            // that is the same for every size) is left to the other rules.
            const decreaseRead = withSleeve && found.placed.some(p => p.offset === built.offsets.get("end")![position]);
            if (withSleeve && !constantEvery) assert.ok(decreaseRead, `the decrease line was read. ${why}`);
            if (decreaseRead) {
                const held = now("held", mine.sleeve), arm = now("arm", mine.arm), more = now("more", mine.more), end = now("end", mine.end);
                const pickUp = now("pickUp", mine.underarm / 2), again = now("pickUpAgain", mine.underarm / 2);
                assert.equal(2 * pickUp, facts.underarm, `the pick-ups are the underarm cast on. ${why}`);
                assert.equal(pickUp, again, `the two pick-ups match. ${why}`);
                assert.deepEqual(sleeveProblems(held, 2 * pickUp, arm, more, end), [], `${why}\n  sleeve ${held} ${pickUp} ${arm} ${more} ${end}; placed ${JSON.stringify(found.placed.filter(p => p.offset > text.indexOf(" Place ")).map(p => [text.slice(p.offset - 8, p.offset + 4), p.from, p.to]))}`);
                assert.equal(held, facts.sleeve, `the held stitches are the sleeve. ${why}`);
            }
        }
    }
    // The generator has to be producing yokes the reader can read.
    assert.ok(read > 200, `only ${read} of 300 invented yokes were read`);
    // And read again at the other gauges, not just at their own.
    assert.ok(rescaled > 0.9 * 5 * read, `only ${rescaled} rescaled readings of ${5 * read}`);
});
