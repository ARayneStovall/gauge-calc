# Review findings

Issues found by the pattern reviewer (`.claude/agents/pattern-reviewer.md`), or while testing it. They're noted here to come back to, so a review doesn't turn into fixing things.

The reviewer doesn't edit this file. Someone checks each issue first, then adds it. When one is fixed, move it to **Fixed** with its pull request.

Gauges are stitches x rows per 4 inches.

## Open

| Pattern | Issue | Example | Found |
|---|---|---|---|
| Harvest | Accepts gauges that are probably typing mistakes, and stamps a bad fit. | S at 18x60: yoke 2.1" too shallow | 2026-12-13 |
| My Baker's Hat | The crown's depth ignores the row gauge, and the knitter isn't told. | 16x24: 2.17" deep, the pattern's is 2.81" | 2026-12-13 |
| My Baker's Hat | Accepts swapped or mistyped gauges. | 28x20: crown 5.4" deep | 2026-12-13 |
| My Baker's Hat | At very loose gauges only one of the four numbers changes, so the page contradicts itself. | 5x7: "until 3 sts remain", then "remaining 12 stitches" | 2026-12-13 |
| Copper Crest | Rounds 4 and 5 end on the wrong stitches. It's a mistake in the pattern, and needs two notes: "end with k2, no p1" and "then k2, p1". | Every size and gauge | 2026-12-13 |
| Lavender Field | Size 1 never gets the note that the chart makes the yoke too deep. There's no room for it on the page, and it's dropped without a warning. | Size 1 at 16x22: about 10.7" deep, the pattern's is 10.25" | 2026-12-13, by the plain agent in a test |
| Lavender Field | Accepts gauges that are probably typing mistakes. | Size 3 at 200x28: cast on 1,080 | 2026-12-13 |
| Real Easy Raglan | With few rows for the stitches, the yoke comes out too deep and the neck too wide. PR #30 lists the neck as a known limit, but not the yoke. | S at 18x21: yoke 2.5 cm too deep. M at 17x20: neck 3.3 cm too wide | 2026-12-13 |
| Real Easy Raglan | The yoke depth note sits across the gap between the two columns. It also doesn't say to skip the extra rounds and go on. | XL at 28x38, page 3 | 2026-12-13 |
| Real Easy Raglan | Still accepts some gauges that are probably typing mistakes, in the two smallest sizes. Swapped gauges were fixed in 835be83. | XS at 200x28: cast on 940 | 2026-12-13 |
| Real Easy Raglan | The sleeve decreases sometimes use a spacing that's less close than the next one. Rare and small. | M at 16x19: every 5th round ends 2.1 cm too low, every 4th would end 1.1 cm too high | 2026-12-13 |
| Maddy | In XS, the ruffle's pick-up usually differs from the cast-on by up to 3 stitches, and the page doesn't say why. PR #19 lists it as a known limit. Using "P 7" for XS, as the other sizes do, would make them match. | XS at 24x34: cast on 128, pick up 126 | 2026-12-14 |
| Maddy | Accepts gauges that are probably typing mistakes. | S at 4x28: the front ends up 6 stitches wide. S at 20x280: 182 body repeats | 2026-12-14 |
| Roomy Raglan | At some gauges with few rows for the stitches, the module gives up and the general rules change only three numbers, so the page can't be knitted. | 24x28: cast on 138, but the next round still adds up to 80 | 2026-12-14 |
| Roomy Raglan | The body and upper sleeves often come out narrow, and the page doesn't say so. PR #22 lists it as a known limit, but it goes further than that says. Skipping some plain rounds might keep the width. | 20x26: body 2.4" narrow. 21x25: 4.95" | 2026-12-14 |
| Roomy Raglan | The "skip rounds 5 and 6" note is printed after round 5, so it could be worked before the note is seen. | 12x17, and most bulky gauges | 2026-12-14 |
| Roomy Raglan | The tip for longer sleeves still promises an extra 1.25", but the real length changes with the gauge. PR #22 lists it as a known limit. | 20x28: about 1.6" | 2026-12-14 |
| All (stamping) | A number that gains a digit is cramped, and can shrink and touch or cover the punctuation beside it. | Harvest L at 26x30: 84 to 122. Baker's Hat at 24x32: "CO112sts". Real Easy Raglan XXL at 30x36: 9 to 14 covers part of the bracket. Maddy L at 28x36: "68th,100th". Roomy Raglan at 20x28: 7 to 11 touches both brackets | 2026-12-13 |
| All (stamping) | Slivers of the old digits show beside new numbers in slanted text. | Harvest S at 20x28, pick-up rate line | 2026-12-13 |

## Not confirmed

Reported by the reviewer, but not seen when checked.

| Pattern | Issue | Checked |
|---|---|---|
| My Baker's Hat | A speck of the old "18" beside the new number. | Close-up at 24x32, 2026-12-13 |

## Fixed

| Pattern | Issue | Example | Found | Fixed |
|---|---|---|---|---|
| Harvest | The "skip rows 5-8" note was printed after rows 5-8, so they could be worked before it was seen. | S at 18x28 | 2026-12-13 | PR #26, merged 2026-12-14 |
