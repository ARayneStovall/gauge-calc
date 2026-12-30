# Review findings

Issues found by the pattern reviewer (`.claude/agents/pattern-reviewer.md`), or while testing it. They're noted here to come back to, so a review doesn't turn into fixing things.

The reviewer doesn't edit this file. Someone checks each issue first, then adds it. When one is fixed, move it to **Fixed** with its pull request.

Gauges are stitches x rows per 4 inches.

## Open

| Pattern | Issue | Example | Found |
|---|---|---|---|
| A collar-yoke cardigan | Accepts gauges that are probably typing mistakes, and stamps a bad fit. | S at 18x60: yoke 2.1" too shallow | 2026-12-13 |
| A hat | The crown's depth ignores the row gauge, and the knitter isn't told. | 16x24: 2.17" deep, the pattern's is 2.81" | 2026-12-13 |
| A hat | Accepts swapped or mistyped gauges. | 28x20: crown 5.4" deep | 2026-12-13 |
| A hat | At very loose gauges only one of the four numbers changes, so the page contradicts itself. | 5x7: "until 3 sts remain", then "remaining 12 stitches" | 2026-12-13 |
| A rib raglan | Rounds 4 and 5 end on the wrong stitches. It's a mistake in the pattern, and needs two notes: "end with k2, no p1" and "then k2, p1". | Every size and gauge | 2026-12-13 |
| A chart yoke | Size 1 never gets the note that the chart makes the yoke too deep. There's no room for it on the page, and it's dropped without a warning. | Size 1 at 16x22: about 10.7" deep, the pattern's is 10.25" | 2026-12-13, by the plain agent in a test |
| A chart yoke | Accepts gauges that are probably typing mistakes. | Size 3 at 200x28: cast on 1,080 | 2026-12-13 |
| A short-row raglan | With few rows for the stitches, the yoke comes out too deep and the neck too wide. PR #30 lists the neck as a known limit, but not the yoke. | S at 18x21: yoke 2.5 cm too deep. M at 17x20: neck 3.3 cm too wide | 2026-12-13 |
| A short-row raglan | The yoke depth note sits across the gap between the two columns. It also doesn't say to skip the extra rounds and go on. | XL at 28x38, page 3 | 2026-12-13 |
| A short-row raglan | Still accepts some gauges that are probably typing mistakes, in the two smallest sizes. Swapped gauges were fixed in 835be83. | XS at 200x28: cast on 940 | 2026-12-13 |
| A short-row raglan | The sleeve decreases sometimes use a spacing that's less close than the next one. Rare and small. | M at 16x19: every 5th round ends 2.1 cm too low, every 4th would end 1.1 cm too high | 2026-12-13 |
| A split-body top | In XS, the ruffle's pick-up usually differs from the cast-on by up to 3 stitches, and the page doesn't say why. PR #19 lists it as a known limit. Using "P 7" for XS, as the other sizes do, would make them match. | XS at 24x34: cast on 128, pick up 126 | 2026-12-14 |
| A split-body top | Accepts gauges that are probably typing mistakes. | S at 4x28: the front ends up 6 stitches wide. S at 20x280: 182 body repeats | 2026-12-14 |
| A measured raglan | At some gauges with few rows for the stitches, the module gives up and the general rules change only three numbers, so the page can't be knitted. | 24x28: cast on 138, but the next round still adds up to 80 | 2026-12-14 |
| A measured raglan | The body and upper sleeves often come out narrow, and the page doesn't say so. PR #22 lists it as a known limit, but it goes further than that says. Skipping some plain rounds might keep the width. | 20x26: body 2.4" narrow. 21x25: 4.95" | 2026-12-14 |
| A measured raglan | The "skip rounds 5 and 6" note is printed after round 5, so it could be worked before the note is seen. | 12x17, and most bulky gauges | 2026-12-14 |
| A measured raglan | The tip for longer sleeves still promises an extra 1.25", but the real length changes with the gauge. PR #22 lists it as a known limit. | 20x28: about 1.6" | 2026-12-14 |
| A V-neck yoke | The back across the shoulders can come out up to 1.5" narrow, and the V too shallow, when another set of counts would keep every part within 1/2". The chest stays right. | Size 7 at 16x21: back 60 sts (15"), should be about 64 (16") | 2026-12-14 |
| A V-neck yoke | The cuff can be over 1" too big or small, because the sleeve decreases at one interval for its whole length. | Size 8 at 24x29: cuff 47, about 54 wanted. At 24x30: 59 | 2026-12-14 |
| A V-neck yoke | With few rows for the stitches, the yoke comes out too deep and nothing says so. On 2026-12-12 up to 0.7" was accepted, and this goes a little past that. | Size 5 at 20x23: 0.78" too deep | 2026-12-14 |
| A V-neck yoke | Accepts swapped or mistyped gauges. | Size 3 at 28x20: yoke over 4" too deep | 2026-12-14 |
| A V-neck yoke | A mistake in the pattern: it says to work 15 (or 16) V-neck increases, but the rows only allow 13 (or 14). The app keeps the extra 2, so a knitter counting increases would work too many. | Size 3 at 24x32: says 17, only 15 are worked | 2026-12-14 |
| A colorwork sweater | On the unmerged branch `links-check` only; main is right. The front neckline's increase total is stamped, but the held stitches, centre cast-on and front total aren't, so the front doesn't add up or match the back. They're listed to check by hand. | M/L at 24x31: back 118, front total still 103 | 2026-12-29 |
| A colorwork sweater | On the unmerged branch `links-check` only; main is right. The note that the short rows run past the shoulder's last stitch is gone. | M/L at 16x19: 23 sts, the turns need 24 | 2026-12-29 |
| A colorwork sweater | On the unmerged branch `links-check` only; main is right. The suggestion for the front's held stitches is wrong at some gauges. | M/L at 24x34: suggests 47, should be 46 | 2026-12-29 |
| A colorwork sweater | The charts' widths and repeat counts don't change with the stitch counts, and nothing says they no longer fit. | M/L at 24x31: back 153 sts at the split, sleeve 87; the pattern's are 129 and 77 | 2026-12-29 |
| A colorwork sweater | The sleeve-top pick-ups aren't changed, so the yoke asks for more stitches than there are. | M/L at 24x31: 326 on the needle, the page says 340 | 2026-12-29 |
| A colorwork sweater | The neckline pick-up total changes but its parts don't. | M/L at 24x31: total 146, parts make 128 | 2026-12-29 |
| A rib sock | At a few gauges the toe comes out over 1/2" long with no note, because the end stitch count is chosen by stitch gauge alone. | S at 21x27: 2.07" against 1.5" | 2026-12-29 |
| A rib sock | At loose gauges the heel turn's purl row keeps its count, so the turned heel comes out wide. The approved key has it this way. | S at 20x28 | 2026-12-29 |
| All (stamping) | A number that gains a digit is cramped, and can shrink and touch or cover the punctuation beside it. | a collar-yoke cardigan L at 26x30: 84 to 122. A hat at 24x32: "CO112sts". A short-row raglan XXL at 30x36: 9 to 14 covers part of the bracket. A split-body top L at 28x36: "68th,100th". A measured raglan at 20x28: 7 to 11 touches both brackets. A V-neck yoke size 3 at 24x32: "(88)103(92)". A colorwork sweater M/L at 24x30: "10" covers the brackets | 2026-12-13 |
| All (stamping) | Slivers of the old digits show beside new numbers in slanted text. | a collar-yoke cardigan S at 20x28, pick-up rate line | 2026-12-13 |

## Not confirmed

Reported by the reviewer, but not seen when checked.

| Pattern | Issue | Checked |
|---|---|---|
| A hat | A speck of the old "18" beside the new number. | Close-up at 24x32, 2026-12-13 |

## Fixed

| Pattern | Issue | Example | Found | Fixed |
|---|---|---|---|---|
| A collar-yoke cardigan | The "skip rows 5-8" note was printed after rows 5-8, so they could be worked before it was seen. | S at 18x28 | 2026-12-13 | PR #26, merged 2026-12-14 |
