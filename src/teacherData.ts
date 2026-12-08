export interface StudentResult {
  student_key: string;
  class_code: string;
  participant_code: string;
  group_code?: string;
  pre_taken?: boolean;
  post_taken?: boolean;
  paired?: boolean;
  pre_total?: number | null;
  post_total?: number | null;
  pre_two_tier?: number | null;
  post_two_tier?: number | null;
  [key: string]: unknown;
}
export interface ClassInfo { class_code: string; display_name: string; student_count: number }
export interface Summary {
  classCode: string;
  name: string;
  students: number;
  preCount: number;
  postCount: number;
  pairedCount: number;
  preMean: number | null;
  postMean: number | null;
  meanGain: number | null;
}
const mean = (values: number[]): number | null => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const score = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function summarizeClasses(classes: ClassInfo[], results: StudentResult[]): Summary[] {
  return classes.map(c => {
    const rows = results.filter(r => r.class_code === c.class_code);
    const pre = rows.filter(r => r.pre_taken && score(r.pre_total));
    const post = rows.filter(r => r.post_taken && score(r.post_total));
    const paired = rows.filter(r => r.paired && score(r.pre_total) && score(r.post_total));
    return {
      classCode: c.class_code, name: c.display_name, students: rows.length,
      preCount: pre.length, postCount: post.length, pairedCount: paired.length,
      preMean: mean(pre.map(r => r.pre_total as number)),
      postMean: mean(post.map(r => r.post_total as number)),
      meanGain: mean(paired.map(r => (r.post_total as number) - (r.pre_total as number))),
    };
  });
}

export function summarizeItems(results: StudentResult[], itemIds: string[]) {
  return itemIds.map(id => {
    const pre = results.filter(r => r.pre_taken && (r[`pre_${id}_correct`] === 0 || r[`pre_${id}_correct`] === 1));
    const post = results.filter(r => r.post_taken && (r[`post_${id}_correct`] === 0 || r[`post_${id}_correct`] === 1));
    const paired = results.filter(r => r.paired && (r[`pre_${id}_correct`] === 0 || r[`pre_${id}_correct`] === 1) && (r[`post_${id}_correct`] === 0 || r[`post_${id}_correct`] === 1));
    return {
      id, preCount: pre.length, postCount: post.length,
      preRate: pre.length ? pre.filter(r => r[`pre_${id}_correct`] === 1).length / pre.length : null,
      postRate: post.length ? post.filter(r => r[`post_${id}_correct`] === 1).length / post.length : null,
      preUnknownRate: pre.length ? pre.filter(r => r[`pre_${id}`] === "dont_know").length / pre.length : null,
      postUnknownRate: post.length ? post.filter(r => r[`post_${id}`] === "dont_know").length / post.length : null,
      pairedCount: paired.length,
      improved: paired.filter(r => r[`pre_${id}_correct`] === 0 && r[`post_${id}_correct`] === 1).length,
      regressed: paired.filter(r => r[`pre_${id}_correct`] === 1 && r[`post_${id}_correct`] === 0).length,
    };
  });
}

export function reasonRate(results: StudentResult[], itemId: string, reasonKey: string, phase: "pre" | "post") {
  const rows = results.filter(r => r[`${phase}_${itemId}_reason`] != null && (r[`${phase}_${itemId}_correct`] === 0 || r[`${phase}_${itemId}_correct`] === 1));
  return { count: rows.length, rate: rows.length ? rows.filter(r => r[`${phase}_${itemId}_correct`] === 1 && r[`${phase}_${itemId}_reason`] === reasonKey).length / rows.length : null };
}
