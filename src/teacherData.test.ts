import { describe, expect, it } from "vitest";
import { summarizeClasses, summarizeItems, reasonRate, type StudentResult } from "./teacherData";

const rows: StudentResult[] = [
  { student_key: "A1", class_code: "3A", participant_code: "S01", pre_taken: true, post_taken: true, paired: true, pre_total: 3, post_total: 7, pre_M01_correct: 0, post_M01_correct: 1 },
  { student_key: "A2", class_code: "3A", participant_code: "S02", pre_taken: true, post_taken: false, paired: false, pre_total: 5, post_total: null, pre_M01_correct: 1 },
];
describe("teacher dashboard aggregates", () => {
  it("uses paired students only for gain", () => {
    expect(summarizeClasses([{ class_code: "3A", display_name: "A반", student_count: 2 }], rows)[0]).toMatchObject({ preCount: 2, postCount: 1, pairedCount: 1, preMean: 4, postMean: 7, meanGain: 4 });
  });
  it("uses each phase's actual answer count", () => {
    expect(summarizeItems(rows, ["M01"])[0]).toMatchObject({ preCount: 2, postCount: 1, preRate: 0.5, postRate: 1 });
  });
  it("counts unknown and transitions among matched students", () => {
    const data = [{ ...rows[0], pre_M01: "dont_know", post_M01: "same_distance", post_M01_reason: "constant_speed" }, rows[1]];
    expect(summarizeItems(data, ["M01"])[0]).toMatchObject({ preUnknownRate: 0.5, improved: 1, regressed: 0, pairedCount: 1 });
    expect(reasonRate(data, "M01", "constant_speed", "post")).toEqual({ count: 1, rate: 1 });
  });
});
