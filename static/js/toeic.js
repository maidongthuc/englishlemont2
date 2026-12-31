// TOEIC Listening: choose test and part, then dictation sentence by sentence with the real recordings.
// Uses isCorrect, squash, maskWords, maskHtml, isLetter and playCorrect from text.js, and the files from toeic-files.js.
// Files come from the private "toeic" bucket in Supabase, or from toeic_data/ in the preview on this computer.
// Progress is one row per sentence in toeic_progress, with a copy in this browser: {"<sentence id>": "done" | "fixed" | "wrong"}
// done: right on the first try; fixed: wrong first, right later; wrong: still has to be typed correctly
/* ---------- Dữ liệu và tiến độ ---------- */
const PART_NOTES = {
  1: "Look at the picture and type the four sentences you hear.",
  2: "Type the question, then its three responses.",
  3: "Type each conversation sentence by sentence.",
  4: "Type each talk sentence by sentence.",
};
const WHO = { Q: "Question", A: "Response A", B: "Response B", C: "Response C", D: "Response D" };
const toeicCache = {}; // {"2026/1": nội dung của đề}
const bookTest = (test = tTest) => `${etsYear}/${test}`;
// Mã câu, dùng để lưu tiến độ: ETS 2027 là t1p3q32l0, các bộ khác có thêm năm: y26t1p3q32l0
const lineIds = (test = tTest) => `${etsYear === 2027 ? "" : `y${etsYear % 100}`}t${test}p`;
let tTest = null, tPart = null, tSet = null;
let tLines = [], tQueue = [], tIndex = 0, tDone = 0, tWrong = [], tAnswered = false, tHinted = new Set(), tTimer = null;

// Link tạm (6 giờ) cho các file riêng tư, xin một lần cho cả Part
const tUrls = new Map(); // "test1/abc.mp3" hoặc "2026/test1/abc.mp3" -> {url, until}
async function signFiles(names) {
  if (TOEIC_LOCAL) return;
  const now = Date.now();
  const need = names.map(n => `${etsFolder()}test${tTest}/${n}`).filter(p => !(tUrls.get(p)?.until > now));
  if (!need.length) return;
  const { data, error } = await toeicBucket().createSignedUrls(need, 6 * 3600);
  if (error) throw error;
  for (const f of data) if (f.signedUrl) tUrls.set(f.path, { url: f.signedUrl, until: now + 5 * 3600e3 });
}
const filesOf = (sets) => sets.flatMap(s => [s.audio, s.image, ...s.lines.map(l => l.audio)]).filter(Boolean);

async function loadToeicProgress(test) {
  if (!signedIn) return;
  const ids = lineIds(test);
  const { data, error } = await sb.from("toeic_progress").select("line_id,state").like("line_id", `${ids}%`);
  if (error) throw error;
  saveToeicCopy(p => {
    for (const id of Object.keys(p)) if (id.startsWith(ids)) delete p[id];
    for (const r of data) p[r.line_id] = r.state;
  });
}
const toeicKey = () => `toeic:${userId}`;
let tProgress = null;
function toeicProgress() {
  if (!tProgress) { try { tProgress = JSON.parse(localStorage.getItem(toeicKey())) || {}; } catch { tProgress = {}; } }
  return tProgress;
}
function saveToeicCopy(change) {
  change(toeicProgress());
  try { localStorage.setItem(toeicKey(), JSON.stringify(tProgress)); } catch {}
}
async function saveLine(id, state) {
  saveToeicCopy(p => { p[id] = state; });
  if (!signedIn) return;
  const { error } = await sb.from("toeic_progress").upsert({ line_id: id, state }, { onConflict: "user_id,line_id" });
  $("toeic-save-msg").textContent = error ? "Your last answer was not saved. Check your connection." : "";
}
const isFinished = (state) => state === "done" || state === "fixed";
const linesOf = (part) => part.sets.flatMap(s => s.lines);
function tally(lines) {
  const p = toeicProgress();
  return { all: lines.length, tried: lines.filter(l => isFinished(p[l.id])).length, right: lines.filter(l => p[l.id] === "done").length };
}
const fileUrl = (name) => TOEIC_LOCAL ? `/files/toeic/${etsYear}/${tTest}/${name}` : tUrls.get(`${etsFolder()}test${tTest}/${name}`)?.url || "";

/* ---------- Phát audio ---------- */
const tAudio = new Audio();
function playFile(name, rate = 1) {
  tAudio.src = fileUrl(name);
  tAudio.defaultPlaybackRate = rate;
  tAudio.playbackRate = rate;
  tAudio.play().catch(() => {}); // trình duyệt có thể chặn tự phát; vẫn còn nút Play
}
function stopToeic() { clearTimeout(tTimer); tAudio.pause(); }

/* ---------- Chọn đề, chọn Part ---------- */
async function loadToeicTest(test) {
  const key = bookTest(test);
  if (toeicCache[key]) return;
  const [data] = await Promise.all([toeicJson(`test${test}/index.json`), loadToeicProgress(test)]);
  toeicCache[key] = data;
}
const partPath = () => `/toeic/${etsYear}/${tTest}/part-${tPart.part}`;
// /toeic (chọn bộ đề), /toeic/2027/1, /toeic/2027/1/part-3 hoặc /toeic/2026/1/part-3/<bài>
async function route() {
  stopToeic();
  const [test, part, set] = etsPath() || [], t = Number(test);
  if (!toeicTests().includes(t)) return openToeicBooks();
  if (part) {
    const here = location.pathname;
    try { await loadToeicTest(t); } catch { return openToeic(t); }
    if (location.pathname !== here) return; // đã sang trang khác trong lúc tải
    const p = toeicCache[bookTest(t)].parts.find(x => `part-${x.part}` === part), s = p?.sets.find(x => x.id === set);
    if (p) {
      tTest = t; tPart = p;
      return s ? startSet(s) : openPart(p);
    }
  }
  return openToeic(t);
}
async function startPage() {
  await findToeicTests();
  await route();
}

function openToeicBooks() {
  stopToeic();
  setPath("/toeic");
  document.title = "TOEIC Listening · LemonT English";
  $("toeic-books").innerHTML = etsBooksHtml(TOEIC_BOOKS);
  showView("toeic-books");
}
$("toeic-books").addEventListener("click", (e) => {
  const b = e.target.closest("[data-year]");
  if (b) { etsYear = Number(b.dataset.year); openToeic(); }
});
$("toeic-back").addEventListener("click", openToeicBooks);

async function openToeic(test = toeicTests().includes(tTest) ? tTest : toeicTests()[0]) {
  stopToeic();
  setPath(`/toeic/${etsYear}/${test}`);
  document.title = `ETS ${etsYear} · TOEIC Listening`;
  $("toeic-book-title").textContent = `ETS ${etsYear} · Listening`;
  showView("toeic");
  $("toeic-msg").textContent = "";
  $("toeic-tests").innerHTML = Array.from({ length: 10 }, (_, i) => i + 1).map(n => {
    const ready = toeicTests().includes(n);
    return `<button type="button" class="test-tab" data-test="${n}" aria-pressed="${n === test}" ${ready ? "" : 'disabled title="Coming soon"'}>Test ${n}</button>`;
  }).join("");
  if (!toeicCache[bookTest(test)]) {
    $("toeic-parts").innerHTML = "";
    const here = location.pathname;
    try {
      await loadToeicTest(test);
      if (location.pathname !== here) return; // đã chọn đề hoặc bộ khác trong lúc tải
    } catch {
      if (location.pathname !== here) return;
      $("toeic-msg").textContent = "Could not load this test. Reload the page to try again.";
      return;
    }
  }
  tTest = test;
  $("toeic-parts").innerHTML = toeicCache[bookTest(test)].parts.map(p => {
    const t = tally(linesOf(p));
    return `<button type="button" class="part-card" data-part="${p.part}">
      ${lemonSlice(t.tried, t.all)}
      <span class="part-card-text"><span class="choice-title">Part ${p.part}</span>
      <span class="choice-text">${esc(p.title)}</span>
      <span class="choice-count">${plural(p.sets.length, p.part < 3 ? "question" : "recording")} · ${plural(t.all, "sentence")}</span>
      <span class="choice-text">${t.tried} of ${t.all} done</span></span>
    </button>`;
  }).join("");
}
$("toeic-tests").addEventListener("click", (e) => {
  const b = e.target.closest("[data-test]");
  if (b) openToeic(Number(b.dataset.test));
});
$("toeic-parts").addEventListener("click", (e) => {
  const b = e.target.closest("[data-part]");
  if (b) openPart(toeicCache[bookTest()].parts.find(p => p.part === Number(b.dataset.part)));
});

function openPart(part) {
  stopToeic();
  tPart = part;
  setPath(partPath());
  signFiles(filesOf(part.sets)).catch(() => {}); // xin link trước để bấm vào bài là nghe được ngay
  showView("toeic-part");
  const t = tally(linesOf(part));
  $("toeic-part-back").textContent = `‹ ETS ${etsYear} · Test ${tTest}`;
  $("toeic-part-title").textContent = `Test ${tTest} · Part ${part.part}`;
  $("toeic-part-intro").textContent = PART_NOTES[part.part];
  $("toeic-continue").textContent = !t.tried ? "Start" : t.tried < t.all ? "Continue" : "Start again";
  $("toeic-part-progress").textContent = `${t.tried} of ${t.all} done · ${t.right} right on the first try`;
  $("toeic-reset").hidden = !linesOf(part).some(l => toeicProgress()[l.id]);
  $("toeic-sets").innerHTML = part.sets.map((s, i) => {
    const x = tally(s.lines);
    const cls = !x.tried ? "todo" : x.tried < x.all ? "doing" : "done";
    const text = !x.tried ? plural(x.all, "sentence") : x.tried < x.all ? `${x.tried} of ${x.all} done` : `${x.right} of ${x.all} right`;
    return `<button type="button" class="toeic-set" data-set="${i}">
      <span class="toeic-set-text"><span class="toeic-set-name">${esc(s.name)}</span>
      ${s.context ? `<span class="toeic-set-context">${esc(s.context)}</span>` : ""}</span>
      <span class="status ${cls}">${text}</span></button>`;
  }).join("");
}
$("toeic-part-back").addEventListener("click", () => openToeic());
$("toeic-sets").addEventListener("click", (e) => {
  const b = e.target.closest("[data-set]");
  if (b) startSet(tPart.sets[Number(b.dataset.set)]);
});
$("toeic-continue").addEventListener("click", () => {
  const p = toeicProgress();
  startSet(tPart.sets.find(s => s.lines.some(l => !isFinished(p[l.id]))) || tPart.sets[0]);
});
$("toeic-reset").addEventListener("click", async () => {
  const ok = await showModal({
    title: "Reset progress?",
    html: `Your progress on ETS ${etsYear} · Test ${tTest} · Part ${tPart.part} will be cleared.`,
    okText: "Reset",
  });
  if (!ok) return;
  if (signedIn) {
    const { error } = await sb.from("toeic_progress").delete().like("line_id", `${lineIds()}${tPart.part}q%`);
    if (error) {
      showModal({ title: "Could not reset", html: "Your progress was not cleared. Check your connection and try again.", okText: "OK", alert: true });
      return;
    }
  }
  saveToeicCopy(p => linesOf(tPart).forEach(l => delete p[l.id]));
  openPart(tPart);
});

/* ---------- Nghe chép ---------- */
// lines: làm riêng các câu này; bỏ trống thì làm các câu chưa đúng của bài (đúng hết rồi thì làm lại cả bài)
async function startSet(set, lines = null) {
  try { await signFiles(filesOf([set])); } catch {
    showModal({ title: "Could not load the recording", html: "Check your connection and try again.", okText: "OK", alert: true });
    return;
  }
  tSet = set;
  setPath(`${partPath()}/${set.id}`);
  const p = toeicProgress();
  const pending = set.lines.filter(l => !isFinished(p[l.id]));
  tLines = lines || (pending.length ? pending : set.lines);
  tQueue = [...tLines];
  tWrong = []; tIndex = 0; tDone = 0;
  showView("toeic-practice");
  $("toeic-practice-back").textContent = `‹ Test ${tTest} · Part ${tPart.part}`;
  $("toeic-title").textContent = set.name;
  $("toeic-context").textContent = set.context;
  $("toeic-context").hidden = !set.context;
  $("toeic-photo").hidden = !set.image;
  if (set.image) $("toeic-photo").src = fileUrl(set.image);
  $("toeic-work").hidden = false; $("toeic-done").hidden = true;
  showLine();
}
$("toeic-practice-back").addEventListener("click", () => openPart(tPart));

const tLine = () => tQueue[tIndex];
// "OK—when" là hai từ khi gõ, nên tách ra trong phần gợi ý
const tCells = (showAll = false) => maskWords(tLine().en.replace(/—\s*/g, "— "), $("toeic-input").value.replace(/—/g, " "), tHinted, showAll);

function renderToeicMask(showAll = false) {
  const cells = tCells(showAll);
  $("toeic-words").textContent = `${hintOn ? "Hint · " : ""}${hintOn ? plural(cells.length, "word") : ""}`;
  $("toeic-mask").innerHTML = maskHtml(cells, showAll);
  $("toeic-mask").hidden = !hintOn;
  $("toeic-letter").hidden = !hintOn || tAnswered;
  $("toeic-hint").textContent = hintOn ? "Hide hint" : "Show hint";
  $("toeic-hint").setAttribute("aria-expanded", hintOn);
}

function renderDoneLines(lines) {
  $("toeic-lines").innerHTML = lines.map(l => `
    <li class="${tWrong.includes(l) ? "line-bad" : ""}">
      <button type="button" class="line-play" data-audio="${esc(l.audio)}" aria-label="Play: ${esc(l.en)}">▶</button>
      <span class="line-text"><span class="line-en">${lineTag(l)}${esc(l.en)}</span><span class="line-vi">${esc(l.vi)}</span></span>
    </li>`).join("");
}
const lineTag = (l) => l.who === "Q" ? "" : WHO[l.who] ? `(${l.who}) ` : `${esc(l.who)}: `;
$("toeic-lines").addEventListener("click", (e) => {
  const b = e.target.closest("[data-audio]");
  if (b) { clearTimeout(tTimer); playFile(b.dataset.audio); }
});

function showLine() {
  clearTimeout(tTimer);
  const l = tLine();
  tAnswered = false;
  tHinted = new Set();
  $("toeic-lines").innerHTML = ""; // các câu đã làm chỉ hiện khi xong cả bài
  renderToeicStatus();
  $("toeic-again-tag").hidden = !tWrong.includes(l);
  $("toeic-who").textContent = tPart.part === 1 ? `Sentence ${l.who}` : WHO[l.who] || `Speaker: ${l.who}`;
  $("toeic-input").value = ""; $("toeic-input").readOnly = false;
  $("toeic-check").textContent = "Check";
  $("toeic-show").hidden = false;
  $("toeic-feedback").hidden = true;
  renderToeicMask();
  $("toeic-input").focus();
  playFile(l.audio);
}

const renderToeicStatus = () => { $("toeic-progress").textContent = `Learned ${tDone} / ${tLines.length}`; $("toeic-bar").style.width = `${100 * tDone / tLines.length}%`; };

// Đánh dấu các từ của đáp án mà người học gõ sai hoặc thiếu (dãy con chung dài nhất)
function markMissed(en, answer) {
  const want = en.replace(/—\s*/g, "— ").split(/\s+/), got = answer.replace(/—/g, " ").split(/\s+/);
  const a = want.map(squash), b = got.map(squash);
  const t = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  let i = 0, j = 0;
  const hit = new Set();
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { hit.add(i); i++; j++; }
    else if (t[i + 1][j] >= t[i][j + 1]) i++; else j++;
  }
  return want.map((w, k) => hit.has(k) ? esc(w) : `<span class="miss">${esc(w)}</span>`).join(" ");
}

function revealLine(correct) {
  const l = tLine(), typed = $("toeic-input").value.trim();
  tAnswered = true;
  const again = tWrong.includes(l);
  saveLine(l.id, !correct ? "wrong" : again ? "fixed" : "done");
  if (correct) {
    tDone++;
    playCorrect();
  } else {
    if (!again) tWrong.push(l);
    // Làm hết một lượt rồi mới làm lại các câu sai, theo thứ tự; vẫn sai thì sang lượt sau, đến khi đúng hết
    tQueue.push(l);
  }
  renderToeicStatus();
  // Nghe lại câu sau khi biết đáp án
  tTimer = setTimeout(() => playFile(l.audio), correct ? 650 : 300);
  const fb = $("toeic-feedback");
  fb.className = "feedback " + (correct ? "ok" : "bad");
  fb.innerHTML = `<div>${correct ? "✓ Correct!" : "✗ The answer is:"}</div>
    <div class="answer">${!correct && typed ? markMissed(l.en, typed) : esc(l.en)}</div>
    <div class="answer-meaning">${esc(l.vi)}</div>
    ${!correct && typed ? `<div class="hint">You typed: ${esc(typed)}</div>` : ""}
    ${correct ? "" : '<div class="hint">You will do this sentence again after the last one, until you get it right.</div>'}`;
  fb.hidden = false;
  $("toeic-input").readOnly = true;
  $("toeic-show").hidden = true;
  $("toeic-check").textContent = tIndex + 1 < tQueue.length ? "Next ›" : "See result";
  renderToeicMask(true);
  $("toeic-check").focus();
}

$("toeic-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (tAnswered) {
    tIndex++;
    if (tIndex < tQueue.length) showLine(); else finishSet();
    return;
  }
  const v = $("toeic-input").value;
  if (!v.trim()) { $("toeic-input").focus(); return; }
  revealLine(isCorrect(v, tLine().en));
});
$("toeic-show").addEventListener("click", () => { if (!tAnswered) revealLine(false); });
$("toeic-input").addEventListener("input", () => { if (!tAnswered) renderToeicMask(); });
$("toeic-letter").addEventListener("click", () => {
  const next = tCells().flat().find(c => c.letter && !c.shown);
  if (next) { tHinted.add(next.key); renderToeicMask(); }
  $("toeic-input").focus();
});
$("toeic-hint").addEventListener("click", () => {
  toggleHint(); // cùng một lựa chọn với phần Vocabulary
  renderToeicMask(tAnswered);
  $("toeic-input").focus();
});

function replay(rate) {
  clearTimeout(tTimer);
  playFile(tLine().audio, rate);
  if (!tAnswered) $("toeic-input").focus();
}
$("toeic-play").addEventListener("click", () => replay(1));
$("toeic-slow").addEventListener("click", () => replay(0.7));
for (const id of ["toeic-whole", "toeic-whole-done"]) {
  $(id).addEventListener("click", () => { clearTimeout(tTimer); playFile(tSet.audio); });
}
// Tab nghe lại câu khi đang ở ô gõ hoặc nút Next; các nút khác Tab vẫn chuyển ô như thường
document.addEventListener("keydown", (e) => {
  if (e.key !== "Tab" || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
  if ($("view-toeic-practice").hidden || $("toeic-work").hidden) return;
  if (![$("toeic-input"), $("toeic-check")].includes(document.activeElement)) return;
  e.preventDefault();
  replay(1);
});

function finishSet() {
  stopToeic();
  $("toeic-work").hidden = true; $("toeic-done").hidden = false;
  renderDoneLines(tLines);
  const n = tLines.length;
  $("toeic-result").textContent = tWrong.length
    ? `Done! You learned ${plural(n, "sentence")}. ${n - tWrong.length} of ${n} right on the first try.`
    : `Perfect! ${n === 1 ? "The sentence was" : `All ${n} sentences were`} right on the first try.`;
  $("toeic-mistakes").hidden = !tWrong.length;
  const next = tPart.sets[tPart.sets.indexOf(tSet) + 1];
  $("toeic-next-set").textContent = next ? `${next.name} ›` : `Back to Part ${tPart.part}`;
  $("toeic-next-set").focus();
}
$("toeic-next-set").addEventListener("click", () => {
  const next = tPart.sets[tPart.sets.indexOf(tSet) + 1];
  if (next) startSet(next); else openPart(tPart);
});
$("toeic-mistakes").addEventListener("click", () => startSet(tSet, [...tWrong]));
$("toeic-redo").addEventListener("click", () => startSet(tSet, tSet.lines));
