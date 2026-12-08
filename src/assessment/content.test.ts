import { describe, expect, it } from "vitest";
import { ITEMS, complete, score, type Answers } from "./content";

describe("motion-concept v1.0", () => {
  it("keeps the source's ten items and three reason items", () => {
    expect(ITEMS.map(x => x.id)).toEqual(Array.from({ length: 10 }, (_, i) => `M${String(i + 1).padStart(2, "0")}`));
    expect(ITEMS.filter(x => x.reasons).map(x => x.id)).toEqual(["M01", "M03", "M07"]);
    expect(ITEMS.map(x => x.answer)).toEqual([2, 3, 1, 3, 1, 2, 2, 3, 1, 3]);
    expect(ITEMS.filter(x => x.reasons).map(x => x.reasonAnswer)).toEqual([1, 3, 2]);
    expect(ITEMS.every(x => x.options[3] === "잘 모르겠어요" && (!x.reasons || x.reasons[3] === "잘 모르겠어요"))).toBe(true);
  });
  it("distinguishes unknown answers from omissions", () => {
    const answers: Answers = Object.fromEntries(ITEMS.map(x => [x.id, { choice: 4, ...(x.reasons ? { reason: 4 } : {}) }]));
    expect(complete(answers)).toBe(true);
    expect(score(answers)).toEqual({ total: 0, reason: 0 });
    delete answers.M01;
    expect(complete(answers)).toBe(false);
    expect(score(answers)).toEqual({ total: null, reason: null });
  });
});
