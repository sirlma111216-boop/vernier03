/** Researcher-developed draft v1.0. Keep student copy in sync with the source DOCX. */
export const INSTRUMENT_ID = "motion-concept";
export const INSTRUMENT_VERSION = "v1.0";
export const UNKNOWN = "unknown";

export interface AssessmentItem {
  id: string;
  prompt: string;
  options: readonly [string, string, string, string];
  answer: 1 | 2 | 3;
  reasons?: readonly [string, string, string, string];
  reasonAnswer?: 1 | 2 | 3;
  table?: { time: readonly number[]; distance: readonly number[] };
  graph?: "M05";
}

export const ITEMS: readonly AssessmentItem[] = [
  { id: "M01", prompt: "한 방향으로 곧게 등속 운동하는 자동차는 같은 시간 동안 어떻게 움직이나요?", options: ["점점 더 긴 거리를 간다", "같은 거리를 간다", "점점 더 짧은 거리를 간다", "잘 모르겠어요"], answer: 2, reasons: ["속력이 일정해서", "시간이 지나면 이동 거리가 쌓여 속력도 커져서", "누적 이동 거리가 항상 같아서", "잘 모르겠어요"], reasonAnswer: 1 },
  { id: "M02", prompt: "출발한 뒤 계속 등속 운동하는 자동차의 시간–이동 거리 그래프는?", options: ["시간축과 나란한 수평선", "점점 가팔라지는 곡선", "오른쪽 위로 곧게 올라가는 직선", "잘 모르겠어요"], answer: 3 },
  { id: "M03", prompt: "속력 20 cm/s로 계속 움직이는 자동차의 시간–속력 그래프는?", options: ["20 cm/s 높이의 수평선", "0 cm/s 높이의 수평선", "시간이 지날수록 올라가는 직선", "잘 모르겠어요"], answer: 1, reasons: ["시간이 지날수록 이동 거리가 쌓여서", "그래프가 수평이면 언제나 정지해 있어서", "시간이 지나도 속력 값이 같아서", "잘 모르겠어요"], reasonAnswer: 3 },
  { id: "M04", prompt: "시간–이동 거리 그래프의 기울기가 나타내는 것은?", options: ["출발점에서 온 총거리", "이동에 걸린 전체 시간", "물체의 속력", "잘 모르겠어요"], answer: 3 },
  { id: "M05", prompt: "아래는 같은 축에 그린 두 자동차의 시간–이동 거리 그래프예요. 더 빠른 자동차는?", options: ["A", "B", "두 자동차가 같다", "잘 모르겠어요"], answer: 1, graph: "M05" },
  { id: "M06", prompt: "자동차가 아래 표처럼 한 방향으로 움직였어요. 0~3초 동안의 평균 속력은?", options: ["45 cm/s", "15 cm/s", "3 cm/s", "잘 모르겠어요"], answer: 2, table: { time: [0, 1, 2, 3], distance: [0, 15, 30, 45] } },
  { id: "M07", prompt: "자동차가 센서 쪽으로 일정한 속력으로 다가와요. 센서와 자동차 사이의 거리가 줄어들면, 자동차의 속력은?", options: ["점점 작아진다", "일정하다", "0이 된다", "잘 모르겠어요"], answer: 2, reasons: ["센서와의 거리가 줄면 속력도 줄어서", "같은 시간마다 센서와의 거리가 같은 만큼 줄어서", "센서에 가까워지면 자동차가 멈춰서", "잘 모르겠어요"], reasonAnswer: 2 },
  { id: "M08", prompt: "매 1초 동안 이동한 거리가 20, 21, 19, 20 cm였어요. 작은 측정 흔들림이 있을 때 가장 알맞은 판단은?", options: ["값이 하나라도 다르면 반드시 등속 운동이 아니다", "평균만 알면 어떤 운동인지 항상 확정할 수 있다", "거의 등속 운동인지 그래프와 반복 측정도 함께 살펴본다", "잘 모르겠어요"], answer: 3 },
  { id: "M09", prompt: "시간–속력 그래프가 0 cm/s에서 수평으로 이어져요. 그 구간에서 자동차는?", options: ["멈춰 있다", "일정한 속력으로 이동한다", "점점 빨라진다", "잘 모르겠어요"], answer: 1 },
  { id: "M10", prompt: "다른 자동차의 이동 기록입니다. 각 1초 구간의 평균 속력은 어떻게 되나요?", options: ["일정하다", "점점 작아진다", "점점 커진다", "잘 모르겠어요"], answer: 3, table: { time: [0, 1, 2, 3], distance: [0, 10, 30, 60] } },
];

export type Phase = "pre" | "post";
export interface Answer { choice: number; reason?: number }
export type Answers = Record<string, Answer>;
export function complete(answers: Answers): boolean {
  return ITEMS.every(item => Number.isInteger(answers[item.id]?.choice) && answers[item.id].choice >= 1 && answers[item.id].choice <= 4 && (!item.reasons || (Number.isInteger(answers[item.id]?.reason) && answers[item.id].reason! >= 1 && answers[item.id].reason! <= 4)));
}
export function score(answers: Answers): { total: number | null; reason: number | null } {
  const total = ITEMS.every(item => answers[item.id]?.choice) ? ITEMS.reduce((n, item) => n + Number(answers[item.id].choice === item.answer), 0) : null;
  const reasonItems = ITEMS.filter(item => item.reasons);
  const reason = reasonItems.every(item => answers[item.id]?.choice && answers[item.id]?.reason) ? reasonItems.reduce((n, item) => n + Number(answers[item.id].choice === item.answer && answers[item.id].reason === item.reasonAnswer), 0) : null;
  return { total, reason };
}
