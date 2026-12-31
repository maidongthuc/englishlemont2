// Practice tests (ETS books): a test with the parts the person ticks (Listening first, then Reading), all questions on one page.
// The person sets the time. In Parts 1 to 4 every question has its own player (replay, slow, move back and forth),
// or, if they choose so, the recording plays once from start to end as in the real test.
// Files are made by tools/exam_build.py and come from exam<n>/ (or <year>/exam<n>/) in Supabase, or from toeic_data/ in the preview (toeic-files.js).
// The running test and the results are kept in this browser.
/* ---------- Dữ liệu ---------- */
const EXAM_PARTS = {
  1: ["Photographs", "Look at each picture, listen to four statements and choose the one that describes it best."],
  2: ["Question & response", "Listen to a question and three responses. Choose the best response."],
  3: ["Conversations", "Listen to each conversation and answer three questions about it."],
  4: ["Talks", "Listen to each talk and answer three questions about it."],
  5: ["Incomplete sentences", "Choose the word or phrase that completes each sentence."],
  6: ["Text completion", "Choose the word, phrase or sentence that fits each blank in the text."],
  7: ["Reading comprehension", "Read each text or set of texts and answer the questions about it."],
};
// Thời gian gợi ý. Bài thi thật: Listening khoảng 45 phút, Reading 75 phút chung cho cả ba Part;
// làm riêng Part 5-7 thì chia theo mức thường được khuyên, Part 1-4 theo độ dài băng
const LISTENING_MIN = 45, READING_MIN = 75, PART_MIN = { 5: 10, 6: 10, 7: 55 }, MAX_MIN = 300;
const SLOW = 0.75;
const LETTER = "ABCD";
const examCache = {};
let xTest = null, xPaper = null, xKey = null;
// {year: 2027, test, parts: [1, 3, 5], stage: "listening" | "reading", once: băng chạy một lần như thi thật, pos: vị trí băng khi once,
//  minutes: {listening, reading} (0 = không giới hạn), deadline (0 = không giới hạn), answers: {số câu: "A"}}
let xRun = null;
let xTimer = null, xSavedAt = 0, xClip = null, xSlow = false;
const xAudio = new Audio();
xAudio.preload = "auto";

// Trên web, băng và hình mở bằng địa chỉ có chữ ký, dùng được một ngày
const xUrls = {}; // {"exam1" hoặc "2026/exam1": {until, files: {"q1.jpg": địa chỉ}}}
const examFolder = (test) => `${etsFolder()}exam${test}`;
const examFile = (name, test = xTest) => EXAM_LOCAL ? `/files/exam/${etsYear}/${test}/${name}` : xUrls[examFolder(test)]?.files[name] || "";
async function signExam(test, paper, renew = false) {
  const folder = examFolder(test);
  if (EXAM_LOCAL || (!renew && xUrls[folder]?.until > Date.now())) return;
  const names = ["listening.mp3", ...paper.parts.flatMap(p => p.groups.map(g => g.image)).filter(Boolean)];
  const { data, error } = await toeicBucket().createSignedUrls(names.map(n => `${folder}/${n}`), 24 * 3600);
  if (error || data.some(f => !f.signedUrl)) throw error || new Error();
  // Ký lại sớm 11 giờ: đủ cho bài dài nhất (hai phần, mỗi phần 300 phút)
  xUrls[folder] = { until: Date.now() + 13 * 3600e3, files: Object.fromEntries(names.map((n, i) => [n, data[i].signedUrl])) };
}
async function examJson(test, name) {
  const key = `${examFolder(test)}/${name}`;
  if (!examCache[key]) {
    if (EXAM_LOCAL) {
      const res = await fetch(examFile(name, test));
      if (!res.ok) throw new Error();
      examCache[key] = await res.json();
    } else examCache[key] = await bucketJson(key);
  }
  return examCache[key];
}
const examStore = (kind) => `exam-${kind}:${userId}`;
function examRead(kind) { try { return JSON.parse(localStorage.getItem(examStore(kind))) || null; } catch { return null; } }
function examWrite(kind, value) {
  try { if (value) localStorage.setItem(examStore(kind), JSON.stringify(value)); else localStorage.removeItem(examStore(kind)); } catch {}
}
const ALL_PARTS = [1, 2, 3, 4, 5, 6, 7];
// Bài lưu bằng bản cũ: part 0 = cả đề, băng chạy một lần, giờ như bài thi thật
const savedRun = () => {
  const r = examRead("run");
  return r && { year: 2027, parts: r.part ? [r.part] : ALL_PARTS, once: true, minutes: { listening: LISTENING_MIN, reading: READING_MIN }, ...r };
};
const partsOf = (run) => xPaper.parts.filter(p => run.parts.includes(p.part));
const hasBoth = (run) => run.parts[0] < 5 && run.parts.at(-1) > 4; // có cả phần nghe và phần đọc
const stageParts = () => partsOf(xRun).filter(p => (p.part < 5) === (xRun.stage === "listening"));
const questionsOf = (parts) => parts.flatMap(p => p.groups.flatMap(g => g.questions));
const clock = (sec) => {
  const s = Math.max(0, Math.ceil(sec)), h = Math.floor(s / 3600);
  return (h ? `${h}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}` : Math.floor(s / 60)) + `:${String(s % 60).padStart(2, "0")}`;
};
const examPath = (test, parts) => `/tests/${etsYear}/${test}/${parts.length === 7 ? "full" : `parts-${parts.join("-")}`}`;
const partsName = (parts) => parts.length === 7 ? "Full test" : parts.length === 1 ? `Part ${parts[0]}` : `Parts ${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
const examName = (run) => `ETS ${run.year} · Test ${run.test} · ${partsName(run.parts)}`;

let xLoading = 0;
async function loadPaper(test) {
  const mine = ++xLoading; // bấm nhanh qua đề khác: chỉ mở đề bấm sau cùng
  try {
    const paper = await examJson(test, "exam.json");
    await signExam(test, paper);
    if (mine !== xLoading) return false;
    xPaper = paper; xTest = test;
    return true;
  } catch {
    if (mine !== xLoading) return false;
    $("exam-msg").textContent = "Could not load this test. Reload the page to try again.";
    return false;
  }
}

/* ---------- Địa chỉ: /tests (chọn bộ đề), /tests/2027/1 (chọn Part), /tests/2027/1/full hoặc /tests/2026/1/parts-1-3 (đang làm) ---------- */
async function route() {
  stopExam();
  const [test, screen = ""] = etsPath() || [], t = Number(test);
  if (!examTests().includes(t)) return openExamBooks();
  const parts = screen === "full" ? ALL_PARTS : ALL_PARTS.filter(p => /^parts(-[1-7])+$/.test(screen) && screen.split("-").includes(String(p)));
  const saved = savedRun();
  // Tải lại trang khi đang làm: làm tiếp
  if (parts.length && saved?.year === etsYear && saved.test === t && String(saved.parts) === String(parts) && await loadPaper(t)) { xRun = saved; return runExam(); }
  return openExam(t, parts);
}
async function startPage() {
  await findExamTests();
  await route();
}

/* ---------- Chọn đề, tích các Part, chỉnh thời gian, chọn cách nghe ---------- */
function usualMinutes(part) {
  const a = xPaper.parts[part - 1].audio;
  return a ? Math.ceil((a[1] - a[0]) / 60) : PART_MIN[part];
}
const chosenParts = () => [...document.querySelectorAll("#exam-choices input:checked")].map(i => Number(i.value));
const chosenOnce = () => document.querySelector('input[name="exam-once"]:checked').value === "1";
// Số phút gợi ý cho các Part đã tích của phần nghe hoặc phần đọc
function suggested(key, parts) {
  const mine = parts.filter(p => (p < 5) === (key === "listening"));
  if (key === "listening" && mine.length === 4) return LISTENING_MIN;
  return mine.reduce((n, p) => n + usualMinutes(p), 0);
}

function openExamBooks() {
  stopExam();
  setPath("/tests");
  document.title = "Practice tests · LemonT English";
  $("exam-books").innerHTML = etsBooksHtml(EXAM_BOOKS);
  showView("exam-books");
}
$("exam-books").addEventListener("click", (e) => {
  const b = e.target.closest("[data-year]");
  if (b) { etsYear = Number(b.dataset.year); openExam(); }
});
$("exam-back").addEventListener("click", openExamBooks);

async function openExam(test = examTests().includes(xTest) ? xTest : examTests()[0], parts = []) {
  stopExam();
  setPath(`/tests/${etsYear}/${test}`);
  document.title = `ETS ${etsYear} · Practice tests`;
  $("exam-book-title").textContent = `ETS ${etsYear}`;
  showView("exam");
  $("exam-msg").textContent = ""; $("exam-setup-msg").textContent = "";
  $("exam-tests").innerHTML = Array.from({ length: 10 }, (_, i) => i + 1).map(n =>
    `<button type="button" class="test-tab" data-test="${n}" aria-pressed="${n === test}" ${examTests().includes(n) ? "" : 'disabled title="Coming soon"'}>Test ${n}</button>`).join("");
  $("exam-setup").hidden = true;
  const saved = savedRun();
  $("exam-resume").hidden = !saved;
  if (saved) $("exam-resume-text").textContent = `${examName(saved)} is not finished: ${plural(Object.keys(saved.answers).length, "answer")} saved.`
    + (saved.deadline ? " The clock keeps running." : "");
  if (!await loadPaper(test)) return;
  const results = examRead("results") || {};
  const last = (r) => r ? `Last result: ${r.right} of ${r.all}` : "Not taken yet";
  $("exam-choices").innerHTML = xPaper.parts.map(p => `
    <label class="exam-part-pick">
      <input type="checkbox" value="${p.part}" ${parts.includes(p.part) ? "checked" : ""}>
      <span><b>Part ${p.part}</b> · ${EXAM_PARTS[p.part][0]}
        <span class="exam-vi">${questionsOf([p]).length} questions · ${usualMinutes(p.part)} min · ${last(results[`${etsFolder()}${test}/${p.part}`])}</span></span>
    </label>`).join("");
  const full = results[`${etsFolder()}${test}/0`];
  $("exam-full-result").textContent = full ? `Full test: ${last(full).toLowerCase()}` : "";
  const before = examRead("setup") || {}; // nhớ lựa chọn lần trước
  document.querySelector(`input[name="exam-once"][value="${before.once ? "1" : "0"}"]`).checked = true;
  $("exam-nolimit").checked = !!before.nolimit;
  for (const key of ["listening", "reading"]) delete $(`exam-min-${key}`).dataset.edited;
  $("exam-setup").hidden = false;
  renderSetup();
}
function renderSetup() {
  const parts = chosenParts(), once = chosenOnce(), nolimit = $("exam-nolimit").checked;
  const listening = parts.some(p => p < 5), reading = parts.some(p => p > 4);
  $("exam-listening-choice").hidden = !listening;
  $("exam-time-choice").hidden = !parts.length;
  $("exam-once-note").hidden = !(listening && once);
  $("exam-nolimit-box").hidden = listening && once && !reading;
  for (const [key, used] of [["listening", listening && !once], ["reading", reading]]) {
    const input = $(`exam-min-${key}`), usual = suggested(key, parts);
    if (!input.dataset.edited) input.value = usual || ""; // chưa tự chỉnh thì theo các Part đã tích
    $(`exam-usual-${key}`).textContent = `Suggested: ${usual}`;
    $(`exam-time-${key}`).hidden = !used || nolimit;
  }
  for (const b of document.querySelectorAll("[data-pick]")) b.setAttribute("aria-pressed", b.dataset.pick === parts.join(""));
  const n = questionsOf(partsOf({ parts })).length;
  $("exam-start").disabled = !parts.length;
  $("exam-start").textContent = parts.length ? `Start · ${plural(n, "question")}` : "Start";
  $("exam-start-note").textContent = parts.length ? partsName(parts) : "Tick at least one part.";
}
$("exam-tests").addEventListener("click", (e) => {
  const b = e.target.closest("[data-test]");
  if (b) openExam(Number(b.dataset.test), chosenParts());
});
$("exam-setup").addEventListener("change", renderSetup);
// Bấm vào ô phút thì chọn sẵn số cũ, gõ là thay luôn
$("exam-setup").addEventListener("click", (e) => { if (e.target.type === "number") e.target.select(); });
$("exam-setup").addEventListener("input", (e) => { if (e.target.type === "number") e.target.dataset.edited = "1"; });
$("exam-setup").addEventListener("click", (e) => {
  const pick = e.target.closest("[data-pick]"), b = e.target.closest("[data-step], [data-usual]");
  if (pick) {
    const same = pick.dataset.pick === chosenParts().join(""); // bấm lần nữa thì bỏ tích
    for (const i of document.querySelectorAll("#exam-choices input")) i.checked = !same && pick.dataset.pick.includes(i.value);
  } else if (b) {
    const input = b.closest(".exam-time").querySelector("input"), now = Number(input.value) || 0, step = Number(b.dataset.step);
    if (!step) delete input.dataset.edited; // về số gợi ý
    else { input.value = Math.min(MAX_MIN, Math.max(1, step > 0 && now === 1 ? step : now + step)); input.dataset.edited = "1"; }
  } else return;
  renderSetup();
});
$("exam-setup").addEventListener("submit", async (e) => {
  e.preventDefault();
  const parts = chosenParts(), listening = parts[0] < 5, once = listening && chosenOnce(), nolimit = $("exam-nolimit").checked;
  if (!parts.length) return;
  const minutes = { listening: 0, reading: 0 };
  for (const key of ["listening", "reading"]) {
    if ($(`exam-time-${key}`).hidden) continue;
    const n = Number($(`exam-min-${key}`).value);
    if (!Number.isInteger(n) || n < 1 || n > MAX_MIN) {
      $("exam-setup-msg").textContent = `Enter a whole number of minutes from 1 to ${MAX_MIN}.`;
      $(`exam-min-${key}`).focus();
      return;
    }
    minutes[key] = n;
  }
  const saved = savedRun(), test = xTest;
  if (saved && !await showModal({ title: "Start a new test?", html: `Your unfinished ${esc(examName(saved))} will be deleted.`, okText: "Start new" })) return;
  examWrite("setup", { once: chosenOnce(), nolimit });
  const stage = listening ? "listening" : "reading";
  xRun = { year: etsYear, test, parts, stage, once, minutes, answers: {}, pos: once ? xPaper.parts[parts[0] - 1].audio[0] : 0, deadline: deadlineFor(minutes[stage]) };
  runExam();
});
const deadlineFor = (min) => min ? Date.now() + min * 60e3 : 0;

$("exam-resume-go").addEventListener("click", async () => {
  const saved = savedRun();
  if (!saved) return openExam();
  etsYear = saved.year; // bài đang dở có thể thuộc bộ khác
  if (!await loadPaper(saved.test)) return;
  xRun = saved;
  runExam();
});
$("exam-resume-drop").addEventListener("click", async () => {
  if (await showModal({ title: "Delete this test?", html: "Your saved answers will be deleted.", okText: "Delete" })) { examWrite("run", null); openExam(); }
});

/* ---------- Đề thi: mọi câu của các Part nằm liền nhau từ trên xuống ---------- */
const blanks = (s) => esc(s).replace(/\[(\d{3})\]/g, '<b class="blank">_____ ($1)</b>').replace(/\[([1-4])\]/g, "<b>—[$1]—</b>").replace(/-{5,}/g, '<b class="blank">_______</b>');
const bold = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");

function docHtml(d) {
  const body = (d.body || []).map(b => {
    if (typeof b === "string") return `<p>${blanks(b)}</p>`;
    if (b.table) return `<div class="table-wrap"><table>${b.table.map((r, i) => `<tr>${r.map(c => b.head && !i ? `<th scope="col">${blanks(c)}</th>` : `<td>${blanks(c)}</td>`).join("")}</tr>`).join("")}</table></div>`;
    return `<p class="chat"><b>${esc(b.who)}</b>${b.time ? ` <span class="chat-time">${esc(b.time)}</span>` : ""}<br>${blanks(b.text)}</p>`;
  }).join("");
  return `<div class="exam-doc">
    ${d.title ? `<h4>${esc(d.title)}</h4>` : ""}
    ${d.head ? `<p class="doc-head">${d.head.map(h => `<b>${esc(h)}</b>`).join("<br>")}</p>` : ""}
    ${d.fields ? `<p class="doc-head">${d.fields.map(([k, v]) => `<b>${esc(k)}</b> ${esc(v)}`).join("<br>")}</p>` : ""}
    ${body}</div>`;
}

function questionHtml(q, answers, key) {
  const mine = answers[q.n], k = key?.[q.n];
  const list = typeof q.options === "number" ? Array(q.options).fill("") : q.options;
  const options = list.map((text, i) => {
    const l = LETTER[i];
    const mark = !k ? "" : l === k.answer ? " right" : l === mine ? " wrong" : "";
    return `<label class="exam-option${mark}"><input type="radio" name="q${q.n}" value="${l}" ${mine === l ? "checked" : ""} ${k ? "disabled" : ""}>
      <span class="exam-letter">${l}</span><span>${blanks(text)}${k?.options_vi ? `<span class="exam-vi">${esc(k.options_vi[i])}</span>` : ""}</span></label>`;
  }).join("");
  const state = !k ? "" : mine === k.answer ? '<span class="status done">Right</span>'
    : `<span class="badge wrong">${mine ? `You chose ${mine}` : "Not answered"} · Answer: ${k.answer}</span>`;
  const why = !k ? "" : `<details class="exam-why" ${mine === k.answer ? "" : "open"}><summary>Explanation</summary>
    ${k.vi ? `<p>${bold(k.vi)}</p>` : ""}<p><b>${k.answer}:</b> ${bold(k.why)}</p>
    ${Object.entries(k.wrong).map(([l, r]) => `<p><b>${esc(l)}:</b> ${bold(r)}</p>`).join("")}</details>`;
  return `<fieldset class="exam-q${typeof q.options === "number" ? " letters-only" : ""}" id="exam-q${q.n}">
    <legend><b>${q.n}.</b> ${q.text ? blanks(q.text) : ""} ${state}</legend>
    <div class="exam-options">${options}</div>${why}</fieldset>`;
}

// Trình phát trên mỗi câu (Part 1, 2) hoặc mỗi bài nghe (Part 3, 4)
const playerHtml = (g, name) => `<div class="exam-player" data-at="${g.at}" data-end="${g.end}" role="group" aria-label="Recording for ${name}">
    <button type="button" class="btn" data-do="play">▶ Play</button>
    <button type="button" class="icon-btn" data-do="again" title="Play from the start">↺ Replay</button>
    <button type="button" class="icon-btn" data-do="slow" aria-pressed="${xSlow}">Slow</button>
    <input type="range" min="0" max="${(g.end - g.at).toFixed(1)}" step="0.1" value="0" aria-label="Position in the recording">
    <span class="exam-player-time">0:00 / ${clock(g.end - g.at)}</span>
  </div>`;

function groupHtml(p, g, answers, key) {
  const first = g.questions[0].n, last = g.questions.at(-1).n;
  const range = p.part === 5 || first === last ? "" :
    `<h3>Questions ${first}–${last}${g.kind ? ` · ${esc(g.kind)}` : ""}</h3>`;
  const script = key?.[last]?.script;
  return `<div class="exam-group" id="exam-g${first}">
    ${range}
    ${g.at !== undefined && !(xRun?.once) ? playerHtml(g, first === last ? `question ${first}` : `questions ${first} to ${last}`) : ""}
    ${g.image ? `<img class="toeic-photo" src="${examFile(g.image)}" alt="Picture for question ${first}">` : ""}
    ${g.docs ? g.docs.map(docHtml).join("") : ""}
    ${g.graphic ? `<div class="exam-graphic">${g.graphic}</div>` : ""}
    ${g.questions.map(q => questionHtml(q, answers, key)).join("")}
    ${script ? `<details class="exam-why"><summary>Transcript</summary>${script.map(([who, en, vi]) =>
      `<p>${who ? `<b>${esc(who)}:</b> ` : ""}${esc(en)}<span class="exam-vi">${esc(vi)}</span></p>`).join("")}</details>` : ""}
  </div>`;
}
const paperHtml = (parts, answers, key) => parts.map(p => `
  <section class="sheet exam-part" id="exam-p${p.part}">
    <h2>Part ${p.part}: ${EXAM_PARTS[p.part][0]}</h2>
    <p class="intro">${EXAM_PARTS[p.part][1]}</p>
    ${p.groups.map(g => groupHtml(p, g, answers, key)).join("")}
  </section>`).join("");
const paletteHtml = (parts, cls) => parts.map(p => `<div class="exam-pal-row"><b>Part ${p.part}</b>${questionsOf([p]).map(q =>
  `<button type="button" class="pal ${cls(q.n)}" data-q="${q.n}">${q.n}</button>`).join("")}</div>`).join("");

function goToQuestion(n) {
  const el = $(`exam-q${n}`);
  if (el) el.scrollIntoView({ block: "center" });
}
$("exam-palette").addEventListener("click", (e) => {
  const b = e.target.closest("[data-q]");
  if (b) { $("exam-map").open = false; goToQuestion(b.dataset.q); }
});

/* ---------- Làm bài ---------- */
function runExam() {
  examWrite("run", xRun);
  setPath(examPath(xRun.test, xRun.parts));
  xKey = null;
  document.title = examName(xRun);
  showView("exam-run");
  $("exam-result").hidden = true;
  $("exam-bar").hidden = false;
  $("exam-title").textContent = examName(xRun);
  $("exam-leave").textContent = "‹ Leave the test";
  showStage();
}

function showStage() {
  const parts = stageParts(), listening = xRun.stage === "listening";
  $("exam-paper").innerHTML = paperHtml(parts, xRun.answers, null);
  $("exam-palette").innerHTML = paletteHtml(parts, n => xRun.answers[n] ? "answered" : "");
  $("exam-stage").textContent = xRun.parts.length === 1 ? `Part ${xRun.parts[0]}` : listening ? "Listening" : "Reading";
  const first = listening && hasBoth(xRun); // có cả hai phần: xong phần nghe mới sang phần đọc
  $("exam-submit").textContent = first ? "Go to Reading ›" : "Submit";
  $("exam-submit").hidden = first && xRun.once; // băng chạy hết thì tự sang
  $("exam-now").hidden = true;
  $("exam-play").hidden = true;
  window.scrollTo(0, 0);
  showAnswered();
  clearInterval(xTimer);
  stopClip();
  if (listening && xRun.once) {
    const start = xRun.pos;
    xAudio.src = examFile("listening.mp3");
    xAudio.playbackRate = 1;
    xAudio.currentTime = start;
    playExam();
  }
  xTimer = setInterval(tickExam, 250);
  tickExam();
}
const onceRunning = () => !!xRun?.once && xRun.stage === "listening";
function playExam() {
  $("exam-play").hidden = true;
  xAudio.play().catch(() => { if (onceRunning()) $("exam-play").hidden = false; });
}
$("exam-play").addEventListener("click", playExam);
// Phím media hay tai nghe có thể dừng băng: cho nút phát tiếp
xAudio.addEventListener("pause", () => {
  if (onceRunning() && !$("view-exam-run").hidden && !xAudio.ended) $("exam-play").hidden = false;
});
xAudio.addEventListener("playing", () => { if (onceRunning()) $("exam-play").hidden = true; });
xAudio.addEventListener("error", async () => {
  if (!onceRunning()) {
    if (!xClip) return;
    xClip.querySelector(".exam-player-time").textContent = "Could not load. Press Play to try again.";
    xAudio.removeAttribute("src"); xClip = null;
    signExam(xTest, xPaper, true).catch(() => {}); // địa chỉ có thể đã hết hạn
    return;
  }
  // Tải lại từ chỗ đang nghe khi bấm nút
  const run = xRun;
  await signExam(xTest, xPaper, true).catch(() => {});
  if (xRun !== run || !onceRunning()) return;
  $("exam-play").hidden = false;
  xAudio.src = examFile("listening.mp3");
  xAudio.currentTime = xRun.pos;
});

function tickExam() {
  if (!xRun) return;
  if (!onceRunning()) {
    if (!xRun.deadline) return showClock(null);
    const left = (xRun.deadline - Date.now()) / 1000;
    showClock(left);
    if (left <= 0) { if (xRun.stage === "listening" && hasBoth(xRun)) startReading(); else finishExam(true); }
    return;
  }
  // Đồng hồ phần nghe đi theo băng: băng phải tải lại thì không mất giờ
  const spans = stageParts().map(p => p.audio), end = spans.at(-1)[1];
  if (!xAudio.seeking && xAudio.readyState > 0) xRun.pos = Math.max(xRun.pos, xAudio.currentTime);
  // Các Part đã tích có thể không liền nhau: hết một Part thì nhảy tới Part kế tiếp
  const next = spans.find(([, b]) => xRun.pos < b);
  if (next && xRun.pos < next[0]) { xRun.pos = next[0]; xAudio.currentTime = next[0]; }
  showClock(spans.reduce((n, [a, b]) => n + Math.max(0, b - Math.max(a, xRun.pos)), 0));
  if (Date.now() - xSavedAt > 2000) { xSavedAt = Date.now(); examWrite("run", xRun); }
  const now = stageParts().flatMap(p => p.groups).findLast(g => g.at <= xRun.pos);
  if (now) {
    const first = now.questions[0].n, last = now.questions.at(-1).n;
    if ($("exam-now").dataset.q !== String(first) || $("exam-now").hidden) {
      $("exam-now").dataset.q = first;
      $("exam-now").textContent = `Now playing: ${first === last ? first : `${first}–${last}`}`;
      $("exam-now").hidden = false;
      document.querySelector(".exam-group.playing")?.classList.remove("playing");
      $(`exam-g${first}`)?.classList.add("playing");
    }
  }
  if (xAudio.ended || xRun.pos >= end) {
    if (!hasBoth(xRun)) return finishExam(true);
    startReading();
  }
}
function startReading() {
  xRun.stage = "reading"; // đặt trước khi dừng băng để không hiện nút phát
  // Hết giờ nghe lúc đang đóng trang thì phần đọc vẫn đủ giờ, tính từ khi mở lại
  xRun.deadline = deadlineFor(xRun.minutes.reading);
  xAudio.pause();
  if ($("modal").open) $("modal").close("cancel");
  examWrite("run", xRun);
  showStage();
}
function showClock(left) {
  $("exam-clock").textContent = left === null ? "No time limit" : clock(left);
  $("exam-clock").classList.toggle("low", left !== null && !onceRunning() && left < Math.min(300, xRun.minutes[xRun.stage] * 12)); // 5 phút cuối, bài ngắn thì 1/5 cuối
}
$("exam-now").addEventListener("click", () => $(`exam-g${$("exam-now").dataset.q}`)?.scrollIntoView({ block: "start" }));

function showAnswered() {
  const all = questionsOf(stageParts());
  $("exam-answered").textContent = `${all.filter(q => xRun.answers[q.n]).length} of ${all.length} answered`;
}
$("exam-paper").addEventListener("change", (e) => {
  if (!xRun || e.target.type !== "radio") return;
  const n = e.target.name.slice(1);
  xRun.answers[n] = e.target.value;
  examWrite("run", xRun);
  $("exam-palette").querySelector(`[data-q="${n}"]`)?.classList.add("answered");
  showAnswered();
});

// Rời màn hình: dừng băng và đồng hồ hiển thị, bài vẫn được lưu
function stopExam() {
  clearInterval(xTimer);
  if (xRun) examWrite("run", xRun);
  xRun = null;
  stopClip();
  xAudio.pause();
}
$("exam-leave").addEventListener("click", async () => {
  if (xRun) {
    const text = xRun.deadline ? "Your answers are saved, but the clock keeps running." : `Your answers are saved.${onceRunning() ? " The recording continues from here when you come back." : ""}`;
    if (!await showModal({ title: "Leave the test?", html: text, okText: "Leave" })) return;
  }
  openExam();
});
$("exam-submit").addEventListener("click", async () => {
  const run = xRun, all = questionsOf(stageParts()), left = all.filter(q => !run.answers[q.n]).length;
  const next = run.stage === "listening" && hasBoth(run);
  const ok = await showModal({
    title: next ? "Go to Reading?" : "Submit your answers?",
    html: (left ? `You have not answered ${plural(left, "question")}.` : "You answered every question.") + (next ? " You can't come back to Listening." : ""),
    okText: next ? "Go to Reading" : "Submit", danger: false,
  });
  if (!ok || xRun !== run) return; // hết giờ trong lúc hỏi thì bài đã nộp rồi
  if (next) startReading(); else finishExam(false);
});

/* ---------- Chấm bài, xem lại ---------- */
async function finishExam(timeUp) {
  const run = xRun;
  clearInterval(xTimer);
  examWrite("run", run);
  xRun = null;
  stopClip();
  xAudio.pause();
  if ($("modal").open) $("modal").close("cancel");
  $("exam-submit").hidden = true;
  let key;
  try { key = await examJson(run.test, "answers.json"); } catch {
    await showModal({ title: "Could not check your answers", html: "Your answers are saved. Check your connection, then press Continue on the test page.", okText: "OK", alert: true });
    return openExam();
  }
  xKey = key;
  const parts = partsOf(run);
  const count = (list) => { const qs = questionsOf(list); return { right: qs.filter(q => run.answers[q.n] === key[q.n].answer).length, all: qs.length }; };
  const total = count(parts);
  const results = examRead("results") || {};
  for (const p of parts) results[`${etsFolder(run.year)}${run.test}/${p.part}`] = { ...count([p]), at: Date.now() };
  if (parts.length === 7) results[`${etsFolder(run.year)}${run.test}/0`] = { ...total, at: Date.now() };
  examWrite("results", results);
  examWrite("run", null);

  const row = (name, c) => `<tr><th scope="row">${name}</th><td>${c.right} of ${c.all}</td><td>${Math.round(100 * c.right / c.all)}%</td></tr>`;
  $("exam-score").textContent = `${timeUp ? "Time is up. " : ""}${total.right} of ${total.all} right`;
  $("exam-score-table").innerHTML = parts.map(p => row(`Part ${p.part}`, count([p]))).join("")
    + (hasBoth(run) ? row("Listening", count(parts.filter(p => p.part < 5))) + row("Reading", count(parts.filter(p => p.part > 4))) : "");
  $("exam-review-map").innerHTML = paletteHtml(parts, n => !run.answers[n] ? "" : run.answers[n] === key[n].answer ? "right" : "wrong");
  $("exam-paper").innerHTML = paperHtml(parts, run.answers, key);
  $("exam-bar").hidden = true;
  $("exam-result").hidden = false;
  $("exam-leave").textContent = `‹ ETS ${etsYear}`;
  window.scrollTo(0, 0);
}
$("exam-review-map").addEventListener("click", (e) => {
  const b = e.target.closest("[data-q]");
  if (b) goToQuestion(b.dataset.q);
});

/* ---------- Trình phát của từng câu ---------- */
// Cả đề là một file băng; mỗi trình phát chỉ phát đoạn của câu đó, từ data-at đến data-end
const clipStart = (box) => Number(box.dataset.at), clipEnd = (box) => Number(box.dataset.end);
const clipRange = (box) => box.querySelector("input[type=range]");
function showClip(box, playing) {
  const t = Number(clipRange(box).value);
  box.querySelector('[data-do="play"]').textContent = playing ? "⏸ Pause" : "▶ Play";
  box.querySelector(".exam-player-time").textContent = `${clock(Math.floor(t))} / ${clock(clipEnd(box) - clipStart(box))}`;
  box.classList.toggle("on", playing);
}
function stopClip() {
  if (!xClip) return;
  const box = xClip;
  xClip = null;
  xAudio.pause();
  showClip(box, false);
}
function playClip(box, from) {
  if (xClip !== box) stopClip(); // mỗi lúc chỉ một câu được phát
  if (!xAudio.src.endsWith(examFile("listening.mp3"))) xAudio.src = examFile("listening.mp3");
  xClip = box;
  if (from >= clipEnd(box) - clipStart(box) - 0.2) from = 0; // đã nghe hết: phát lại từ đầu
  clipRange(box).value = from;
  xAudio.currentTime = clipStart(box) + from;
  xAudio.defaultPlaybackRate = xAudio.playbackRate = xSlow ? SLOW : 1;
  showClip(box, true);
  xAudio.play().catch(() => { if (xClip === box) stopClip(); });
}
setInterval(() => {
  if (!xClip || xAudio.paused || xAudio.seeking || xAudio.readyState < 2) return;
  const t = xAudio.currentTime - clipStart(xClip);
  clipRange(xClip).value = t;
  if (xAudio.currentTime >= clipEnd(xClip)) stopClip(); else showClip(xClip, true);
}, 50);
// Phím media dừng băng thì nút của câu cũng về Play
xAudio.addEventListener("pause", () => { if (xClip && !xAudio.seeking) stopClip(); });

$("exam-paper").addEventListener("click", (e) => {
  const what = e.target.closest("[data-do]")?.dataset.do, box = e.target.closest(".exam-player");
  if (!what || !box) return;
  if (what === "slow") {
    xSlow = !xSlow; // giữ cho mọi câu đến khi tắt
    for (const b of document.querySelectorAll('[data-do="slow"]')) b.setAttribute("aria-pressed", xSlow);
    xAudio.defaultPlaybackRate = xAudio.playbackRate = xSlow ? SLOW : 1;
  } else if (what === "play" && xClip === box) stopClip();
  else playClip(box, what === "again" ? 0 : Number(clipRange(box).value));
});
$("exam-paper").addEventListener("input", (e) => {
  if (e.target.type !== "range") return;
  const box = e.target.closest(".exam-player");
  if (xClip === box) xAudio.currentTime = clipStart(box) + Number(e.target.value);
  showClip(box, xClip === box);
});
// Đóng trang hoặc sang trang khác: lưu bài đang làm
window.addEventListener("pagehide", () => { if (xRun) examWrite("run", xRun); });
