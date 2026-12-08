import judgeStyles from "./judge.css?inline";
import { ITEMS } from "./assessment/content";

const style = document.createElement("style");
style.textContent = judgeStyles;
document.head.append(style);

const host = document.querySelector<HTMLElement>("#judge-app")!;
const stages = ["입장", "사전 검사", "예상", "준비", "센서 연결", "운동 측정", "그래프 분석", "탐구 결론", "사후 검사", "탐구 노트", "5개 반 통계"];
const tips = [
  "학생은 사전 조사를 하거나 바로 실험으로 갈 수 있습니다. 조사에 참여할 때만 수업 코드와 익명 학생 코드를 입력합니다.",
  "선택 가능한 사전 조사로 탐구 전 개념을 확인합니다. 전체는 10문항이며, 체험에서는 대표 문항 하나만 풀어 봅니다. 응답은 저장되지 않습니다.",
  "실험 전에 그래프 모양을 먼저 예상합니다. 예상을 남겨 두면 측정 결과와 비교할 수 있습니다.",
  "센서와 자동차의 위치, 측정 방향과 반복 측정 조건을 확인합니다.",
  "실제 수업에서는 PASCO 운동 센서를 연결합니다. 이 체험은 센서 없이 같은 흐름을 보여 줍니다.",
  "느린 운동과 빠른 운동을 차례로 측정합니다. 아래 그래프는 센서 실측값이 아닌 체험용 운동 모형입니다.",
  "시간–이동 거리 그래프의 기울기와 시간–속력 그래프의 높이를 비교해 속력을 해석합니다.",
  "학생은 측정 근거를 이용해 자신의 말로 결론을 씁니다. 이 체험의 문장은 입력 예시입니다.",
  "탐구 후 사후 조사에 참여하거나 바로 탐구 노트로 갈 수 있습니다. 조사에 참여하면 실제 앱이 문항별 응답을 Firebase에 기록합니다.",
  "탐구 노트에서는 예상, 측정, 해석, 결론을 한 번에 돌아보고 인쇄할 수 있습니다.",
  "아래는 현재 등록된 5개 반 자료의 집계입니다. 체험 중 입력한 내용은 여기에 합산되지 않습니다.",
];
const rows = [
  { name: "A반", students: 24, pre: 23, post: 23, paired: 22, preMean: 7.3, postMean: 9.0, gain: 1.7 },
  { name: "B반", students: 23, pre: 22, post: 21, paired: 21, preMean: 7.5, postMean: 9.0, gain: 1.5 },
  { name: "C반", students: 24, pre: 22, post: 22, paired: 20, preMean: 6.0, postMean: 7.6, gain: 1.4 },
  { name: "D반", students: 24, pre: 22, post: 21, paired: 20, preMean: 6.1, postMean: 7.5, gain: 1.3 },
  { name: "E반", students: 23, pre: 21, post: 18, paired: 17, preMean: 5.0, postMean: 5.6, gain: 0.2 },
];
let step = 0;
let maxReached = 0;
let preChoice = 0;
let postChoice = 0;
let prediction = 0;
let measured = false;

function graph(mode: "prediction" | "measurement") {
  const second = mode === "measurement";
  return `<svg class="chart" viewBox="0 0 560 270" role="img" aria-label="${second ? "느린 운동과 빠른 운동의 시간-이동 거리 그래프" : "그래프 모양 예상 도식"}">
    <line x1="52" y1="20" x2="52" y2="225"/><line x1="52" y1="225" x2="530" y2="225"/>
    <text x="8" y="22">거리</text><text x="488" y="258">시간</text>
    <path class="line slow" d="M52 225 L500 105"/><path class="line fast ${second || prediction === 2 ? "" : "muted"}" d="M52 225 L500 38"/>
    ${second ? '<text x="404" y="34">빠른 운동</text><text x="410" y="112">느린 운동</text>' : ""}
  </svg>`;
}
function quiz(phase: "pre" | "post") {
  const item = ITEMS[phase === "pre" ? 0 : 2];
  const selected = phase === "pre" ? preChoice : postChoice;
  return `<div class="question"><span class="badge">${phase === "pre" ? "사전" : "사후"} 검사 · 대표 문항</span><h3>${item.prompt}</h3>
    <div class="choices">${item.options.map((option, i) => `<button class="choice ${selected === i + 1 ? "selected" : ""}" data-choice="${i + 1}" type="button">${i + 1}. ${option}</button>`).join("")}</div>
    <p class="small">전체 검사에는 10문항과 일부 까닭 문항이 포함됩니다.</p></div>`;
}
function stats() {
  const total = (key: "students" | "pre" | "post" | "paired") => rows.reduce((sum, row) => sum + row[key], 0);
  return `<div class="stats-intro"><span class="badge">기록된 5개 반 자료</span><h3>탐구 결과를 한눈에</h3><p>사전·사후 평균은 각각 응시자 기준이며, 향상 점수는 두 검사를 모두 본 학생 기준입니다.</p></div>
    <div class="stat-grid"><div><strong>${total("students")}명</strong><span>학생</span></div><div><strong>${total("pre")}명</strong><span>사전 완료</span></div><div><strong>${total("post")}명</strong><span>사후 완료</span></div><div><strong>${total("paired")}명</strong><span>짝지은 학생</span></div><div><strong>6.4 → 7.8</strong><span>사전·사후 평균 / 10</span></div><div><strong>+1.3점</strong><span>짝지은 학생 평균 향상</span></div></div>
    <div class="table-wrap"><table><thead><tr><th>반</th><th>학생</th><th>사전</th><th>사후</th><th>짝지은 학생</th><th>사전 평균</th><th>사후 평균</th><th>평균 향상</th></tr></thead><tbody>${rows.map(row => `<tr><th>${row.name}</th><td>${row.students}</td><td>${row.pre}</td><td>${row.post}</td><td>${row.paired}</td><td>${row.preMean.toFixed(1)}</td><td>${row.postMean.toFixed(1)}</td><td>+${row.gain.toFixed(1)}</td></tr>`).join("")}</tbody></table></div>
    <p class="small">이 화면은 등록된 자료의 집계 스냅샷입니다. 최신 응답 확인과 문항별 분석은 교사 계정이 필요한 대시보드에서 제공합니다.</p>`;
}
function content() {
  switch (step) {
    case 0: return `<div class="hero-visual"><div class="orbit">◉</div><div><span class="badge">심사위원 전용 체험</span><h3>등속 운동을 직접 탐구해 보세요</h3><p>학생이 앱을 사용하는 순서대로 따라가며, 말풍선이 각 장면의 역할을 설명합니다. 약 3분이면 전체 흐름을 살펴볼 수 있습니다.</p><div class="tags"><span>로그인 없음</span><span>센서 없음</span><span>자료 저장 없음</span></div></div></div>`;
    case 1: return quiz("pre");
    case 2: return `<div class="split"><div><h3>어떤 그래프가 나올까요?</h3><p>자동차가 일정한 속력으로 움직이면 시간–이동 거리 그래프는 어떤 모양일까요?</p><div class="choices"><button class="choice ${prediction === 1 ? "selected" : ""}" data-predict="1">수평선</button><button class="choice ${prediction === 2 ? "selected" : ""}" data-predict="2">오른쪽 위로 곧은 직선</button><button class="choice ${prediction === 3 ? "selected" : ""}" data-predict="3">점점 가팔라지는 곡선</button></div></div>${graph("prediction")}</div>`;
    case 3: return `<div class="setup"><div class="sensor">◉<small>운동 센서</small></div><div class="track"><span class="car">🚗</span></div></div><h3>측정 조건 확인</h3><ul class="checks"><li>센서 앞에서 자동차가 한 방향으로 움직이도록 놓습니다.</li><li>시작 위치와 측정 방향을 일정하게 유지합니다.</li><li>느린 운동과 빠른 운동을 각각 기록합니다.</li></ul>`;
    case 4: return `<div class="connection"><div class="sensor large">◉</div><div><span class="badge">체험 모드</span><h3>센서 연결 장면</h3><p>실제 앱은 블루투스로 PASCO 센서를 찾고 실시간 거리값을 확인합니다. 심사위원 체험에서는 연결 과정을 건너뛰고 같은 학습 흐름을 진행합니다.</p><span class="ready">● 센서 없이 진행 가능</span></div></div>`;
    case 5: return `<div><div class="measure-head"><div><span class="badge">체험용 운동 모형</span><h3>느린 운동과 빠른 운동</h3></div><button class="action" id="run" type="button">${measured ? "다시 재생" : "측정 재생"}</button></div><div class="motion-lanes"><div><span>느린 자동차</span><span class="moving-car ${measured ? "move slow-car" : ""}">🚗</span></div><div><span>빠른 자동차</span><span class="moving-car ${measured ? "move fast-car" : ""}">🚙</span></div></div>${measured ? graph("measurement") : '<p class="small">‘측정 재생’을 눌러 두 자동차의 움직임과 그래프를 확인하세요.</p>'}</div>`;
    case 6: return `<div class="split"><div><span class="badge">자료 분석</span><h3>더 가파른 선이 더 빠릅니다</h3><p>같은 시간 동안 빠른 자동차가 더 먼 거리를 이동합니다. 따라서 시간–이동 거리 그래프의 기울기가 더 큽니다.</p><p>시간–속력 그래프에서는 등속 구간의 속력이 일정해 수평선으로 나타납니다.</p></div>${graph("measurement")}</div>`;
    case 7: return `<div class="conclusion"><span class="badge">내 결론</span><h3>측정 근거로 설명하기</h3><blockquote>“일정한 시간마다 이동한 거리가 거의 같았으므로 자동차는 거의 일정한 속력으로 움직였다. 더 빠른 자동차의 시간–이동 거리 그래프는 더 가파르다.”</blockquote><p class="small">실제 앱에서는 학생이 자신의 측정 결과를 바탕으로 직접 결론을 작성합니다.</p></div>`;
    case 8: return quiz("post");
    case 9: return `<div class="notebook"><span class="badge">탐구 노트</span><h3>한 번의 탐구가 한 장의 기록으로</h3><ol><li><strong>예상</strong> ${prediction === 2 ? "오른쪽 위로 곧은 직선" : prediction ? "선택한 그래프 모양" : "일정한 속력의 그래프 모양 예상"}</li><li><strong>측정</strong> 느린 운동과 빠른 운동 비교</li><li><strong>분석</strong> 거리 그래프의 기울기와 속력의 관계</li><li><strong>결론</strong> 측정 근거로 등속 운동 설명</li></ol><p>학생용 앱에서는 이 기록을 인쇄할 수 있습니다.</p></div>`;
    default: return stats();
  }
}
function render() {
  maxReached = Math.max(maxReached, step);
  host.innerHTML = `<header class="top"><a href="./index.html">← 학생 앱</a><span>등속 운동 탐구 · 심사위원 체험</span><a href="./teacher.html">교사 화면 ↗</a></header>
    <div class="shell"><div class="intro"><div><p class="overline">GUIDED EXPERIENCE</p><h1>시작부터 결과까지,<br>한 페이지에서 체험하세요.</h1></div><p>단계를 넘기며 학생의 탐구 흐름을 확인하세요.<br>말풍선이 각 장면을 안내합니다.</p></div>
    <div class="progress"><span>${String(step + 1).padStart(2, "0")} / ${stages.length}</span><div class="trackbar"><i style="width:${((step + 1) / stages.length) * 100}%"></i></div><span>${stages[step]}</span></div>
    <div class="stage"><aside class="rail" aria-label="체험 단계">${stages.map((name, i) => `<button type="button" class="rail-item ${i === step ? "active" : ""}" data-step="${i}" ${i > maxReached ? "disabled" : ""}><b>${String(i + 1).padStart(2, "0")}</b><span>${name}</span></button>`).join("")}</aside>
    <section class="scene" aria-live="polite"><div class="scene-top"><span class="step-label">STEP ${String(step + 1).padStart(2, "0")}</span><h2>${stages[step]}</h2></div><div class="bubble"><span class="bubble-icon" aria-hidden="true">✦</span><p>${tips[step]}</p></div><div class="scene-body">${content()}</div><nav class="nav"><button type="button" id="back" ${step === 0 ? "disabled" : ""}>← 이전</button><button type="button" id="next">${step === stages.length - 1 ? "처음부터 다시" : step === stages.length - 2 ? "5개 반 통계 보기 →" : "다음 단계 →"}</button></nav></section></div>
    <footer>이 체험의 측정 그래프는 이해를 돕는 모형이며 센서 실측 자료가 아닙니다. 검사 선택과 탐구 기록은 저장되지 않습니다.</footer></div>`;
  host.querySelector<HTMLButtonElement>("#back")?.addEventListener("click", () => { step--; render(); });
  host.querySelector<HTMLButtonElement>("#next")?.addEventListener("click", () => { step = step === stages.length - 1 ? 0 : step + 1; render(); window.scrollTo({ top: 0, behavior: "smooth" }); });
  host.querySelectorAll<HTMLButtonElement>("[data-step]").forEach(button => button.addEventListener("click", () => { step = Number(button.dataset.step); render(); }));
  host.querySelectorAll<HTMLButtonElement>("[data-choice]").forEach(button => button.addEventListener("click", () => { if (step === 1) preChoice = Number(button.dataset.choice); else postChoice = Number(button.dataset.choice); render(); }));
  host.querySelectorAll<HTMLButtonElement>("[data-predict]").forEach(button => button.addEventListener("click", () => { prediction = Number(button.dataset.predict); render(); }));
  host.querySelector<HTMLButtonElement>("#run")?.addEventListener("click", () => { measured = true; render(); });
}
render();
