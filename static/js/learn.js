// Learn, Listen & type, Speak: questions, answer checking, hints, results
/* ---------- Học ---------- */
let sayTimer = null;
let learnSource = "book"; // "book": câu của sổ đang mở; "review": danh sách ôn tập
let learnMode = "meaning"; // "meaning": xem nghĩa rồi gõ câu; "listen": nghe rồi gõ câu; "speak": đọc to câu tiếng Anh
let queue = [], qIndex = 0, total = 0, done = 0, score = 0, mistakes = [], answered = false;
let learnNoun = "sentences"; // "words" | "sentences" | "items": dùng trong câu kết quả

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Thứ tự học: ngẫu nhiên hoặc theo thứ tự thêm vào, nhớ lựa chọn trên trình duyệt này
let learnOrder = "random";
try { if (localStorage.getItem("learnOrder") === "added") learnOrder = "added"; } catch {}
$("learn-random").checked = learnOrder === "random";
// Thứ tự thêm vào = vị trí trong items (giữ đúng thứ tự dòng của file CSV)
const arrange = (list) => learnOrder === "added"
  ? [...list].sort((a, b) => items.indexOf(a) - items.indexOf(b))
  : shuffle(list);
$("learn-random").addEventListener("change", (e) => {
  learnOrder = e.target.checked ? "random" : "added";
  try { localStorage.setItem("learnOrder", learnOrder); } catch {}
});

// Địa chỉ của sổ hoặc danh sách ôn tập đang học
const learnHome = () => learnSource === "review" ? "/vocabulary/review" : bookPath(currentBook, currentKind);
// Các mục của sổ đang mở, đúng tab đang chọn (từ hoặc câu)
const bookItems = () => items.filter(it => it.notebookId === currentBook && kindOf(it) === currentKind);

function startLearn(list, mode = learnMode) {
  const fromReview = learnSource === "review";
  const b = fromReview ? { name: "Review", color: "#a8dcc1" } : books.find(x => x.id === currentBook);
  if (!b) return;
  if (!list.length) { alert(fromReview ? "Your review list is empty." : `This notebook has no ${currentKind}s to learn yet.`); return; }
  $("learn-back").textContent = fromReview ? "‹ Back to Review" : "‹ Back to notebook";
  learnMode = mode;
  const listen = mode === "listen", speaking = mode === "speak";
  // Danh sách ôn tập có thể có cả từ lẫn câu
  const kinds = new Set(list.map(kindOf));
  const noun = kinds.size > 1 ? "word or sentence" : [...kinds][0];
  learnNoun = kinds.size > 1 ? "items" : `${noun}s`;
  $("learn-intro").textContent = listen ? `Listen to the ${noun}, then type what you hear.`
    : speaking ? `Read the English ${noun} out loud.`
    : `Read the meaning, then type the English ${noun}.`;
  $("learn-input").readOnly = speaking;
  $("learn-input-label").textContent = speaking ? "What you said" : "Your answer (English)";
  $("learn-check").hidden = speaking;
  $("learn-record").hidden = !speaking;
  $("speak-box").hidden = !speaking;
  $("learn-skip").textContent = speaking ? "Skip" : "Show answer";
  applyHint();
  $("learn-prompt").hidden = listen;
  $("learn-audio").hidden = !listen;
  queue = arrange(list); qIndex = 0; total = list.length; done = 0; score = 0; mistakes = [];
  $("learn-title").innerHTML = `<span class="hl" style="background:linear-gradient(transparent 55%, ${esc(b.color)} 55%)">${MODE_NAMES[mode]}: ${esc(b.name)}</span>`;
  $("view-book").hidden = true; $("view-review").hidden = true; $("view-learn").hidden = false;
  setPath(`${learnHome()}/learn`);
  $("learn-card").hidden = false; $("learn-done").hidden = true;
  showQuestion();
  window.scrollTo(0, 0);
}

// Chế độ Speak đã hiện sẵn câu tiếng Anh nên không cần gợi ý
function applyHint() {
  const noHint = learnMode === "speak";
  $("learn-hint-head").hidden = noHint;
  $("learn-mask").hidden = noHint || !hintOn;
  $("learn-hint-text").hidden = !hintOn;
  $("learn-mask-count").hidden = !hintOn;
  $("learn-hint-letter").hidden = !hintOn;
  $("learn-hint-toggle").textContent = hintOn ? "Hide hint" : "Show hint";
  $("learn-hint-toggle").setAttribute("aria-expanded", hintOn);
}
$("learn-hint-toggle").addEventListener("click", () => {
  toggleHint();
  applyHint();
  $("learn-input").focus();
});
applyHint();

// Dòng phụ dưới câu hỏi của từ vựng. Learn: từ loại; Speak: phiên âm và từ loại
function showWordClue(it) {
  const w = it.word || {};
  const clue = learnMode === "speak" ? [w.ipa, w.pos] : learnMode === "meaning" ? [w.pos] : [];
  $("learn-clue").textContent = clue.filter(Boolean).join(" · ");
  $("learn-clue").hidden = !$("learn-clue").textContent;
}

// Các chữ được mở bằng nút "Hint a letter" của câu đang làm, dạng "từ:chữ"
let hinted = new Set();

const maskCells = (showAll = false) => maskWords(queue[qIndex].term, $("learn-input").value, hinted, showAll);
function renderMask(showAll = false) {
  const cells = maskCells(showAll);
  // Từ đơn thì đếm số chữ cái, câu thì đếm số từ
  $("learn-mask-count").textContent = queue[qIndex].word && cells.length === 1
    ? plural(cells[0].filter(c => c.letter).length, "letter") : plural(cells.length, "word");
  $("learn-mask").innerHTML = maskHtml(cells, showAll);
}

// Mở chữ cái tiếp theo chưa hiện (tính từ đầu câu)
$("learn-hint-letter").addEventListener("click", () => {
  if (!answered) {
    const next = maskCells().flat().find(c => c.letter && !c.shown);
    if (next) { hinted.add(next.key); renderMask(); }
  }
  $("learn-input").focus();
});
$("learn-input").addEventListener("input", () => { if (!answered) renderMask(); });


function updateStatus() {
  $("learn-progress").textContent = `Learned ${done} / ${total}`;
  $("learn-score").textContent = `First try: ${score}`;
}

function showQuestion() {
  clearTimeout(sayTimer);
  const it = queue[qIndex];
  answered = false;
  hinted = new Set();
  updateStatus();
  $("learn-again-tag").hidden = !mistakes.includes(it);
  $("learn-label").textContent = learnMode === "listen" ? "Listen" : learnMode === "speak" ? `Say this ${kindOf(it)}` : "Meaning";
  $("learn-prompt").textContent = learnMode === "speak" ? it.term : it.meaning;
  showWordClue(it);
  $("learn-input").value = ""; $("learn-input").disabled = false;
  $("learn-check").hidden = learnMode === "speak"; $("learn-skip").hidden = false; $("learn-next").hidden = true;
  $("learn-record").hidden = learnMode !== "speak";
  $("learn-mark-ok").hidden = learnMode !== "speak";
  $("learn-feedback").hidden = true;
  stopRecording(true);
  setSpeakMsg(learnMode === "speak" ? `Press Enter or tap “Record” and say the ${kindOf(it)}.` : "");
  setRecordButton();
  renderMask();
  $("learn-input").focus();
  if (learnMode === "listen") speak(it.term);
}

function reveal(correct) {
  const it = queue[qIndex];
  answered = true;
  // Lần trả lời đầu tiên của câu trong lượt này quyết định trạng thái lưu lại
  if (!mistakes.includes(it)) {
    it.progress = { ...it.progress, [learnMode]: correct ? "done" : "wrong" };
    persist().catch(() => {});
  }
  // Đúng hay sai đều đọc câu đúng; đúng thì đợi nhạc chúc mừng xong mới đọc
  if (correct) playCorrect();
  sayTimer = setTimeout(() => { if (!$("view-learn").hidden) speak(it.term); }, correct ? 650 : 300);
  if (correct) {
    done++;
    if (!mistakes.includes(it)) score++;
  } else {
    if (!mistakes.includes(it)) mistakes.push(it);
    // Sai thì câu này quay lại sau ở vị trí ngẫu nhiên (không ngay câu kế tiếp), đến khi làm đúng
    const rest = queue.length - (qIndex + 1);
    const min = rest > 0 ? qIndex + 2 : qIndex + 1;
    queue.splice(min + Math.floor(Math.random() * (queue.length - min + 1)), 0, it);
  }
  updateStatus();
  renderMask(true);
  const fb = $("learn-feedback");
  fb.className = "feedback " + (correct ? "ok" : "bad");
  // Nghĩa tiếng Việt luôn nằm ngay dưới câu đúng
  const answer = `<div class="answer">${esc(it.term)}${wordTag(it)}</div><div class="answer-meaning">${esc(it.meaning)}</div>`;
  fb.innerHTML = correct
    ? `<div>✓ Correct!</div>${answer}`
    : `<div>✗ The answer is:</div>${answer}<div class="hint">This ${kindOf(it)} will come back later until you get it right.</div>`;
  if (learnMode === "speak" && !correct && $("learn-input").value) fb.insertAdjacentHTML("beforeend", `<div class="hint">You said: ${esc($("learn-input").value)}</div>`);
  const reviewLabel = () => it.review ? "✓ In review" : "+ Add to review";
  fb.insertAdjacentHTML("beforeend", `<div class="row"><button type="button" class="icon-btn" id="learn-listen">Listen</button>`
    + `<button type="button" class="icon-btn" id="learn-review-toggle">${reviewLabel()}</button></div>`);
  $("learn-listen").addEventListener("click", () => speak(it.term));
  $("learn-review-toggle").addEventListener("click", async () => {
    await toggleReview(it);
    $("learn-review-toggle").textContent = reviewLabel();
    $("learn-next").focus();
  });
  fb.hidden = false;
  $("learn-input").disabled = true;
  $("learn-check").hidden = true; $("learn-skip").hidden = true; $("learn-next").hidden = false;
  $("learn-record").hidden = true; $("learn-mark-ok").hidden = true;
  stopRecording(true);
  setSpeakMsg("");
  $("learn-next").textContent = qIndex + 1 < queue.length ? "Next ›" : "See result";
  $("learn-next").focus();
}

$("learn-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (answered) { nextQuestion(); return; }
  if (learnMode === "speak") { toggleRecording(); return; }
  const ans = $("learn-input").value;
  if (!ans.trim()) { $("learn-input").focus(); return; }
  reveal(isCorrect(ans, queue[qIndex].term));
});
$("learn-skip").addEventListener("click", () => { if (!answered) reveal(false); });
$("learn-mark-ok").addEventListener("click", () => { if (!answered) reveal(true); });

function nextQuestion() {
  qIndex++;
  if (qIndex < queue.length) { showQuestion(); return; }
  $("learn-card").hidden = true; $("learn-done").hidden = false;
  $("learn-result").textContent = mistakes.length
    ? `Done! You learned all ${total} ${learnNoun}. ${score} of ${total} were right on the first try.`
    : `Perfect! All ${total} ${learnNoun} were right on the first try.`;
  $("learn-retry").hidden = !mistakes.length;
}
$("learn-next").addEventListener("click", nextQuestion);

// Chỉ làm các câu chưa làm hoặc làm sai; xong hết thì hỏi có muốn làm lại tất cả không
async function startPending(mode) {
  learnSource = "book";
  const mine = bookItems();
  const pending = mine.filter(it => isPending(it, mode));
  if (mine.length && !pending.length) {
    const ok = await showModal({
      title: "All done!",
      html: `You have finished all ${mine.length} ${currentKind}s in ${MODE_NAMES[mode]}. Practice them all again?`,
      okText: "Practice all",
      danger: false,
    });
    if (ok) startLearn(mine, mode);
    return;
  }
  startLearn(pending, mode);
}
$("learn-book").addEventListener("click", () => startPending("meaning"));
$("listen-book").addEventListener("click", () => startPending("listen"));
$("speak-book").addEventListener("click", () => startPending("speak"));
$("learn-play").addEventListener("click", () => { speak(queue[qIndex].term); $("learn-input").focus(); });
$("learn-play-slow").addEventListener("click", () => { speak(queue[qIndex].term, 0.6); $("learn-input").focus(); });
// Nhấn Tab để nghe lại câu (chế độ Listen, hoặc sau khi đã hiện đáp án); Shift+Tab vẫn chuyển ô như thường
document.addEventListener("keydown", (e) => {
  if (e.key !== "Tab" || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
  if ($("view-learn").hidden || $("learn-card").hidden) return;
  if (learnMode !== "listen" && !answered) return;
  e.preventDefault();
  clearTimeout(sayTimer);
  speak(queue[qIndex].term);
});
$("learn-again").addEventListener("click", () => startLearn(
  learnSource === "review" ? reviewItems() : bookItems()));
$("learn-retry").addEventListener("click", () => startLearn(mistakes));
function stopSounds() {
  clearTimeout(sayTimer);
  if (synth) synth.cancel();
  stopRecording(true);
}
$("learn-back").addEventListener("click", () => {
  stopSounds();
  setPath(learnHome());
  $("view-learn").hidden = true;
  if (learnSource === "review") { $("view-review").hidden = false; renderReview(); }
  else { $("view-book").hidden = false; renderBook(); }
  window.scrollTo(0, 0);
});
