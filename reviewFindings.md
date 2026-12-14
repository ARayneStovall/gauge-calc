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
| All (stamping) | A two-digit number that becomes three digits is cramped, and can shrink and touch the comma after it. | Harvest L at 26x30: 84 to 122. Baker's Hat at 24x32: "CO112sts" | 2026-12-13 |
| All (stamping) | Slivers of the old digits show beside new numbers in slanted text. | Harvest S at 20x28, pick-up rate line | 2026-12-13 |

## Not confirmed

Reported by the reviewer, but not seen when checked.

| Pattern | Issue | Checked |
|---|---|---|
| My Baker's Hat | A speck of the old "18" beside the new number. | Close-up at 24x32, 2026-12-13 |

## Fixed

None yet.
