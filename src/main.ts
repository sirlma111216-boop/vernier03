/**
 * 등속 운동하는 물체의 운동 그래프 — 단계별 학습 컨트롤러.
 * 7개 단계(0~6)를 하나의 페이지에서 렌더링하고 상태를 관리한다.
 */
import "./styles.css";
import { el, clear, qs, fmt, escapeHtml } from "./ui/dom";
import { setupIllustrationSVG, predictionGraphSVG } from "./ui/illustration";
import { MotionCharts } from "./ui/charts";
import { MeasurementController, type MeasurementPhase } from "./ui/measurement";
import { buildReportHtml } from "./ui/report";
import { ITEMS, INSTRUMENT_ID, INSTRUMENT_VERSION, complete, type Answers, type Phase } from "./assessment/content";
import { firebaseConfigured, saveAssessment } from "./firebase";
import {
  createEmptyModel,
  type AppModel,
  type TrialData,
  type MeasurementSettings,
} from "./model";
import type { MotionSensorAdapter } from "./sensors/types";
import { PascoMotionAdapter } from "./sensors/pasco/PascoMotionAdapter";
import { DemoMotionAdapter, type DemoSpeedProfile } from "./sensors/demo/DemoMotionAdapter";
import { compareTrials } from "./sensors/motion/motionAnalysis";
import { describeMotionQuality } from "./sensors/motion/motionQuality";
import { buildSharePayload, isSharePayload, restoreTrials } from "./share/sharePayload";
import {
  CODE_PATTERN,
  SHARE_EXPIRY_DAYS,
  createShareSession,
  getShareSession,
  isNotConfiguredError,
  isNotFoundError,
  loadShareConfig,
  normalizeCode,
  recallIssuedCode,
  rememberIssuedCode,
} from "./share/shareClient";

/** Pseudo-step shown only in shared mode, right after the prediction step. */
const CODE_STEP = 7;
const ENTRY_STEP = 8;
const PRE_STEP = 9;
const POST_STEP = 10;
const POST_CHOICE_STEP = 11;

const STEP_TITLES: Record<number, string> = {
  0: "예상하기",
  1: "실험 준비",
  2: "센서 연결",
  3: "운동 측정",
  4: "자료 분석과 해석",
  5: "내 결론",
  6: "탐구 노트",
  [CODE_STEP]: "모둠 데이터 받기",
  [ENTRY_STEP]: "입장",
  [PRE_STEP]: "사전 검사",
  [POST_STEP]: "사후 검사",
  [POST_CHOICE_STEP]: "사후 검사 선택",
};

const OWN_SEQUENCE = [ENTRY_STEP, PRE_STEP, 0, 1, 2, 3, 4, 5, POST_CHOICE_STEP, POST_STEP, 6];
/**
 * Students who receive data still make their own prediction FIRST, then enter
 * the code, then analyse. Measurement steps are skipped entirely.
 */

function sequence(): number[] { return OWN_SEQUENCE.filter(step => !(step === PRE_STEP && skipPre) && !(step === POST_STEP && skipPost)); }

// ---- app state ----
const model: AppModel = createEmptyModel();
let adapter: MotionSensorAdapter | null = null;
// Keeps the most recent PASCO attempt so the teacher diagnostics panel can show
// discovered services / timeline / errors even when a connection FAILS.
let lastPascoAttempt: PascoMotionAdapter | null = null;
let isDemoAdapter = false;
let connected = false;
let charts: MotionCharts | null = null;
// Read-only charts that replay the measured trials on the analysis step (4).
let analysisCharts: MotionCharts | null = null;
let measurement: MeasurementController | null = null;
// Unsubscribe for the step-3 "keep the sensor alive" live stream. The stream is
// owned by the measurement step, not the recording controller, so the sensor
// never goes silent (and never idle-disconnects) between recordings.
let measureStreamOff: (() => void) | null = null;
let currentStep = ENTRY_STEP;
/** Furthest position reached WITHIN the current sequence (not a raw step id). */
let maxSeqIndex = 0;
let checklistDone = false;
let studentCode = "";
let classId = "";
const assessmentAnswers: Record<Phase, Answers> = { pre: {}, post: {} };
const submitted: Record<Phase, boolean> = { pre: false, post: false };
let skipPre = false;
let skipPost = false;

const appHost = qs("#app")!;
const stepperHost = qs("#stepper")!;

// ============================================================
// Stepper + navigation
// ============================================================
function canEnter(step: number): boolean {
  const i = sequence().indexOf(step);
  return i >= 0 && i <= maxSeqIndex;
}

function renderStepper(): void {
  clear(stepperHost);
  const seq = sequence();
  const currentIndex = seq.indexOf(currentStep);
  seq.forEach((step, i) => {
    const chip = el("button", {
      class: `step-chip ${step === currentStep ? "active" : ""} ${i < currentIndex ? "done" : ""}`,
      onclick: () => {
        if (canEnter(step)) goTo(step);
      },
    });
    chip.disabled = !canEnter(step) && step !== currentStep;
    chip.append(
      el("span", { class: "n", textContent: String(i) }),
      document.createTextNode(STEP_TITLES[step] ?? ""),
    );
    stepperHost.append(chip);
  });
}

/**
 * Switches route. Called when the student picks "measure myself" vs "receive a
 * code"; keeps the unlocked position consistent with the new sequence.
 */
function goTo(step: number): void {
  if (step === currentStep) return;
  if (!canEnter(step)) return;
  // Clean up charts/measurement when leaving the measurement step. Only here do
  // we stop the sensor stream — while on step 3 it stays alive so the sensor is
  // never disconnected between recordings.
  if (currentStep === 3 && step !== 3) {
    measurement?.abort();
    measureStreamOff?.();
    measureStreamOff = null;
    void adapter?.stopStreaming();
    charts?.destroy();
    charts = null;
  }
  if (currentStep === 4 && step !== 4) {
    analysisCharts?.destroy();
    analysisCharts = null;
  }
  currentStep = step;
  maxSeqIndex = Math.max(maxSeqIndex, sequence().indexOf(step));
  renderStepper();
  renderStep();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function unlockNext(): void {
  maxSeqIndex = Math.max(maxSeqIndex, sequence().indexOf(currentStep) + 1);
  renderStepper();
}

/** Step id that follows / precedes the current one within the active sequence. */
function stepAfter(step: number): number {
  const seq = sequence();
  const i = seq.indexOf(step);
  return seq[Math.min(i + 1, seq.length - 1)];
}

function stepBefore(step: number): number {
  const seq = sequence();
  const i = seq.indexOf(step);
  return seq[Math.max(i - 1, 0)];
}

function isLastStep(step: number): boolean {
  const seq = sequence();
  return seq.indexOf(step) === seq.length - 1;
}

function navRow(opts: { nextLabel?: string; nextEnabled?: boolean; onNext?: () => void } = {}): HTMLElement {
  const row = el("div", { class: "nav-row" });
  const prev = el("button", {
    class: "btn btn-neutral",
    textContent: "← 이전",
    onclick: () => goTo(stepBefore(currentStep)),
  });
  prev.style.visibility = sequence().indexOf(currentStep) === 0 ? "hidden" : "visible";
  row.append(prev);
  if (!isLastStep(currentStep)) {
    const next = el("button", {
      class: "btn btn-primary",
      textContent: opts.nextLabel ?? "다음 →",
      onclick: () => {
        // The button is only clickable when enabled, so navigation is always allowed here.
        if (next.disabled) return;
        opts.onNext?.();
        goTo(stepAfter(currentStep));
      },
    });
    next.disabled = opts.nextEnabled === false;
    row.append(next);
  } else {
    row.append(el("span"));
  }
  return row;
}

// ============================================================
// Step renderers
// ============================================================
function renderStep(): void {
  clear(appHost);
  switch (currentStep) {
    case ENTRY_STEP: return renderEntry();
    case PRE_STEP: return renderAssessment("pre");
    case POST_STEP: return renderAssessment("post");
    case POST_CHOICE_STEP: return renderPostChoice();
    case 0: return renderPredict();
    case 1: return renderPrepare();
    case 2: return renderConnect();
    case 3: return renderMeasure();
    case 4: return renderAnalyze();
    case 5: return renderFeedback();
    case 6: return renderReport();
    case CODE_STEP: return renderReceiveCode();
  }
}

/** Banner shown on every data step so received data is never mistaken for own. */
function provenanceBadge(): HTMLElement | null {
  if (model.dataSource !== "shared") return null;
  const from = model.sharedFrom ? `${model.sharedFrom}의 데이터` : "다른 모둠의 데이터";
  return el("div", {
    class: "notice shared-badge",
    html: `<b>${escapeHtml(from)}로 탐구 중</b> · 공유 코드 <b>${escapeHtml(model.shareCode ?? "")}</b> — 내가 직접 측정한 자료가 아닙니다.`,
  });
}

// ---- STEP 0: 예상하기 ----
function renderEntry(): void {
  const card = el("div", { class: "card" });
  card.append(el("h2", { textContent: "탐구에 입장하기" }));
  card.append(el("p", { class: "lead", textContent: "사전 검사는 선택할 수 있어요. 검사에 참여하려면 수업 코드와 익명 학생 코드를 입력하세요." }));
  const classroom = el("input", { value: classId, placeholder: "수업 코드" });
  const student = el("input", { value: studentCode, placeholder: "익명 학생 코드" });
  classroom.disabled = submitted.pre;
  student.disabled = submitted.pre;
  card.append(el("label", { class: "field", textContent: "수업 코드" }), classroom, el("label", { class: "field", textContent: "익명 학생 코드" }), student);
  card.append(el("div", { class: "notice info", textContent: firebaseConfigured ? "Firebase 기록 연결 준비됨" : "Firebase 미설정: 이 기기 전용 연습입니다. 다른 기기와 공유되지 않습니다." }));
  const message = el("p", { class: "notice warn" });
  message.hidden = true;
  const start = (withPre: boolean) => {
    classId = classroom.value.trim(); studentCode = student.value.trim();
    if (withPre && (!classId || !studentCode)) { message.textContent = "사전 검사에 참여하려면 수업 코드와 익명 학생 코드를 입력해 주세요."; message.hidden = false; return; }
    if (classId && studentCode) localStorage.setItem("motion-entry-v1", JSON.stringify({ classId, studentCode }));
    skipPre = !withPre;
    saveDraft(); unlockNext();
    if (withPre && submitted.pre) maxSeqIndex = Math.max(maxSeqIndex, sequence().indexOf(0));
    goTo(withPre && !submitted.pre ? PRE_STEP : 0);
  };
  const buttons = el("div", { class: "btn-row" });
  buttons.append(el("button", { class: "btn btn-primary", textContent: submitted.pre ? "검사 완료 · 실험하러 가기" : "사전 조사 하러 가기", onclick: () => start(true) }),
    el("button", { class: "btn btn-neutral", textContent: "바로 실험하러 가기", onclick: () => start(false) }));
  card.append(buttons, message); appHost.append(card);
}

function renderPostChoice(): void {
  const card = el("div", { class: "card" });
  card.append(el("h2", { textContent: "실험을 마쳤어요!" }), el("p", { class: "lead", textContent: "사후 조사에 참여하거나 바로 탐구 노트를 만들 수 있어요." }));
  const classroom = el("input", { value: classId, placeholder: "수업 코드" });
  const student = el("input", { value: studentCode, placeholder: "익명 학생 코드" });
  const message = el("p", { class: "notice warn" }); message.hidden = true;
  const buttons = el("div", { class: "btn-row" });
  buttons.append(el("button", { class: "btn btn-primary", textContent: submitted.post ? "사후 조사 완료 · 탐구 노트 보기" : "사후 조사 하러 가기", onclick: () => {
    classId = classroom.value.trim(); studentCode = student.value.trim();
    if (!classId || !studentCode) { message.textContent = "사후 조사에 참여하려면 수업 코드와 익명 학생 코드를 입력해 주세요."; message.hidden = false; return; }
    localStorage.setItem("motion-entry-v1", JSON.stringify({ classId, studentCode }));
    skipPost = false; saveDraft(); unlockNext();
    if (submitted.post) maxSeqIndex = Math.max(maxSeqIndex, sequence().indexOf(6));
    goTo(submitted.post ? 6 : POST_STEP);
  } }), el("button", { class: "btn btn-neutral", textContent: "바로 탐구 노트로 가기", onclick: () => { skipPost = true; saveDraft(); unlockNext(); goTo(6); } }));
  card.append(el("p", { textContent: "조사에 참여하려면 아래 코드를 입력하세요. 바로 탐구 노트로 갈 때는 필요하지 않아요." }),
    el("label", { class: "field", textContent: "수업 코드" }), classroom,
    el("label", { class: "field", textContent: "익명 학생 코드" }), student,
    buttons, message);
  appHost.append(card);
}

function renderAssessment(phase: Phase): void {
  const answers = assessmentAnswers[phase];
  let position = 0;
  const card = el("div", { class: "card" });
  card.append(el("h2", { textContent: `${phase === "pre" ? "사전" : "사후"} 검사 · 연구자 개발 초안 ${INSTRUMENT_VERSION}` }));
  card.append(el("p", { class: "lead", textContent: "한 방향 직선 운동입니다. 이동 거리는 출발 후 실제 이동한 거리입니다. 모르면 ‘잘 모르겠어요’를 고르세요. 검사 중에는 정답과 점수를 보여 주지 않습니다." }));
  const body = el("div"); const controls = el("div", { class: "btn-row" });
  const back = el("button", { class: "btn btn-neutral", textContent: "이전 문항" });
  const next = el("button", { class: "btn btn-primary", textContent: "다음 문항" });
  const status = el("div", { class: "notice info" });
  controls.append(back, next); card.append(body, status, controls); appHost.append(card);
  function draw() {
    const item = ITEMS[position]; body.replaceChildren();
    body.append(el("h3", { textContent: `${position + 1}/10 · ${item.prompt}` }));
    if (item.graph) body.append(el("div", { class: "subcard", html: `<svg viewBox="0 0 340 230" role="img" aria-label="시간 초, 이동 거리 cm. A는 0,20,40,60, B는 0,10,20,30. A 실선, B 점선"><path d="M40 15V190H315" fill="none" stroke="black"/><text x="260" y="215">시간 (초)</text><text x="2" y="14">이동 거리 (cm)</text><path d="M40 190L120 140L200 90L280 40" fill="none" stroke="#174d83" stroke-width="3"/><path d="M40 190L120 165L200 140L280 115" fill="none" stroke="#a04421" stroke-width="3" stroke-dasharray="7 5"/><text x="288" y="42">A</text><text x="288" y="118">B</text><text x="35" y="205">0</text><text x="115" y="205">1</text><text x="195" y="205">2</text><text x="275" y="205">3</text><text x="12" y="193">0</text><text x="7" y="143">20</text><text x="7" y="93">40</text><text x="7" y="43">60</text></svg>` }));
    if (item.table) body.append(el("table", { class: "data-table", html: `<tr><th>시간(초)</th>${item.table.time.map(n => `<td>${n}</td>`).join("")}</tr><tr><th>이동 거리(cm)</th>${item.table.distance.map(n => `<td>${n}</td>`).join("")}</tr>` }));
    body.append(radioChoices(`${phase}-${item.id}`, item.options.map((label, i) => ({ key: String(i + 1), label })), String(answers[item.id]?.choice ?? ""), v => { answers[item.id] = { ...answers[item.id], choice: Number(v) }; saveDraft(); draw(); }));
    if (item.reasons) { body.append(el("h4", { textContent: "까닭을 고르세요" })); body.append(radioChoices(`${phase}-${item.id}-reason`, item.reasons.map((label, i) => ({ key: String(i + 1), label })), String(answers[item.id]?.reason ?? ""), v => { answers[item.id] = { ...answers[item.id], reason: Number(v) }; saveDraft(); draw(); })); }
    back.disabled = position === 0; next.textContent = position === ITEMS.length - 1 ? "검사 제출" : "다음 문항";
    status.textContent = `응답 ${ITEMS.filter(x => answers[x.id]?.choice && (!x.reasons || answers[x.id]?.reason)).length}/10 · 미응답은 제출할 수 없습니다.`;
  }
  back.onclick = () => { position--; draw(); };
  next.onclick = async () => {
    if (position < ITEMS.length - 1) { position++; draw(); return; }
    if (!complete(answers)) { status.textContent = "아직 응답하지 않은 문항 또는 까닭이 있습니다. 이전 문항을 확인하세요."; return; }
    next.disabled = true;
    try {
      await saveAssessment({ instrumentId: INSTRUMENT_ID, version: INSTRUMENT_VERSION, phase, classId, studentCode, answers: structuredClone(answers), submittedAt: new Date().toISOString(), answerExposed: false, revision: 0 });
      submitted[phase] = true; saveDraft(); unlockNext(); goTo(stepAfter(currentStep));
    } catch (error) { status.textContent = `제출하지 못했습니다: ${(error as Error).message}`; next.disabled = false; }
  };
  draw();
}

function saveDraft(): void {
  try { localStorage.setItem("motion-assessment-v1", JSON.stringify({ assessmentAnswers, submitted, skipPre, skipPost })); } catch { /* storage unavailable */ }
}

function renderPredict(): void {
  const card = el("div", { class: "card" });
  card.append(
    el("h2", { textContent: "등속 운동의 그래프를 예상해 볼까요?" }),
    el("p", {
      class: "lead",
      textContent:
        "장난감 자동차가 일정한 속력으로 움직인다면, 같은 시간 동안 이동하는 거리는 어떻게 될까요? 실험 전에 먼저 예상해 보세요.",
    }),
  );

  // Q1 radio choices
  card.append(el("h3", { textContent: "예상 1. 등속 운동하는 자동차가 1초마다 이동하는 거리는 어떻게 될까요?" }));
  card.append(
    radioChoices("q1", [
      { key: "same", label: "매초 거의 같은 거리를 이동한다." },
      { key: "more", label: "시간이 지날수록 더 먼 거리를 이동한다." },
      { key: "less", label: "시간이 지날수록 더 짧은 거리를 이동한다." },
    ], model.predictions.q1, (v) => (model.predictions.q1 = v)),
  );

  // Q2 graph cards
  card.append(el("h3", { textContent: "예상 2. 시간–이동 거리 그래프는 어떤 모양에 가까울까요?" }));
  card.append(
    graphChoices([
      { key: "rising-straight", svg: "rising-straight", label: "오른쪽 위로 기울어진 직선" },
      { key: "curve-up", svg: "curve-up", label: "위로 굽은 곡선" },
      { key: "horizontal", svg: "horizontal", label: "수평선" },
    ], model.predictions.q2, (v) => (model.predictions.q2 = v)),
  );

  // Q3 graph cards
  card.append(el("h3", { textContent: "예상 3. 시간–속력 그래프는 어떤 모양에 가까울까요?" }));
  card.append(
    graphChoices([
      { key: "horizontal-positive", svg: "horizontal-positive", label: "0보다 큰 값에서 수평인 선" },
      { key: "rising", svg: "rising", label: "시간이 지날수록 높아지는 선" },
      { key: "falling", svg: "falling", label: "시간이 지날수록 낮아지는 선" },
    ], model.predictions.q3, (v) => (model.predictions.q3 = v)),
  );

  card.append(el("label", { class: "field", textContent: "그렇게 예상한 까닭을 써 보세요." }));
  const reason = el("textarea", { value: model.predictions.reason });
  reason.addEventListener("input", () => (model.predictions.reason = reason.value));
  card.append(reason);

  card.append(
    el("p", { class: "notice info", textContent: "정답은 실험을 마친 뒤에 스스로 확인하게 됩니다. 지금은 자유롭게 예상해 보세요." }),
  );

  // Firebase group sharing is not enabled until server membership checks exist.
  card.append(el("h3", { textContent: "이 실험을 어떻게 진행할까요?" }));
  const nav = navRow({ onNext: unlockNext });
  card.append(el("div", { class: "notice info", textContent: "현재는 직접 측정 또는 센서 없이 시연하는 기기 전용 탐구입니다. 모둠 공유는 Firebase 권한 설정 후 제공됩니다." }));
  card.append(nav);
  appHost.append(card);
}

// ---- CODE STEP: 모둠 데이터 받기 (shared mode only) ----
function renderReceiveCode(): void {
  const card = el("div", { class: "card" });
  card.append(
    el("h2", { textContent: "모둠원이 측정한 데이터를 받아요" }),
    el("p", {
      class: "lead",
      textContent:
        "측정한 친구가 알려 준 6자리 공유 코드를 입력하면, 그 모둠의 측정 자료를 그대로 불러와 분석할 수 있습니다.",
    }),
  );

  const badge = provenanceBadge();
  if (badge) card.append(badge);

  card.append(el("label", { class: "field", textContent: "공유 코드 (예: K7QF2M)" }));
  const input = el("input", {
    type: "text",
    value: model.shareCode ?? "",
    placeholder: "6자리 코드",
    style: "letter-spacing:.25em;text-transform:uppercase;font-size:20px;font-weight:700",
  });
  input.setAttribute("inputmode", "latin");
  input.setAttribute("autocapitalize", "characters");
  card.append(input);

  const btnRow = el("div", { class: "btn-row" });
  const loadBtn = el("button", { class: "btn btn-primary", textContent: "데이터 받기" });
  loadBtn.disabled = !CODE_PATTERN.test(normalizeCode(input.value));
  btnRow.append(loadBtn);
  card.append(btnRow);

  const out = el("div", { id: "receiveOut" });
  card.append(out);

  card.append(
    el("p", {
      class: "q-hint",
      textContent: `공유 코드는 발급 후 ${SHARE_EXPIRY_DAYS}일 동안 사용할 수 있습니다. 0/O, 1/I/L처럼 헷갈리는 문자는 코드에 쓰이지 않습니다.`,
    }),
  );

  const nav = navRow({ nextEnabled: model.trials.length >= (model.measurementSettings.enableSecondTrial ? 2 : 1), onNext: unlockNext });
  card.append(nav);
  appHost.append(card);

  input.addEventListener("input", () => {
    input.value = normalizeCode(input.value);
    loadBtn.disabled = !CODE_PATTERN.test(input.value);
  });

  loadBtn.addEventListener("click", async () => {
    const code = normalizeCode(input.value);
    if (!CODE_PATTERN.test(code)) return;
    loadBtn.disabled = true;
    loadBtn.textContent = "받는 중…";
    out.replaceChildren(el("div", { class: "notice info", textContent: "데이터를 불러오는 중입니다…" }));
    try {
      const raw = await getShareSession(code);
      if (!isSharePayload(raw)) {
        out.replaceChildren(
          el("div", { class: "notice warn", textContent: "이 코드의 자료는 이 실험(등속 운동 그래프)의 데이터가 아닙니다. 코드를 다시 확인해 주세요." }),
        );
        return;
      }
      const trials = restoreTrials(raw);
      if (trials.length === 0) {
        out.replaceChildren(
          el("div", { class: "notice warn", textContent: "받은 자료에 분석할 수 있는 측정값이 없습니다. 측정한 친구에게 다시 공유해 달라고 해 주세요." }),
        );
        return;
      }
      // Only now do we touch local state — a failed load never destroys data.
      model.trials = trials;
      model.comparison = trials.length === 2 ? compareTrials(trials[0].analysis, trials[1].analysis) : null;
      model.dataSource = "shared";
      model.shareCode = code;
      model.sharedFrom = raw.groupLabel ?? null;
      model.measurementSettings = { ...model.measurementSettings, ...raw.settings };
      unlockNext();
      renderStep();
    } catch (err) {
      if (isNotConfiguredError(err)) {
        out.replaceChildren(
          el("div", { class: "notice warn", textContent: "공유 서버가 아직 설정되지 않았습니다. 선생님께 알려 주세요. (지금까지 작성한 내용은 그대로 남아 있습니다.)" }),
        );
      } else if (isNotFoundError(err)) {
        out.replaceChildren(
          el("div", { class: "notice warn", textContent: `‘${code}’ 코드를 찾을 수 없습니다. 철자를 다시 확인하거나, 발급한 지 ${SHARE_EXPIRY_DAYS}일이 지나지 않았는지 확인해 주세요.` }),
        );
      } else {
        out.replaceChildren(
          el("div", { class: "notice warn", textContent: "데이터를 받지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요." }),
        );
      }
    } finally {
      loadBtn.disabled = !CODE_PATTERN.test(normalizeCode(input.value));
      loadBtn.textContent = "데이터 받기";
    }
  });

  if (model.trials.length > 0 && model.dataSource === "shared") {
    out.replaceChildren(
      el("div", {
        class: "notice ok-note",
        textContent: `데이터를 받았습니다 · 측정 ${model.trials.length}회, 표본 ${model.trials[0].samples.length}개. ‘다음’을 눌러 분석을 시작하세요.`,
      }),
    );
  }
}

// ---- STEP 1: 실험 준비 ----
function renderPrepare(): void {
  const card = el("div", { class: "card" });
  card.append(
    el("h2", { textContent: "초음파 운동 센서와 자동차를 준비해요" }),
    el("p", { class: "lead", textContent: "아래 그림처럼 장치를 준비하고, 안전 수칙과 측정 범위를 확인하세요." }),
  );

  card.append(el("div", { class: "subcard", html: setupIllustrationSVG() }));

  card.append(el("h3", { textContent: "준비물" }));
  const mats = [
    "PASCO 무선 운동 센서",
    "일정한 속력으로 움직이는 장난감 자동차 또는 카트",
    "평평한 이동 경로",
    "자 또는 표시 테이프 (선택)",
    "Chrome 또는 Edge가 실행되는 기기",
  ];
  const ul = el("ul");
  mats.forEach((m) => ul.append(el("li", { textContent: m })));
  card.append(ul);

  card.append(
    el("div", {
      class: "notice safety",
      html: "<b>안전</b> · 자동차의 이동 경로를 비우고, 센서 앞에 손이나 다른 물체를 넣지 마세요. 자동차가 책상에서 떨어지지 않도록 주의하세요.",
    }),
    el("div", {
      class: "notice info",
      textContent:
        "측정 범위 안내: 자동차는 센서에서 20 cm 이상 떨어진 곳에서 출발하고, 약 20 cm ~ 350 cm 범위 안에서 센서로부터 멀어지는 방향으로 움직이게 하세요.",
    }),
  );

  card.append(el("h3", { textContent: "준비 확인 체크리스트" }));
  const items = [
    "센서의 초음파 발신부가 자동차를 향하고 있다.",
    "자동차가 센서에서 20 cm 이상 떨어져 있다.",
    "자동차가 센서에서 멀어지는 방향으로 움직인다.",
    "자동차의 이동 경로에 장애물이 없다.",
    "센서와 자동차의 전원이 켜져 있다.",
  ];
  const checks = items.map(() => false);
  const list = el("div", { class: "checklist" });
  const nextBtnRef: { row?: HTMLElement } = {};
  function refreshChecklist() {
    checklistDone = checks.every(Boolean);
    const btn = nextBtnRef.row?.querySelector(".btn-primary") as HTMLButtonElement | null;
    if (btn) btn.disabled = !checklistDone;
  }
  items.forEach((text, i) => {
    const wrap = el("label", { class: "check-item" });
    const cb = el("input", { type: "checkbox" });
    cb.addEventListener("change", () => {
      checks[i] = cb.checked;
      wrap.classList.toggle("checked", cb.checked);
      refreshChecklist();
    });
    wrap.append(cb, el("span", { textContent: text }));
    list.append(wrap);
  });
  card.append(list);

  const nav = navRow({ nextEnabled: checklistDone, onNext: unlockNext });
  nextBtnRef.row = nav;
  card.append(nav);
  appHost.append(card);
  refreshChecklist();
}

// ---- STEP 2: 센서 연결 ----
let connState = "연결되지 않음";
function renderConnect(): void {
  const card = el("div", { class: "card" });
  card.append(
    el("h2", { textContent: "PASCO 무선 운동 센서를 연결해요" }),
    el("p", {
      class: "lead",
      textContent:
        "아래 버튼을 누르면 블루투스 기기 선택 창이 열립니다. 이름에 Motion 또는 센서의 6자리 식별번호가 표시된 PASCO 운동 센서를 선택하세요.",
    }),
  );

  // environment guards
  if (!PascoMotionAdapter.isSupported()) {
    card.append(el("div", { class: "notice warn", html: "<b>지원하지 않는 브라우저</b> · 이 브라우저는 Web Bluetooth를 지원하지 않습니다. Chrome 또는 Edge에서 열어 주세요. (센서 없이 시연하기는 사용할 수 있습니다.)" }));
  } else if (!PascoMotionAdapter.isSecureContext()) {
    card.append(el("div", { class: "notice warn", html: "<b>HTTPS 연결 필요</b> · 보안 연결(HTTPS)에서만 센서를 연결할 수 있습니다." }));
  }

  const pill = el("div", { class: "state-pill idle", id: "connPill" });
  pill.append(el("span", { class: "dot" }), el("span", { id: "connText", textContent: connState }));
  card.append(el("div", { style: "margin:8px 0 4px" }, [pill]));

  const btnRow = el("div", { class: "btn-row" });
  const connectBtn = el("button", { class: "btn btn-primary", textContent: "센서 연결하기" });
  const disconnectBtn = el("button", { class: "btn btn-ghost", textContent: "연결 해제" });
  const demoBtn = el("button", { class: "btn btn-neutral", textContent: "센서 없이 시연하기" });
  disconnectBtn.disabled = !connected;
  connectBtn.disabled = !PascoMotionAdapter.isSupported() || !PascoMotionAdapter.isSecureContext() || connected;
  btnRow.append(connectBtn, disconnectBtn, demoBtn);
  card.append(btnRow);

  // live cards
  const live = el("div", { class: "live-grid" });
  live.append(
    liveCard("센서로부터의 거리", "connDist", "—", "cm"),
    liveCard("현재 속력", "connSpeed", "—", "cm/s"),
    liveCard("센서 상태", "connStatus", connected ? "연결됨" : "대기 중", ""),
  );
  card.append(live);

  card.append(diagnosticsPanel());

  const nav = navRow({ nextEnabled: connected || isDemoAdapter, onNext: () => unlockNext() });
  card.append(nav);
  appHost.append(card);

  const setState = (s: string, kind: "idle" | "busy" | "ok" | "err") => {
    connState = s;
    const t = qs("#connText");
    const p = qs("#connPill");
    if (t) t.textContent = s;
    if (p) p.className = `state-pill ${kind}`;
  };

  connectBtn.addEventListener("click", async () => {
    connectBtn.disabled = true;
    demoBtn.disabled = true;
    const pasco = new PascoMotionAdapter();
    lastPascoAttempt = pasco;
    const off = pasco.onSample((raw) => {
      const d = qs("#connDist");
      const sp = qs("#connSpeed");
      if (d) d.textContent = fmt((raw.rawPositionM) * 100, 1);
      if (sp) sp.textContent = raw.rawVelocityMps !== null ? fmt(Math.abs(raw.rawVelocityMps * 100), 1) : "—";
    });
    try {
      setState("기기 선택 중", "busy");
      const info = await pasco.connect();
      if (!info.hasValidPosition) throw new Error("측정값 해석 오류");
      adapter = pasco;
      isDemoAdapter = false;
      connected = true;
      setState("연결 완료", "ok");
      const st = qs("#connStatus"); if (st) st.textContent = "연결 완료";
      disconnectBtn.disabled = false;
      // start a light live stream for the connection cards
      await pasco.startStreaming({ sampleRateHz: 10 });
      pasco.onDisconnect(() => {
        connected = false;
        setState("연결 끊김", "err");
      });
      unlockNext();
      enableNextButton(nav);
      refreshDiagnostics();
    } catch (err) {
      off();
      const msg = err instanceof Error ? err.message : String(err);
      const kind = msg.includes("취소") || msg.toLowerCase().includes("cancel") ? "idle" : "err";
      setState(msg.includes("해석") ? "측정값 해석 오류" : (kind === "idle" ? "연결되지 않음" : "연결 끊김"), kind === "idle" ? "idle" : "err");
      connectBtn.disabled = false;
      demoBtn.disabled = false;
      // Surface diagnostics immediately so the teacher can see what failed.
      const panel = qs<HTMLDetailsElement>("#diagPanel");
      if (panel) panel.open = true;
      refreshDiagnostics();
    }
  });

  disconnectBtn.addEventListener("click", async () => {
    await adapter?.disconnect();
    connected = false;
    isDemoAdapter = false;
    adapter = null;
    setState("연결 끊김", "idle");
    disconnectBtn.disabled = true;
    connectBtn.disabled = false;
    demoBtn.disabled = false;
  });

  demoBtn.addEventListener("click", async () => {
    // Release any live sensor connection so it doesn't keep streaming in the background.
    await adapter?.disconnect();
    const demo = new DemoMotionAdapter({ profile: "slow" });
    await demo.connect();
    adapter = demo;
    isDemoAdapter = true;
    connected = false; // demo is not a real "연결 완료"
    setState("센서 없이 시연 중", "busy");
    const st = qs("#connStatus"); if (st) st.textContent = "시연 모드";
    unlockNext();
    enableNextButton(nav);
  });
}

function enableNextButton(nav: HTMLElement): void {
  const btn = nav.querySelector(".btn-primary") as HTMLButtonElement | null;
  if (btn) btn.disabled = false;
}

// ---- STEP 3: 운동 측정 ----
function renderMeasure(): void {
  const card = el("div", { class: "card" });
  card.append(
    el("h2", { textContent: "자동차의 운동을 측정해요" }),
    el("p", { class: "lead", textContent: "‘측정 준비’를 누르면 3초 카운트다운 뒤 출발 위치를 확인하고, 자동차가 출발하면 자동으로 기록을 시작합니다." }),
  );

  if (isDemoAdapter) {
    card.append(el("div", { class: "notice demo", textContent: "센서 없이 시연 중 — 모든 결과에는 ‘시연’ 표시가 붙고, 실제 센서 자료로 저장되지 않습니다." }));
  }
  if (!adapter) {
    card.append(el("div", { class: "notice warn", textContent: "먼저 2단계에서 센서를 연결하거나 시연 모드를 선택해 주세요." }), navRow());
    appHost.append(card);
    return;
  }

  card.append(teacherSettingsPanel());

  // state pill + countdown
  const phasePill = el("div", { class: "state-pill idle" });
  phasePill.append(el("span", { class: "dot" }), el("span", { id: "phaseText", textContent: "대기 중" }));
  card.append(el("div", { style: "margin:8px 0", id: "phaseWrap" }, [phasePill]));
  const countdownEl = el("div", { class: "countdown", id: "countdown", style: "display:none" });
  card.append(countdownEl);

  // live stats
  const live = el("div", { class: "live-grid" });
  live.append(
    liveCard("경과 시간", "mElapsed", "0.0", "s", true),
    liveCard("처음 위치로부터 이동 거리", "mDist", "0.0", "cm", true),
    liveCard("현재 속력", "mSpeed", "0.0", "cm/s"),
    liveCard("현재 센서 거리", "mRaw", "—", "cm"),
  );
  card.append(live);

  // graphs
  const graphs = el("div", { class: "graphs" });
  const g1 = el("div", { class: "graph-box" });
  g1.append(el("h4", { textContent: "시간–이동 거리 그래프" }), wrapCanvas("distChart"));
  const g2 = el("div", { class: "graph-box" });
  g2.append(el("h4", { textContent: "시간–속력 그래프" }), wrapCanvas("speedChart"));
  graphs.append(g1, g2);
  card.append(graphs);

  // controls
  const ctl = el("div", { class: "btn-row" });
  const prepBtn = el("button", { class: "btn btn-primary", textContent: "측정 준비" });
  const stopBtn = el("button", { class: "btn btn-orange", textContent: "측정 중지" });
  const redoBtn = el("button", { class: "btn btn-ghost", textContent: "다시 측정" });
  const clearBtn = el("button", { class: "btn btn-neutral", textContent: "측정값 초기화" });
  stopBtn.disabled = true;
  ctl.append(prepBtn, stopBtn, redoBtn, clearBtn);
  card.append(ctl);

  const resultHost = el("div", { id: "measureResult" });
  card.append(resultHost);
  card.append(sharePanel());

  const nav = navRow({ nextEnabled: model.trials.length > 0, onNext: unlockNext });
  card.append(nav);
  appHost.append(card);
  refreshSharePanel();

  // init charts
  charts?.destroy();
  charts = new MotionCharts(qs<HTMLCanvasElement>("#distChart")!, qs<HTMLCanvasElement>("#speedChart")!);
  // redraw existing trials
  model.trials.forEach((t, i) => charts!.setTrial(i, t.label, t.samples));

  const settings = model.measurementSettings;

  // Keep a real sensor streaming for the whole step so it stays powered and
  // aimed (and never idle-disconnects) between recordings. The live "현재 센서
  // 거리" card updates continuously, proving the sensor is connected. The demo
  // adapter is driven per-recording by the controller instead.
  measureStreamOff?.();
  measureStreamOff = null;
  if (!isDemoAdapter && adapter.isConnected()) {
    adapter.startStreaming({ sampleRateHz: settings.sampleRateHz }).catch(() => {});
    measureStreamOff = adapter.onSample((raw) => {
      setText("mRaw", fmt(raw.rawPositionM * 100, 1));
    });
  }
  const setPhase = (phase: MeasurementPhase, message: string) => {
    const t = qs("#phaseText"); if (t) t.textContent = message;
    const wrap = qs("#phaseWrap .state-pill");
    if (wrap) {
      wrap.className = "state-pill " + (phase === "recording" || phase === "baseline" || phase === "waiting-motion" || phase === "countdown" ? "busy" : phase === "done" ? "ok" : phase === "error" ? "err" : "idle");
    }
    const cd = qs("#countdown"); if (cd && phase !== "countdown") cd.style.display = "none";
    if (phase === "done" || phase === "error" || phase === "idle") {
      prepBtn.disabled = false;
      stopBtn.disabled = true;
    }
  };

  const startMeasurement = () => {
    if (!adapter) return;
    // Deactivate any prior/in-flight controller first so an orphaned one can't
    // keep listening to the live stream and start a phantom recording.
    measurement?.dispose();
    // Prior trials keep their own dataset slots; the live stream gets the next one.
    const liveIndex = model.trials.length;
    charts!.resetLive();
    model.trials.forEach((t, i) => charts!.setTrial(i, t.label, t.samples));
    qs("#measureResult")!.replaceChildren();
    prepBtn.disabled = true;
    stopBtn.disabled = false;

    measurement = new MeasurementController(adapter, settings, {
      onPhase: setPhase,
      onCountdown: (n) => {
        const cd = qs("#countdown");
        if (cd) { cd.style.display = "block"; cd.textContent = String(n); }
      },
      onLiveSample: (s) => {
        charts!.pushLivePoint(liveIndex, s);
      },
      onLiveStats: (st) => {
        setText("mElapsed", fmt(st.elapsedS, 1));
        setText("mDist", fmt(st.movementCm, 1));
        setText("mSpeed", fmt(st.speedCmps, 1));
        setText("mRaw", fmt(st.rawPositionM * 100, 1));
      },
      onReverse: () => {
        qs("#measureResult")!.replaceChildren(
          el("div", { class: "notice warn", textContent: "운동 방향이 바뀌었습니다. 등속 직선 운동을 분석하려면 한 방향으로만 움직여 주세요." }),
        );
      },
      onError: (m) => {
        prepBtn.disabled = false;
        stopBtn.disabled = true;
        qs("#measureResult")!.replaceChildren(el("div", { class: "notice warn", textContent: m }));
      },
      onComplete: (partial) => {
        prepBtn.disabled = false;
        stopBtn.disabled = true;
        finalizeTrial(partial, settings);
      },
    }, isDemoAdapter);
    void measurement.start();
  };

  prepBtn.addEventListener("click", startMeasurement);
  stopBtn.addEventListener("click", () => { void measurement?.stop(); });
  redoBtn.addEventListener("click", startMeasurement);
  clearBtn.addEventListener("click", () => {
    model.trials = [];
    model.comparison = null;
    charts!.resetLive();
    qs("#measureResult")!.replaceChildren();
    ["mElapsed", "mDist", "mSpeed", "mRaw"].forEach((id) => setText(id, id === "mRaw" ? "—" : "0.0"));
    disableNext(nav);
  });
}

// ---- share panel (measurer uploads, gets a 6-character code) ----
function sharePanel(): HTMLElement {
  return el("div", { class: "subcard", id: "sharePanel" });
}

let uploading = false;

async function refreshSharePanel(): Promise<void> {
  const box = qs("#sharePanel");
  if (!box) return;

  const body = el("div");
  body.append(el("b", { textContent: "모둠원과 데이터 공유하기" }));

  if (model.trials.length === 0) {
    body.append(
      el("p", { class: "q-hint", style: "margin:6px 0 0", textContent: "측정을 마치면 6자리 공유 코드를 만들어 모둠원에게 전달할 수 있습니다." }),
    );
    box.replaceChildren(body);
    return;
  }

  // Sharing is an optional add-on: with no server configured we say so once and
  // never offer a button that can only fail.
  if (!(await loadShareConfig())) {
    body.append(
      el("p", { class: "q-hint", style: "margin:6px 0 0", textContent: "이 기기에서는 공유 기능을 사용할 수 없습니다(공유 서버 미설정). 측정과 분석은 그대로 진행할 수 있습니다." }),
    );
    box.replaceChildren(body);
    return;
  }

  body.append(
    el("p", {
      class: "q-hint",
      style: "margin:6px 0 8px",
      textContent: `측정 자료만 올라가고 이름·학교 같은 개인정보는 전송되지 않습니다. 코드는 ${SHARE_EXPIRY_DAYS}일 동안 쓸 수 있습니다.`,
    }),
  );

  const labelWrap = el("div");
  labelWrap.append(el("label", { class: "field", style: "margin-top:0", textContent: "모둠 표시 (선택 · 예: 3모둠)" }));
  const labelInput = el("input", { type: "text", value: model.groupLabel, placeholder: "3모둠" });
  labelInput.addEventListener("input", () => (model.groupLabel = labelInput.value));
  labelWrap.append(labelInput);
  body.append(labelWrap);

  const row = el("div", { class: "btn-row" });
  const shareBtn = el("button", {
    class: "btn btn-primary",
    textContent: model.shareCode ? "새 코드로 다시 공유하기" : "공유 코드 만들기",
  });
  row.append(shareBtn);
  body.append(row);

  const out = el("div", { id: "shareOut" });
  body.append(out);
  box.replaceChildren(body);

  // Show a code issued earlier (this session or a previous one).
  const remembered = model.shareCode ? null : recallIssuedCode();
  if (model.shareCode) renderIssuedCode(out, model.shareCode);
  else if (remembered) renderIssuedCode(out, remembered.code, true);

  shareBtn.addEventListener("click", async () => {
    if (uploading || model.trials.length === 0) return;
    uploading = true;
    shareBtn.disabled = true;
    shareBtn.textContent = "업로드 중…";
    try {
      const payload = buildSharePayload(model, model.groupLabel);
      const code = await createShareSession(payload);
      model.shareCode = code;
      rememberIssuedCode(code, model.groupLabel);
      renderIssuedCode(out, code);
    } catch (err) {
      // Never touch the measured data on failure — sharing is an add-on.
      const msg = isNotConfiguredError(err)
        ? "공유 서버가 아직 설정되지 않았습니다. 선생님께 알려 주세요. (측정 자료는 그대로 남아 있습니다.)"
        : "공유에 실패했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요. (측정 자료는 그대로 남아 있습니다.)";
      out.replaceChildren(el("div", { class: "notice warn", textContent: msg }));
    } finally {
      uploading = false;
      shareBtn.disabled = false;
      shareBtn.textContent = model.shareCode ? "새 코드로 다시 공유하기" : "공유 코드 만들기";
    }
  });
}

function renderIssuedCode(host: HTMLElement, code: string, fromStorage = false): void {
  const wrap = el("div", { class: "share-code-box" });
  wrap.append(
    el("div", { class: "share-code-label", textContent: fromStorage ? "지난번에 만든 공유 코드" : "공유 코드가 만들어졌습니다" }),
    el("div", { class: "share-code", textContent: code }),
    el("div", { class: "q-hint", textContent: `모둠원에게 이 코드를 알려 주세요. ${SHARE_EXPIRY_DAYS}일 동안 사용할 수 있습니다.` }),
  );
  const copyBtn = el("button", { class: "btn btn-ghost", textContent: "코드 복사" });
  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code);
      copyBtn.textContent = "복사됨 ✓";
      setTimeout(() => (copyBtn.textContent = "코드 복사"), 1500);
    } catch {
      // Clipboard is unavailable outside secure contexts.
      copyBtn.textContent = "코드를 길게 눌러 선택하세요";
    }
  });
  wrap.append(copyBtn);
  host.replaceChildren(wrap);
}

function finalizeTrial(partial: Omit<TrialData, "index" | "label">, settings: MeasurementSettings): void {
  const index = (model.trials.length === 0 ? 1 : 2) as 1 | 2;
  const trial: TrialData = { ...partial, index, label: `${index}차 측정` };
  if (model.trials.length >= 2) model.trials = [model.trials[0]]; // replace 2nd on redo
  model.trials.push(trial);
  charts?.resetLive();
  model.trials.forEach((t, i) => charts!.setTrial(i, t.label, t.samples));

  if (model.trials.length === 2) {
    model.comparison = compareTrials(model.trials[0].analysis, model.trials[1].analysis);
  }

  renderTrialResult(trial, settings);
  // New data invalidates any previously issued code — offer a fresh upload.
  model.shareCode = null;
  refreshSharePanel();
  if (model.trials.length >= (settings.enableSecondTrial ? 2 : 1)) {
    unlockNext();
    const nav = appHost.querySelector(".nav-row");
    if (nav) enableNextButton(nav as HTMLElement);
  }
}

function renderTrialResult(trial: TrialData, settings: MeasurementSettings): void {
  const host = qs("#measureResult")!;
  const verdict = describeMotionQuality(trial.analysis);
  const wrap = el("div");

  wrap.append(el("h3", { html: `${trial.label} 결과 ${trial.isDemo ? "<span class='tag demo'>시연</span>" : "<span class='tag'>실측</span>"}` }));

  // result chips
  const rl = el("div", { class: "result-list" });
  verdict.messages.forEach((m) =>
    rl.append(el("div", { class: `result-item ${verdict.level === "good" ? "quality-good" : verdict.level === "poor" ? "quality-poor" : ""}`, textContent: m })),
  );
  wrap.append(rl);

  // tables with hide/reveal
  wrap.append(buildTablesUI(trial));

  wrap.append(el("p", { class: "q-hint", textContent: `속력 자료 출처: ${trial.velocitySource === "sensor" ? "PASCO 센서 측정값" : "위치 자료로부터 계산한 값"}` }));

  // second trial offer
  if (model.trials.length === 1 && settings.enableSecondTrial) {
    const offer = el("div", { class: "subcard" });
    offer.append(el("b", { textContent: "다른 속력으로 한 번 더 측정해 볼까요?" }));
    const row = el("div", { class: "btn-row" });
    row.append(
      profileBtn("더 느린 운동 측정", "slow"),
      profileBtn("더 빠른 운동 측정", "fast"),
    );
    offer.append(row);
    wrap.append(offer);
  }

  host.replaceChildren(wrap);
}

function profileBtn(label: string, profile: DemoSpeedProfile): HTMLElement {
  return el("button", {
    class: "btn btn-ghost",
    textContent: label,
    onclick: async () => {
      // For demo mode, swap the demo speed profile. For real sensor, just re-measure.
      if (isDemoAdapter) {
        await adapter?.disconnect();
        const demo = new DemoMotionAdapter({ profile });
        await demo.connect();
        adapter = demo;
      }
      const prep = appHost.querySelector(".btn-primary") as HTMLButtonElement | null;
      prep?.click();
    },
  });
}

function buildTablesUI(trial: TrialData): HTMLElement {
  const box = el("div");
  let revealed = false;
  const tdTable = el("table", { class: "data-table hidden-values" });
  tdTable.innerHTML =
    `<caption>시간–이동 거리</caption><thead><tr><th>시간(s)</th><th>이동 거리(cm)</th></tr></thead><tbody>` +
    trial.timeDistanceTable.map((r) => `<tr><td>${r.timeS}</td><td class="calc">${fmt(r.distanceCm)}${r.interpolated ? " (보간)" : ""}</td></tr>`).join("") +
    `</tbody>`;
  const ivTable = el("table", { class: "data-table hidden-values" });
  ivTable.innerHTML =
    `<caption>구간 분석</caption><thead><tr><th>구간</th><th>구간 이동 거리(cm)</th><th>구간 평균 속력(cm/s)</th></tr></thead><tbody>` +
    trial.intervalTable.map((r) => `<tr><td>${r.label}</td><td class="calc">${fmt(r.intervalDistanceCm)}</td><td class="calc">${fmt(r.averageSpeedCmps)}</td></tr>`).join("") +
    `</tbody>`;

  const reveal = el("button", { class: "btn btn-ghost", textContent: "계산 결과 확인", style: "margin:10px 0" });
  reveal.addEventListener("click", () => {
    revealed = !revealed;
    tdTable.classList.toggle("hidden-values", !revealed);
    ivTable.classList.toggle("hidden-values", !revealed);
    reveal.textContent = revealed ? "계산 결과 숨기기" : "계산 결과 확인";
  });

  box.append(el("p", { class: "lead", style: "margin:14px 0 4px", textContent: "먼저 값을 예상하거나 직접 계산해 본 다음, 버튼을 눌러 계산 결과를 확인하세요." }), reveal);
  const tablesRow = el("div", { style: "display:flex;gap:16px;flex-wrap:wrap" });
  tablesRow.append(tdTable, ivTable);
  box.append(tablesRow);
  return box;
}

// ---- STEP 4: 자료 분석과 해석 ----
type AnalysisItem =
  { key: keyof AppModel["analysisAnswers"]; type: "choice"; q: string; options: string[] };

// A mix of quick single-choice observations (low writing load) and short essay
// questions for the reasoning/error-analysis parts. Choice answers are stored as
// the selected label text, so the report and AI payload need no special handling.
const ANALYSIS_ITEMS: AnalysisItem[] = [
  {
    key: "q1", type: "choice",
    q: "표에서 1초마다 이동한 거리를 비교하면 어떤가요?",
    options: [
      "매 구간 거의 같은 거리를 이동했다",
      "시간이 지날수록 점점 더 많이 이동했다",
      "시간이 지날수록 점점 더 적게 이동했다",
      "판단하기 어렵다",
    ],
  },
  {
    key: "q2", type: "choice",
    q: "시간–이동 거리 그래프는 어떤 모양인가요?",
    options: [
      "오른쪽 위로 곧게 뻗은 직선",
      "위로 점점 가팔라지는 곡선",
      "시간축과 나란한 수평선",
      "다른 모양 또는 뚜렷하지 않음",
    ],
  },
  {
    key: "q3", type: "choice",
    q: "시간–이동 거리 그래프의 기울기는 무엇을 나타낼까요?",
    options: ["물체의 속력", "물체의 위치", "걸린 시간", "물체의 무게"],
  },
  {
    key: "q4", type: "choice",
    q: "시간–속력 그래프는 어떤 모양인가요?",
    options: [
      "0보다 큰 값에서 거의 수평인 선",
      "시간이 지날수록 높아지는 선",
      "시간이 지날수록 낮아지는 선",
      "다른 모양 또는 뚜렷하지 않음",
    ],
  },
];

function renderAnalyze(): void {
  const card = el("div", { class: "card" });
  card.append(
    el("h2", { textContent: "그래프와 표를 분석해요" }),
    el("p", { class: "lead", textContent: "3단계에서 측정한 그래프를 보면서 아래 질문에 답해 보세요. 선택형은 보이는 대로 고르고, 서술형은 근거를 들어 짧게 써 보세요. 답은 자동으로 저장됩니다." }),
  );

  if (model.trials.length === 0) {
    card.append(
      el("div", {
        class: "notice warn",
        textContent:
          model.shareMode === "shared"
            ? "먼저 공유 코드를 입력해 모둠원의 데이터를 받아 주세요."
            : "먼저 3단계에서 운동을 측정해 주세요.",
      }),
      navRow(),
    );
    appHost.append(card);
    return;
  }

  const analyzeBadge = provenanceBadge();
  if (analyzeBadge) card.append(analyzeBadge);

  const t0 = model.trials[0];
  const interval = t0.intervalTable[0];
  if (interval) {
    const first = el("div", { class: "subcard" });
    first.append(el("h3", { textContent: "첫 구간의 평균 속력을 직접 확인해 보세요" }));
    first.append(el("p", { textContent: `${interval.label}의 이동 거리를 시간으로 나누면 몇 cm/s일까요?` }));
    const guess = el("input", { type: "number", placeholder: "cm/s", step: "any", style: "max-width:160px" });
    const reveal = el("button", { class: "btn btn-ghost", textContent: "계산표 확인" });
    const result = el("div");
    reveal.onclick = () => { if (guess.value.trim() === "") { result.textContent = "먼저 숫자를 입력해 보세요."; return; } result.replaceChildren(buildTablesUI(t0)); };
    first.append(guess, reveal, result); card.append(first);
  }

  // measured graphs replayed from step 3 (canvases filled after the card mounts)
  const shared = model.dataSource === "shared";
  const graphs = el("div", { class: "graphs" });
  const g1 = el("div", { class: "graph-box" });
  g1.append(el("h4", { textContent: shared ? "시간–이동 거리 그래프 (받은 자료)" : "시간–이동 거리 그래프" }), wrapCanvas("aDistChart"));
  const g2 = el("div", { class: "graph-box" });
  g2.append(el("h4", { textContent: shared ? "시간–속력 그래프 (받은 자료)" : "시간–속력 그래프" }), wrapCanvas("aSpeedChart"));
  graphs.append(g1, g2);
  card.append(graphs);

  ANALYSIS_ITEMS.forEach((item, i) => {
    card.append(el("label", { class: "field", textContent: `질문 ${i + 1}. ${item.q}` }));
    if (item.type === "choice") {
      card.append(
        radioChoices(
          `analysis-${item.key}`,
          item.options.map((o) => ({ key: o, label: o })),
          model.analysisAnswers[item.key] ?? "",
          (v) => (model.analysisAnswers[item.key] = v),
        ),
      );
    }
  });

  if (model.trials.length === 2) {
    card.append(el("label", { class: "field", textContent: "두 측정값의 실제 속력을 비교하면?" }));
    card.append(radioChoices("trial-comparison", ["2차가 더 빠름", "1차가 더 빠름", "뚜렷한 차이 없음", "판단 어려움"].map(x => ({ key: x, label: x })), model.analysisAnswers.comparison ?? "", v => model.analysisAnswers.comparison = v));
  }

  card.append(navRow({ onNext: unlockNext }));
  appHost.append(card);

  // Draw the measured trials onto the (now-mounted) analysis canvases.
  analysisCharts?.destroy();
  analysisCharts = new MotionCharts(qs<HTMLCanvasElement>("#aDistChart")!, qs<HTMLCanvasElement>("#aSpeedChart")!);
  model.trials.forEach((t, i) => analysisCharts!.setTrial(i, t.label, t.samples));
}

// ---- STEP 5: 내 결론 ----
function renderFeedback(): void {
  const card = el("div", { class: "card" });
  card.append(el("h2", { textContent: "측정값을 바탕으로 내 결론을 고르세요" }));
  card.append(el("p", { class: "lead", textContent: "예상과 실측 그래프를 비교하고 판단하세요. 실제 자료가 불충분해도 그대로 표시할 수 있습니다." }));
  if (model.trials.length === 0) { card.append(el("p", { textContent: "측정 자료를 먼저 확인하세요." }), navRow()); appHost.append(card); return; }
  card.append(el("label", { class: "field", textContent: "내 판단" }));
  card.append(radioChoices("conclusion", [
    { key: "거의 등속", label: "거의 등속 운동이다" },
    { key: "등속으로 보기 어려움", label: "등속으로 보기 어렵다" },
    { key: "자료 부족", label: "자료가 부족해 판단하기 어렵다" },
  ], model.studentConclusion, v => { model.studentConclusion = v; update(); }));
  card.append(el("label", { class: "field", textContent: "근거를 최대 두 개 고르세요" }));
  const evidence = ["같은 시간의 이동 거리", "거리 그래프의 기울기", "속력 그래프의 높이", "불규칙한 표본"];
  const choices = el("div", { class: "checklist" });
  const selected = new Set((model.analysisAnswers.q5 || "").split(" / ").filter(Boolean));
  evidence.forEach(label => { const row = el("label", { class: "check-item" }); const box = el("input", { type: "checkbox" }); box.checked = selected.has(label); box.onchange = () => { if (box.checked && selected.size >= 2) { box.checked = false; return; } box.checked ? selected.add(label) : selected.delete(label); model.analysisAnswers.q5 = [...selected].join(" / "); update(); }; row.append(box, el("span", { textContent: label })); choices.append(row); });
  card.append(choices);
  card.append(el("label", { class: "field", textContent: "오차 또는 재측정 이유" }));
  card.append(radioChoices("error", ["작은 측정 흔들림", "출발·정지 구간", "방향이 바뀜", "다시 측정 필요", "뚜렷한 문제 없음"].map(x => ({ key: x, label: x })), model.analysisAnswers.q6, v => { model.analysisAnswers.q6 = v; update(); }));
  card.append(el("label", { class: "field", textContent: "원하면 한 문장을 덧붙이세요 (선택)" }));
  const note = el("input", { value: model.optionalConclusionSentence ?? "", maxLength: 80 }); note.oninput = () => model.optionalConclusionSentence = note.value; card.append(note);
  const nav = navRow({ nextEnabled: false, onNext: unlockNext }); card.append(nav); appHost.append(card);
  function update() { const next = nav.querySelector(".btn-primary") as HTMLButtonElement | null; if (next) next.disabled = !(model.studentConclusion && selected.size > 0 && model.analysisAnswers.q6); }
  update();
}
// ---- STEP 6: 결론과 보고서 ----
function renderReport(): void {
  const card = el("div", { class: "card" });
  card.append(
    el("h2", { textContent: "나의 탐구 보고서를 완성해요" }),
    el("p", { class: "lead", textContent: "두 그래프를 이용해 결론을 쓰고, 보고서를 만들어 인쇄하거나 PDF로 저장하세요." }),
  );

  const reportBadge = provenanceBadge();
  if (reportBadge) card.append(reportBadge);

  card.append(el("div", { class: "subcard", html:
    "<b>핵심 개념</b><br>· 등속 운동: 같은 시간 동안 같은 거리<br>· 시간–이동 거리 그래프의 기울기: 속력<br>· 시간–속력 그래프의 높이: 속력<br>· 0 cm/s의 수평선은 정지, 양의 속력에서 수평선은 일정한 속력의 운동" }));

  // identity fields (local only)
  card.append(el("h3", { textContent: "보고서 정보 (이 기기에만 저장됩니다)" }));
  const idGrid = el("div", { style: "display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px" });
  idField(idGrid, "학교", "school");
  idField(idGrid, "학년", "grade");
  idField(idGrid, "반", "classNo");
  idField(idGrid, "번호", "studentNo");
  idField(idGrid, "이름", "studentName");
  idField(idGrid, "실험 날짜", "experimentDate", "date");
  card.append(idGrid);

  const btnRow = el("div", { class: "btn-row" });
  const makeBtn = el("button", { class: "btn btn-primary", textContent: "보고서 만들기" });
  const printBtn = el("button", { class: "btn btn-ghost", textContent: "인쇄하기" });
  printBtn.disabled = true;
  btnRow.append(makeBtn, printBtn);
  card.append(btnRow);
  card.append(el("div", { class: "notice info", html: "<b>PDF로 저장하는 방법</b> · ‘인쇄하기’를 누른 뒤 인쇄 대화상자에서 프린터 대신 ‘PDF로 저장’ 또는 ‘Microsoft Print to PDF’를 선택하세요." }));

  const preview = el("div", { id: "reportPreview", style: "margin-top:16px" });
  card.append(preview);

  makeBtn.addEventListener("click", async () => {
    makeBtn.disabled = true;
    makeBtn.textContent = "보고서 만드는 중…";
    try {
      const images = await renderChartImages();
      const html = buildReportHtml(model, images);
      qs("#report")!.innerHTML = html;
      // on-screen preview
      preview.innerHTML = `<div class="subcard" style="overflow:auto">${html}</div>`;
      printBtn.disabled = false;
      makeBtn.textContent = "보고서 다시 만들기";
    } catch (err) {
      preview.innerHTML = "";
      preview.append(el("div", { class: "notice warn", textContent: "보고서를 만들지 못했습니다. 다시 시도해 주세요." }));
      void err;
      makeBtn.textContent = "보고서 만들기";
    } finally {
      makeBtn.disabled = false;
    }
  });

  printBtn.addEventListener("click", () => {
    try { window.print(); } catch { alert("인쇄를 시작할 수 없습니다. 브라우저 메뉴에서 인쇄를 사용해 주세요."); }
  });

  card.append(navRow());
  appHost.append(card);
}

function idField(host: HTMLElement, label: string, key: keyof AppModel["identity"], type = "text"): void {
  const wrap = el("div");
  wrap.append(el("label", { class: "field", textContent: label, style: "margin-top:0" }));
  const input = el("input", { type, value: model.identity[key] });
  input.addEventListener("input", () => (model.identity[key] = input.value));
  wrap.append(input);
  host.append(wrap);
}

/** Render each trial onto offscreen charts and capture PNG data URLs. */
async function renderChartImages(): Promise<{ distance: string; speed: string }[]> {
  const images: { distance: string; speed: string }[] = [];
  for (const trial of model.trials) {
    const dist = document.createElement("canvas");
    const speed = document.createElement("canvas");
    dist.width = 520; dist.height = 320; speed.width = 520; speed.height = 320;
    const host = el("div", { style: "position:fixed;left:-9999px;top:0;width:520px" });
    host.append(dist, speed);
    document.body.append(host);
    // Fixed-size (non-responsive) so the captured PNG keeps the 520x320 aspect
    // ratio instead of stretching to the unbounded offscreen container height.
    const c = new MotionCharts(dist, speed, { responsive: false });
    c.setTrial(0, trial.label, trial.samples);
    // Chart.js renders synchronously (animation:false); a short tick is enough.
    await new Promise((r) => setTimeout(r, 40));
    images.push({ distance: dist.toDataURL("image/png"), speed: speed.toDataURL("image/png") });
    c.destroy();
    host.remove();
  }
  return images;
}

// ============================================================
// shared widgets
// ============================================================
function radioChoices(
  name: string,
  options: { key: string; label: string }[],
  selected: string,
  onChange: (v: string) => void,
): HTMLElement {
  const wrap = el("div", { class: "choices" });
  options.forEach((o) => {
    const label = el("label", { class: `choice ${selected === o.key ? "selected" : ""}` });
    const input = el("input", { type: "radio", name, value: o.key });
    input.checked = selected === o.key;
    input.addEventListener("change", () => {
      onChange(o.key);
      wrap.querySelectorAll(".choice").forEach((c) => c.classList.remove("selected"));
      label.classList.add("selected");
    });
    label.append(input, el("span", { textContent: o.label }));
    wrap.append(label);
  });
  return wrap;
}

function graphChoices(
  options: { key: string; svg: string; label: string }[],
  selected: string,
  onChange: (v: string) => void,
): HTMLElement {
  const wrap = el("div", { class: "graph-choices" });
  options.forEach((o) => {
    const div = el("div", { class: `graph-choice ${selected === o.key ? "selected" : ""}`, html: predictionGraphSVG(o.svg) });
    div.append(el("span", { textContent: o.label }));
    div.addEventListener("click", () => {
      onChange(o.key);
      wrap.querySelectorAll(".graph-choice").forEach((c) => c.classList.remove("selected"));
      div.classList.add("selected");
    });
    wrap.append(div);
  });
  return wrap;
}

function liveCard(k: string, id: string, v: string, u: string, accent = false): HTMLElement {
  const card = el("div", { class: `live-card ${accent ? "accent" : ""}` });
  card.append(
    el("div", { class: "k", textContent: k }),
    el("div", { class: "v", id, textContent: v }),
    u ? el("div", { class: "u", textContent: u }) : el("span"),
  );
  return card;
}

function wrapCanvas(id: string): HTMLElement {
  const wrap = el("div", { class: "graph-canvas-wrap" });
  wrap.append(el("canvas", { id }));
  return wrap;
}

function setText(id: string, text: string): void {
  const node = qs("#" + id);
  if (node) node.textContent = text;
}

function disableNext(nav: HTMLElement): void {
  const btn = nav.querySelector(".btn-primary") as HTMLButtonElement | null;
  if (btn) btn.disabled = true;
}

// ---- teacher settings panel (collapsed) ----
function teacherSettingsPanel(): HTMLElement {
  const s = model.measurementSettings;
  const det = el("details", { class: "diag" });
  det.append(el("summary", { textContent: "교사용 측정 설정" }));
  const body = el("div", { class: "diag-body" });

  const numField = (label: string, value: number, min: number, max: number, step: number, on: (n: number) => void) => {
    const w = el("div");
    w.append(el("label", { class: "field", textContent: label, style: "margin-top:8px" }));
    const inp = el("input", { type: "number", value: String(value), min: String(min), max: String(max), step: String(step) });
    inp.addEventListener("change", () => on(Number(inp.value)));
    w.append(inp);
    return w;
  };

  body.append(
    numField("측정 시간 (3–10초)", s.durationS, 3, 10, 1, (n) => (s.durationS = clampNum(n, 3, 10))),
    numField("자료 수집 간격 (Hz)", s.sampleRateHz, 2, 20, 1, (n) => (s.sampleRateHz = clampNum(n, 2, 20))),
    numField("운동 시작 판단 속력 (cm/s)", s.startThresholdCmps, 1, 20, 1, (n) => (s.startThresholdCmps = clampNum(n, 1, 20))),
  );

  const dirWrap = el("div");
  dirWrap.append(el("label", { class: "field", textContent: "운동 방향" }));
  const dirSel = el("select");
  [["away", "센서에서 멀어짐"], ["toward", "센서에 가까워짐"], ["auto", "자동 판단"]].forEach(([v, t]) => {
    const opt = el("option", { value: v, textContent: t });
    if (s.direction === v) opt.selected = true;
    dirSel.append(opt);
  });
  dirSel.addEventListener("change", () => (s.direction = dirSel.value as MeasurementSettings["direction"]));
  dirWrap.append(dirSel);

  const velWrap = el("div");
  velWrap.append(el("label", { class: "field", textContent: "속력 자료" }));
  const velSel = el("select");
  [["sensor", "PASCO 속도 자료 우선"], ["derived", "위치 자료로 계산"]].forEach(([v, t]) => {
    const opt = el("option", { value: v, textContent: t });
    if ((s.preferSensorVelocity ? "sensor" : "derived") === v) opt.selected = true;
    velSel.append(opt);
  });
  velSel.addEventListener("change", () => (s.preferSensorVelocity = velSel.value === "sensor"));
  velWrap.append(velSel);

  const cmpWrap = el("label", { class: "check-item", style: "margin-top:10px" });
  const cmpCb = el("input", { type: "checkbox" });
  cmpCb.checked = s.enableSecondTrial;
  cmpCb.addEventListener("change", () => (s.enableSecondTrial = cmpCb.checked));
  cmpWrap.append(cmpCb, el("span", { textContent: "두 번째 측정 비교 기능 사용" }));

  body.append(dirWrap, velWrap, cmpWrap);
  det.append(body);
  return det;
}

function clampNum(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

// ---- diagnostics panel ----
function diagnosticsPanel(): HTMLElement {
  const det = el("details", { class: "diag", id: "diagPanel" });
  det.append(el("summary", { textContent: "PASCO 운동 센서 연결 진단 (교사용)" }));
  const body = el("div", { class: "diag-body", id: "diagBody" });
  body.append(el("p", { class: "lead", textContent: "센서를 연결하거나 시연을 시작하면 진단 정보가 표시됩니다." }));
  det.append(body);
  det.addEventListener("toggle", () => { if (det.open) refreshDiagnostics(); });
  return det;
}

function refreshDiagnostics(): void {
  const body = qs("#diagBody");
  if (!body) return;
  // Use the live adapter if present, otherwise the most recent PASCO attempt so
  // a FAILED connection still shows its timeline / discovered services / error.
  const src = adapter ?? lastPascoAttempt;
  if (!src) return;
  const d = src.getDiagnostics();
  const pasco = src instanceof PascoMotionAdapter ? src : null;

  const grid = el("div", { class: "diag-grid" });
  const row = (k: string, v: string) => { grid.append(el("div", { class: "k", textContent: k }), el("div", { class: "v", textContent: v })); };
  row("기기 이름", d.deviceName ?? "—");
  row("센서 ID", d.parsedSensorId ?? "—");
  row("인터페이스 ID", d.interfaceId !== null ? String(d.interfaceId) : "—");
  row("연결 상태", d.connectionState);
  row("발견한 서비스", d.services.join(", ") || "—");
  row("발견한 특성 수", String(d.characteristics.length));
  row("측정 항목", d.measurementNames.join(", ") || "—");
  row("단위", d.units.join(", ") || "—");
  row("현재 위치(m)", d.currentRawPositionM !== null ? fmt(d.currentRawPositionM, 3) : "—");
  row("현재 속도 후보(m/s)", d.currentRawVelocityMps !== null ? fmt(d.currentRawVelocityMps, 3) : "—");
  row("속력 자료 출처", d.velocitySource === "sensor" ? "PASCO 센서 측정값" : d.velocitySource === "derived" ? "위치 자료로부터 계산한 값" : "—");
  row("시연 여부", d.isDemo ? "예 (센서 없이 시연 중)" : "아니오");
  row("마지막 오류", d.lastError ?? "—");

  const body2 = el("div");
  body2.append(grid);

  // Discovered characteristics with properties (helps locate the data service).
  if (d.characteristics.length) {
    body2.append(el("div", { class: "k", style: "margin-top:10px", textContent: "발견한 특성 (UUID · 속성)" }));
    body2.append(el("pre", {
      textContent: d.characteristics.map((c) => `${c.uuid}  [${c.properties.join(", ")}]`).join("\n"),
    }));
  }

  body2.append(el("div", { class: "k", style: "margin-top:10px", textContent: "최근 원시 패킷(hex)" }));
  body2.append(el("pre", { textContent: d.lastRawPacketHex ?? "—" }));

  // Latest packet per characteristic — reveals which char carries live data.
  const byChar = d.lastPacketByChar ?? {};
  if (Object.keys(byChar).length) {
    body2.append(el("div", { class: "k", style: "margin-top:10px", textContent: "특성별 최근 패킷(hex)" }));
    body2.append(el("pre", {
      textContent: Object.entries(byChar).map(([uuid, hex]) => `${uuid.slice(0, 13)} · ${hex}`).join("\n"),
    }));
  }

  // Connection timeline — the key evidence when a connection fails.
  if (d.timeline.length) {
    body2.append(el("div", { class: "k", style: "margin-top:10px", textContent: "연결 진행 기록" }));
    body2.append(el("pre", {
      textContent: d.timeline.map((t) => `+${(t.timeMs / 1000).toFixed(1)}s  ${t.message}`).join("\n"),
    }));
  }

  const btns = el("div", { class: "btn-row" });
  btns.append(
    el("button", { class: "btn btn-neutral", textContent: "진단 정보 복사", onclick: () => navigator.clipboard?.writeText(JSON.stringify(d, null, 2)) }),
    el("button", { class: "btn btn-neutral", textContent: "진단 정보 JSON 저장", onclick: () => downloadJson("pasco-motion-diagnostics.json", d) }),
  );
  if (pasco && !d.isDemo) {
    btns.append(
      el("button", { class: "btn btn-neutral", textContent: "원시 패킷 기록 시작", onclick: () => { pasco.startPacketLog(); } }),
      el("button", { class: "btn btn-neutral", textContent: "원시 패킷 기록 중지", onclick: () => { pasco.stopPacketLog(); refreshDiagnostics(); } }),
    );
  }
  btns.append(el("button", { class: "btn btn-neutral", textContent: "새로고침", onclick: () => refreshDiagnostics() }));
  body2.append(btns);

  body.replaceChildren(body2);
}

function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ============================================================
// boot
// ============================================================
try {
  const entry = JSON.parse(localStorage.getItem("motion-entry-v1") ?? "null") as { classId?: string; studentCode?: string } | null;
  classId = entry?.classId ?? ""; studentCode = entry?.studentCode ?? "";
  const draft = JSON.parse(localStorage.getItem("motion-assessment-v1") ?? "null") as { assessmentAnswers?: Record<Phase, Answers>; submitted?: Record<Phase, boolean>; skipPre?: boolean; skipPost?: boolean } | null;
  if (draft?.assessmentAnswers) { assessmentAnswers.pre = draft.assessmentAnswers.pre ?? {}; assessmentAnswers.post = draft.assessmentAnswers.post ?? {}; }
  if (draft?.submitted) { submitted.pre = draft.submitted.pre === true; submitted.post = draft.submitted.post === true; }
  skipPre = draft?.skipPre === true;
  skipPost = draft?.skipPost === true;
  if (studentCode || skipPre) maxSeqIndex = submitted.pre && !skipPre ? 2 : 1;
} catch { /* private browsing or invalid old draft */ }
renderStepper();
renderStep();
