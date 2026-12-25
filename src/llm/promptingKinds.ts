import "./loadEnv.js";
import { z } from "zod";
import { KINDS } from "../rules/numberKinds.js";
import { client, withRetry } from "./promptingGemini.js";

const KindsSchema = z.object({ labels: z.array(z.object({ id: z.number(), kind: z.enum(KINDS) })) });

const INSTRUCTION = `This is a knitting pattern. Some numbers are followed by a mark like ⟦7⟧, which gives the number just before it an id. Where the number is part of a list of sizes, the mark follows the whole list and stands for the value of one size. A knitter is going to work the pattern at a different gauge, and for every marked number you must say what it counts, reading the words around it:
- width: a number of stitches that covers a width or length, so it must change with the gauge (a cast-on, the stitches of a body or sleeve, stitches held, picked up, or cast on for an underarm, stitches left after shaping, a large total of stitches increased or decreased).
- fixed: a number of stitches that stays the same at any gauge (edge, selvedge, seam or raglan-line stitches, the stitches of one repeat of a stitch pattern, rib such as "2 sts in stockinette", how many stitches one increase or decrease round changes, a tiny remainder drawn through with the yarn).
- times: how many times something is done (repeats of a row, round or section).
- rows: a number of rows or rounds, or which row or round.
- measurement: a length, width, weight, needle size, or gauge.
- other: a size name, page number, step number, date or anything else.
Give one label for every id.`;

export async function askKinds(markedText: string): Promise<z.infer<typeof KindsSchema>["labels"]> {
    const response = await withRetry(() => client.models.generateContent({
        model: "gemini-3.5-flash-lite",
        contents: [{ role: "user", parts: [{ text: markedText }] }],
        config: {
            temperature: 0,
            maxOutputTokens: 60000,
            systemInstruction: INSTRUCTION,
            responseMimeType: "application/json",
            responseJsonSchema: z.toJSONSchema(KindsSchema),
        },
    }));
    return KindsSchema.parse(JSON.parse(response.text ?? "")).labels;
}
