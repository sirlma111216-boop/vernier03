import "./teacher.css";
import { initializeApp, getApps } from "firebase/app";
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, type User } from "firebase/auth";
import { collection, documentId, getDocs, getFirestore, limit, orderBy, query, startAfter, type DocumentData, type QueryDocumentSnapshot } from "firebase/firestore";
import { el, clear, fmt } from "./ui/dom";
import { summarizeClasses, summarizeItems, reasonRate, type ClassInfo, type StudentResult } from "./teacherData";

const host = document.querySelector<HTMLElement>("#teacher-app")!;
const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};
const configured = Object.values(config).every(Boolean);
const app = configured ? getApps()[0] ?? initializeApp(config) : null;
const auth = app ? getAuth(app) : null;
const db = app ? getFirestore(app) : null;
const teacherEmail = "sirlma111216@gmail.com";
const collections = ["motion_dataset_meta", "motion_instruments", "motion_classes", "motion_students", "motion_test_sessions", "motion_responses", "motion_student_results", "motion_missingness"] as const;
const collectionNames = ["자료 정보", "검사 문항", "반 정보", "학생", "검사 회차", "문항 응답", "학생 결과", "미응답"];
let classes: ClassInfo[] = [];
let results: StudentResult[] = [];
let instrument: { items?: { item_id: string; prompt: string; reason_key?: string | null }[] } = {};
let meta: { title?: string; method?: string } = {};
let currentClass = "all";
let currentGroup = "all";
let missingness: { class_code: string; student_key: string; missing_reason: string }[] = [];
let activeUser: User | null = null;
let rawCursor: QueryDocumentSnapshot<DocumentData> | null = null;
let rawCollection: string = collections[0];

function header() {
  const bar = el("header", { class: "teacher-header" });
  const title = el("div");
  title.append(el("a", { href: "./index.html", class: "back", textContent: "← 학생 화면" }), el("h1", { textContent: "등속 운동 · 교사 대시보드" }));
  bar.append(title);
  if (activeUser && auth) bar.append(el("button", { class: "teacher-button secondary", textContent: "로그아웃", onclick: () => void signOut(auth) }));
  return bar;
}
function notice(message: string) {
  clear(host); host.append(header(), el("section", { class: "teacher-panel", textContent: message }));
}
function login() {
  clear(host); host.append(header());
  const panel = el("section", { class: "teacher-panel login-panel" });
  panel.append(el("h2", { textContent: "교사 로그인" }), el("p", { textContent: "등록된 교사 Google 계정으로 로그인하면 검사 결과를 볼 수 있습니다." }));
  if (activeUser?.email && !validTeacher(activeUser)) panel.append(el("p", { class: "teacher-error", textContent: `${activeUser.email} 계정에는 읽기 권한이 없습니다. 등록된 교사 계정을 선택해 주세요.` }));
  const button = el("button", { class: "teacher-button", textContent: "Google 계정으로 로그인", onclick: async () => {
    if (!auth) return;
    button.disabled = true;
    try { const provider = new GoogleAuthProvider(); provider.setCustomParameters({ prompt: "select_account" }); await signInWithPopup(auth, provider); }
    catch (error) { message.textContent = `로그인하지 못했습니다: ${error instanceof Error ? error.message : String(error)}`; }
    finally { button.disabled = false; }
  } });
  const message = el("p", { class: "teacher-error", role: "alert" });
  panel.append(button, message); host.append(panel);
}
const validTeacher = (user: User | null) => user?.email === teacherEmail && user.emailVerified && user.providerData.some(p => p.providerId === "google.com");
function numberCell(value: number | null, suffix = "") { return value === null ? "—" : `${fmt(value, 1)}${suffix}`; }
function pct(value: number | null) { return value === null ? "—" : `${Math.round(value * 100)}%`; }
function filteredResults() { return results.filter(r => (currentClass === "all" || r.class_code === currentClass) && (currentGroup === "all" || r.group_code === currentGroup)); }

function renderOverview() {
  rawCursor = null;
  clear(host); host.append(header());
  const subtitle = el("p", { class: "teacher-subtitle", textContent: meta.title ?? "5개 반 검사 결과" });
  host.append(subtitle);
  const controls = el("div", { class: "teacher-controls" });
  const select = el("select");
  select.setAttribute("aria-label", "반 선택");
  select.append(el("option", { value: "all", textContent: "전체 반" }));
  for (const c of classes) select.append(el("option", { value: c.class_code, textContent: c.display_name }));
  select.value = currentClass;
  select.addEventListener("change", () => { currentClass = select.value; currentGroup = "all"; renderOverview(); });
  const groupSelect = el("select");
  groupSelect.setAttribute("aria-label", "모둠 선택");
  groupSelect.append(el("option", { value: "all", textContent: "전체 모둠" }));
  const groups = currentClass === "all" ? [] : [...new Set(results.filter(r => r.class_code === currentClass).map(r => r.group_code).filter((v): v is string => !!v))].sort();
  groups.forEach(group => groupSelect.append(el("option", { value: group, textContent: group })));
  groupSelect.disabled = currentClass === "all";
  groupSelect.value = currentGroup;
  groupSelect.addEventListener("change", () => { currentGroup = groupSelect.value; renderOverview(); });
  controls.append(select, groupSelect, el("button", { class: "teacher-button secondary", textContent: "새로고침", onclick: () => void loadDashboard() }));
  host.append(controls);
  const rows = filteredResults();
  const summaries = summarizeClasses(currentClass === "all" ? classes : classes.filter(c => c.class_code === currentClass), rows);
  const pre = rows.filter(r => r.pre_taken && typeof r.pre_total === "number");
  const post = rows.filter(r => r.post_taken && typeof r.post_total === "number");
  const paired = rows.filter(r => r.paired && typeof r.pre_total === "number" && typeof r.post_total === "number");
  const selectedKeys = new Set(rows.map(r => r.student_key));
  const missingRecords = missingness.filter(m => selectedKeys.has(m.student_key));
  const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  const metrics = [
    ["학생", `${rows.length}명`], ["사전 완료", `${pre.length}명`], ["사후 완료", `${post.length}명`],
    ["짝지은 학생", `${paired.length}명`], ["짝 분석 제외", `${rows.length - paired.length}명`], ["누락 기록", `${missingRecords.length}건`],
    ["사전 평균", numberCell(mean(pre.map(r => r.pre_total as number)), " / 10")],
    ["사후 평균", numberCell(mean(post.map(r => r.post_total as number)), " / 10")],
    ["짝지은 학생 평균 향상", numberCell(mean(paired.map(r => (r.post_total as number) - (r.pre_total as number))), "점")],
  ];
  const cards = el("section", { class: "metric-grid" });
  cards.setAttribute("aria-label", "전체 요약");
  for (const [label, value] of metrics) cards.append(el("div", { class: "metric-card" }, [el("span", { textContent: label }), el("strong", { textContent: value })]));
  host.append(cards);
  host.append(el("p", { class: "teacher-help", textContent: `범위: ${currentClass === "all" ? "전체 반" : currentClass} · ${currentGroup === "all" ? "전체 모둠" : currentGroup}. 짝 분석 제외는 사전·사후 점수가 모두 있는 짝이 없는 학생 수입니다. 누락 기록은 문항 또는 검사 회차의 누락 건수입니다.` }));

  const classPanel = section("반별 결과", "사전·사후 평균은 각 검사 응시자 기준, 향상 점수는 두 검사를 모두 본 학생 기준입니다.");
  const classTable = table(["반", "학생", "사전", "사후", "짝지은 학생", "사전 평균", "사후 평균", "평균 향상"], summaries.map(s => [s.name, String(s.students), String(s.preCount), String(s.postCount), String(s.pairedCount), numberCell(s.preMean), numberCell(s.postMean), numberCell(s.meanGain)]));
  classPanel.append(classTable); host.append(classPanel);

  const itemPanel = section("문항별 정답률", "각 막대는 해당 검사에 실제 응답한 학생 중 정답 비율입니다.");
  const itemStats = summarizeItems(rows, (instrument.items ?? []).map(i => i.item_id));
  for (const item of itemStats) {
    const definition = instrument.items?.find(i => i.item_id === item.id);
    const prompt = definition?.prompt ?? item.id;
    const block = el("div", { class: "item-row" });
    block.append(el("div", { class: "item-title", textContent: `${item.id} · ${prompt}` }));
    for (const [phase, rate, count] of [["사전", item.preRate, item.preCount], ["사후", item.postRate, item.postCount]] as const) {
      const line = el("div", { class: "bar-row" });
      const track = el("div", { class: "bar-track" });
      const fill = el("div", { class: phase === "사전" ? "bar-fill pre" : "bar-fill post" });
      fill.style.width = `${Math.round((rate ?? 0) * 100)}%`; track.append(fill);
      line.append(el("span", { textContent: phase }), track, el("strong", { textContent: `${pct(rate)} (${count}명)` }));
      block.append(line);
    }
    block.append(el("p", { class: "item-detail", textContent: `모름: 사전 ${pct(item.preUnknownRate)} · 사후 ${pct(item.postUnknownRate)}  |  정오 전이(짝 ${item.pairedCount}명): 오답→정답 ${item.improved}명, 정답→오답 ${item.regressed}명` }));
    if (definition?.reason_key) {
      const preReason = reasonRate(rows, item.id, definition.reason_key, "pre");
      const postReason = reasonRate(rows, item.id, definition.reason_key, "post");
      block.append(el("p", { class: "item-detail", textContent: `답·까닭 모두 정답: 사전 ${pct(preReason.rate)} (${preReason.count}명 응답) · 사후 ${pct(postReason.rate)} (${postReason.count}명 응답)` }));
    }
    itemPanel.append(block);
  }
  host.append(itemPanel);

  const studentPanel = section("학생별 결과", "학생 코드는 자료 내 식별 코드입니다.");
  const studentRows = [...rows].sort((a,b) => a.student_key.localeCompare(b.student_key)).map(r => [r.class_code, r.participant_code, r.group_code ?? "—", r.pre_taken ? numberCell(r.pre_total ?? null) : "미응시", r.post_taken ? numberCell(r.post_total ?? null) : "미응시", r.paired && typeof r.pre_total === "number" && typeof r.post_total === "number" ? numberCell(r.post_total - r.pre_total) : "—", numberCell(r.pre_two_tier ?? null), numberCell(r.post_two_tier ?? null)]);
  studentPanel.append(table(["반", "학생 코드", "모둠", "사전 / 10", "사후 / 10", "변화", "사전 까닭 / 3", "사후 까닭 / 3"], studentRows));
  host.append(studentPanel);

  const rawPanel = section("원자료 열람", "컬렉션을 선택해 문서를 50건씩 확인할 수 있습니다.");
  const rawSelect = el("select");
  rawSelect.setAttribute("aria-label", "원자료 종류");
  collections.forEach((name, i) => rawSelect.append(el("option", { value: name, textContent: collectionNames[i] })));
  rawSelect.value = rawCollection;
  rawSelect.addEventListener("change", () => { rawCollection = rawSelect.value; rawCursor = null; void loadRaw(rawOutput, more); });
  const more = el("button", { class: "teacher-button secondary", textContent: "다음 50건" });
  const rawOutput = el("div", { class: "raw-output" });
  more.onclick = () => void loadRaw(rawOutput, more, true);
  rawPanel.append(rawSelect, rawOutput, more); host.append(rawPanel);
  void loadRaw(rawOutput, more);

  if (meta.method) {
    const details = el("details", { class: "teacher-panel" });
    details.append(el("summary", { textContent: "자료 생성 경위" }), el("p", { textContent: meta.method }));
    host.append(details);
  }
}
function section(title: string, description: string) {
  return el("section", { class: "teacher-panel" }, [el("h2", { textContent: title }), el("p", { class: "teacher-help", textContent: description })]);
}
function table(headings: string[], rows: string[][]) {
  const wrap = el("div", { class: "table-scroll" });
  const node = el("table");
  node.append(el("thead", {}, [el("tr", {}, headings.map(h => el("th", { textContent: h })))]));
  node.append(el("tbody", {}, rows.map(row => el("tr", {}, row.map(value => el("td", { textContent: value }))))));
  wrap.append(node); return wrap;
}
async function loadRaw(output: HTMLElement, more: HTMLButtonElement, append = false) {
  if (!db) return;
  more.disabled = true;
  if (!append) clear(output);
  const selected = rawCollection;
  try {
    const base = [orderBy(documentId()), limit(50)];
    const q = rawCursor ? query(collection(db, selected), ...base, startAfter(rawCursor)) : query(collection(db, selected), ...base);
    const snapshot = await getDocs(q);
    if (selected !== rawCollection) return;
    snapshot.docs.forEach(doc => {
      const details = el("details", { class: "raw-record" });
      details.append(el("summary", { textContent: doc.id }), el("pre", { textContent: JSON.stringify(doc.data(), null, 2) }));
      output.append(details);
    });
    if (snapshot.empty && !append) output.append(el("p", { textContent: "문서가 없습니다." }));
    rawCursor = snapshot.docs[snapshot.docs.length - 1] ?? null;
    more.hidden = snapshot.size < 50;
  } catch (error) { output.append(el("p", { class: "teacher-error", textContent: `원자료를 읽지 못했습니다: ${error instanceof Error ? error.message : String(error)}` })); }
  finally { more.disabled = false; }
}
async function loadDashboard() {
  if (!db) return;
  notice("검사 결과를 불러오는 중입니다…");
  try {
    const [classSnap, resultSnap, instrumentSnap, metaSnap, missingSnap] = await Promise.all([
      getDocs(collection(db, "motion_classes")), getDocs(collection(db, "motion_student_results")),
      getDocs(collection(db, "motion_instruments")), getDocs(collection(db, "motion_dataset_meta")),
      getDocs(collection(db, "motion_missingness")),
    ]);
    classes = classSnap.docs.map(d => d.data() as ClassInfo).sort((a,b) => a.class_code.localeCompare(b.class_code));
    results = resultSnap.docs.map(d => d.data() as StudentResult);
    instrument = instrumentSnap.docs[0]?.data() ?? {};
    meta = metaSnap.docs[0]?.data() ?? {};
    missingness = missingSnap.docs.map(d => d.data() as { class_code: string; student_key: string; missing_reason: string });
    if (!classes.length || !results.length) throw new Error("반 또는 학생 결과 문서가 없습니다.");
    renderOverview();
  } catch (error) { notice(`데이터를 불러오지 못했습니다: ${error instanceof Error ? error.message : String(error)}. Google 로그인과 Firestore 읽기 규칙을 확인해 주세요.`); }
}
if (!configured || !auth) notice("Firebase 웹 앱 구성값이 없습니다. .env.local 설정을 확인해 주세요.");
else onAuthStateChanged(auth, user => {
  activeUser = user;
  if (!validTeacher(user)) { login(); return; }
  void loadDashboard();
});
