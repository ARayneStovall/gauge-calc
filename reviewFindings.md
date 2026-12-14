# Review findings

Issues found by the pattern reviewer (`.claude/agents/pattern-reviewer.md`), or while testing it. They're noted here to come back to, so a review doesn't turn into fixing things.

The reviewer doesn't edit this file. Someone checks each issue first, then adds it. When one is fixed, move it to **Fixed** with its pull request.

Gauges are stitches x rows per 4 inches.

## Open

| Pattern | Issue | Example | Found |
|---|---|---|---|
| Harvest | The "skip rows 5-8" note is printed after rows 5-8, so they could be worked before it's seen. Fix waiting in PR #26. | S at 18x28 | 2026-12-13 |
| Harvest | Accepts gauges that are probably typing mistakes, and stamps a bad fit. | S at 18x60: yoke 2.1" too shallow | 2026-12-13 |
| My Baker's Hat | The crown's depth ignores the row gauge, and the knitter isn't told. | 16x24: 2.17" deep, the pattern's is 2.81" | 2026-12-13 |
| My Baker's Hat | Accepts swapped or mistyped gauges. | 28x20: crown 5.4" deep | 2026-12-13 |
| My Baker's Hat | At very loose gauges only one of the four numbers changes, so the page contradicts itself. | 5x7: "until 3 sts remain", then "remaining 12 stitches" | 2026-12-13 |
| Copper Crest | Rounds 4 and 5 end on the wrong stitches. It's a mistake in the pattern, and needs two notes: "end with k2, no p1" and "then k2, p1". | Every size and gauge | 2026-12-13 |
| Lavender Field | Size 1 never gets the note that the chart makes the yoke too deep. There's no room for it on the page, and it's dropped without a warning. | Size 1 at 16x22: about 10.7" deep, the pattern's is 10.25" | 2026-12-13, by the plain agent in a test |
| Lavender Field | Accepts gauges that are probably typing mistakes. | Size 3 at 200x28: cast on 1,080 | 2026-12-13 |
| Real Easy Raglan (PR #30, not merged) | With few rows for the stitches, the yoke comes out too deep and the neck too wide. The PR lists the neck as a known limit, but not the yoke. | S at 18x21: yoke 2.5 cm too deep. M at 17x20: neck 3.3 cm too wide | 2026-12-13 |
| Real Easy Raglan (PR #30, not merged) | The yoke depth note sits across the gap between the two columns. It also doesn't say to skip the extra rounds and go on. | XL at 28x38, page 3 | 2026-12-13 |
| Real Easy Raglan (PR #30, not merged) | Still accepts some gauges that are probably typing mistakes, in the two smallest sizes. Swapped gauges were fixed in 835be83. | XS at 200x28: cast on 940 | 2026-12-13 |
| Real Easy Raglan (PR #30, not merged) | The sleeve decreases sometimes use a spacing that's less close than the next one. Rare and small. | M at 16x19: every 5th round ends 2.1 cm too low, every 4th would end 1.1 cm too high | 2026-12-13 |
| All (stamping) | A number that gains a digit is cramped, and can shrink and touch or cover the punctuation beside it. | Harvest L at 26x30: 84 to 122. Baker's Hat at 24x32: "CO112sts". Real Easy Raglan XXL at 30x36: 9 to 14 covers part of the bracket | 2026-12-13 |
| All (stamping) | Slivers of the old digits show beside new numbers in slanted text. | Harvest S at 20x28, pick-up rate line | 2026-12-13 |

## Not confirmed

Reported by the reviewer, but not seen when checked.

| Pattern | Issue | Checked |
|---|---|---|
| My Baker's Hat | A speck of the old "18" beside the new number. | Close-up at 24x32, 2026-12-13 |

## Fixed

None yet.
