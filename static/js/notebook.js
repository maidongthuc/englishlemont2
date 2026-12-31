// Inside a notebook: rename, delete, add / edit / delete sentences, reset progress
/* ---------- Trong sổ tay ---------- */
let currentKind = "sentence"; // tab đang mở: "word" | "sentence" | "passage" | "flashcard"

// Chi tiết của một từ: tên trong it.word -> ô nhập trong form
const WORD_FIELDS = { ipa: "f-ipa", pos: "f-pos" };
// Đoạn văn cũng nằm trong it.word: nội dung và bản dịch
const PASSAGE_FIELDS = { text: "f-text", translation: "f-translation" };
const fieldsOf = (kind) => ({ word: WORD_FIELDS, passage: PASSAGE_FIELDS })[kind];

// Để so trùng trong một sổ. Câu: bỏ qua hoa thường, dấu câu, khoảng trắng thừa; từ: chỉ bỏ qua hoa thường ("re-sign" khác "resign")
const sameKey = (kind, term) => (kind === "sentence" && normalize(term)) || term.trim().toLowerCase();

// Phiên âm và từ loại, hiện ngay sau từ
function wordTag(it) {
  const text = [it.word?.ipa, it.word?.pos].filter(Boolean).join(" · ");
  return text ? ` <span class="word-tag">${esc(text)}</span>` : "";
}
// kind bỏ trống: sổ có từ thì mở tab đầu tiên (Flashcards), không có thì mở Sentences, chỉ có đoạn văn thì mở Passage
function openBook(id, kind) {
  if (synth) synth.cancel();
  currentBook = id; openId = null; editingId = null;
  setPath(bookPath(id, kind));
  const kinds = new Set(items.filter(it => it.notebookId === id).map(kindOf));
  currentKind = kind || (kinds.has("word") ? "flashcard" : ["sentence", "passage"].find(k => kinds.has(k)) || "sentence");
  if (currentKind === "flashcard") dealCards();
  $("csv-msg").textContent = "";
  stopRename();
  $("form").reset(); $("search").value = "";
  $("form-msg").textContent = "";
  $("save-btn").textContent = `Save ${currentKind}`; $("cancel-btn").hidden = true;
  // Nút quay lại về đúng khu chứa sổ này
  currentArea = books.find(b => b.id === id)?.library ? "library" : "mine";
  currentGroup = groupOf(books.find(b => b.id === id))?.key || null;
  $("back").textContent = `‹ ${currentGroup ? groupOf(books.find(b => b.id === id)).name : AREA_NAMES[currentArea]}`;
  // Sổ chưa có gì thì mở sẵn phần thêm từ / câu
  $("book-editor").open = !items.some(it => it.notebookId === id && kindOf(it) === currentKind);
  showView("book");
  renderBook();
  window.scrollTo(0, 0);
}
function closeBook() {
  if (synth) synth.cancel();
  currentBook = null;
  $("view-book").hidden = true;
  document.title = "My English Notebooks";
  openArea(currentArea || "mine", currentGroup);
}
$("back").addEventListener("click", closeBook);
$("tab-words").addEventListener("click", () => openBook(currentBook, "word"));
$("tab-sentences").addEventListener("click", () => openBook(currentBook, "sentence"));
$("tab-passages").addEventListener("click", () => openBook(currentBook, "passage"));
$("tab-flashcards").addEventListener("click", () => openBook(currentBook, "flashcard"));

// Database cũ chưa có cột từ vựng: lưu vào sẽ mất phiên âm, từ loại nên không cho lưu
const WORDS_NOT_READY = "Words and passages can't be saved yet: run the new supabase.sql in the Supabase SQL Editor, then reload this page.";

// Đổi tên ngay tại vị trí tên sổ
function startRename() {
  const b = books.find(x => x.id === currentBook); if (!b) return;
  $("rename-input").value = b.name;
  $("rename-msg").textContent = "";
  $("book-title").hidden = true; $("rename-form").hidden = false;
  $("rename-input").focus(); $("rename-input").select();
}
function stopRename() {
  $("rename-form").hidden = true; $("book-title").hidden = false;
  $("rename-msg").textContent = "";
}
$("rename-book").addEventListener("click", () => {
  if (!canEdit(books.find(x => x.id === currentBook))) return;
  $("rename-form").hidden ? startRename() : stopRename();
});
$("rename-cancel").addEventListener("click", stopRename);
$("rename-input").addEventListener("keydown", (e) => { if (e.key === "Escape") stopRename(); });

$("rename-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const b = books.find(x => x.id === currentBook); if (!b) return;
  const name = $("rename-input").value.trim();
  if (!name) { $("rename-msg").textContent = "Enter a notebook name."; return; }
  if (name === b.name) { stopRename(); return; }
  if (books.some(x => x.id !== b.id && sameSection(x, b) && x.name.toLowerCase() === name.toLowerCase())) {
    $("rename-msg").textContent = "A notebook with this name already exists."; return;
  }
  const oldName = b.name;
  b.name = name;
  try {
    await persist();
    stopRename();
    renderBook();
  } catch {
    b.name = oldName;
    $("rename-msg").textContent = saveFail("the notebook name");
  }
});

$("delete-book").addEventListener("click", async () => {
  const b = books.find(x => x.id === currentBook); if (!canEdit(b)) return;
  const inBook = items.filter(it => it.notebookId === b.id);
  const ok = await showModal({
    title: "Delete this notebook?",
    html: `<span class="quote">${esc(b.name)}</span><span class="warn">${inBook.length ? `Everything inside (${countText(inBook)}) will also be deleted. ` : ""}This can't be undone.</span>`,
    okText: "Delete notebook",
  });
  if (!ok) return;
  items = items.filter(it => it.notebookId !== b.id);
  books = books.filter(x => x.id !== b.id);
  try {
    await persist();
    closeBook();
  } catch {
    items = [...items, ...inBook];
    books = [...books, b];
    await showModal({ title: "Could not delete", html: "The notebook could not be deleted. Try again.", okText: "OK", alert: true });
  }
});


function showMsg(text, isError = false) {
  $("form-msg").textContent = text;
  $("form-msg").classList.toggle("error", isError);
}
function resetForm() {
  $("form").reset(); editingId = null;
  $("save-btn").textContent = `Save ${currentKind}`; $("cancel-btn").hidden = true;
}

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const term = $("f-sentence").value.trim();
  const meaning = $("f-meaning").value.trim();
  if (!canEdit(books.find(x => x.id === currentBook))) return;
  if (currentKind === "passage") {
    if (!term || !$("f-text").value.trim()) { showMsg("Enter both a title and the passage.", true); return; }
  } else if (!term || !meaning) { showMsg(`Enter both a ${currentKind} and its meaning.`, true); return; }
  let word = null;
  if (fieldsOf(currentKind)) {
    if (!wordsReady) { showMsg(WORDS_NOT_READY, true); return; }
    word = {};
    for (const [key, id] of Object.entries(fieldsOf(currentKind))) if ($(id).value.trim()) word[key] = $(id).value.trim();
  }
  let createdItem = null;
  let oldTerm = null;
  let oldMeaning = null;
  let oldWord = null;
  if (editingId) {
    const it = items.find(x => x.id === editingId);
    if (!it) return;
    oldTerm = it.term;
    oldMeaning = it.meaning;
    oldWord = it.word;
    if (word) it.word = word;
    it.term = term; it.meaning = meaning;
    openId = it.id; showMsg(`${upperFirst(currentKind)} updated.`);
  } else {
    if (currentKind === "passage" && bookItems().length) { showMsg("This notebook already has its passage.", true); return; }
    if (items.some(x => x.notebookId === currentBook && kindOf(x) === currentKind && sameKey(currentKind, x.term) === sameKey(currentKind, term))) {
      showMsg(`This ${currentKind} is already in the notebook.`, true); return;
    }
    createdItem = { id: uid(), term, meaning, notebookId: currentBook, createdAt: Date.now() };
    if (word) createdItem.word = word;
    items.push(createdItem);
    showMsg(`${upperFirst(currentKind)} saved.`);
  }
  try {
    await persist();
    resetForm(); renderBook(); $("f-sentence").focus();
  } catch {
    if (editingId) {
      const it = items.find(x => x.id === editingId);
      if (it) {
        it.term = oldTerm;
        it.meaning = oldMeaning;
        if (oldWord) it.word = oldWord;
      }
    } else if (createdItem) {
      items = items.filter(x => x.id !== createdItem.id);
    }
    showMsg(saveFail(`the ${currentKind}`), true);
  }
});
$("cancel-btn").addEventListener("click", () => { resetForm(); showMsg(""); renderBook(); });

function badges(it) {
  const html = (it.review ? `<span class="badge review">Review</span>` : "") + MODES.map(m => [m, MODE_NAMES[m]]).map(([m, name]) => {
    const x = stateOf(it, m);
    return x === "done" ? `<span class="badge done">${name} ✓</span>`
      : x === "wrong" ? `<span class="badge wrong">${name} ✗</span>` : "";
  }).join("");
  return html ? `<span class="badges">${html}</span>` : "";
}

// Các tab, và các chữ trong form theo tab đang mở
function renderTabs(all) {
  const word = currentKind === "word", passage = currentKind === "passage", cards = currentKind === "flashcard";
  for (const kind of ["flashcard", "word", "sentence", "passage"]) $(`tab-${kind}s`).setAttribute("aria-pressed", kind === currentKind);
  for (const [kind, name] of [["word", "Words"], ["sentence", "Sentences"]]) {
    $(`tab-${kind}s`).textContent = `${name} (${all.filter(it => kindOf(it) === kind).length})`;
  }
  // Passage chỉ để đọc, Flashcards chỉ để lật thẻ: không có Learn / Listen / Speak
  for (const id of ["learn-book", "listen-book", "speak-book"]) $(id).hidden = passage || cards;
  $("practise-row").hidden = passage;
  $("progress-row").hidden = passage || cards;
  $("cards").hidden = !cards;
  $("list-sheet").hidden = cards;
  $("book-toolbar").hidden = passage || cards;
  $("book-intro").innerHTML = cards ? `Tap the card to hear it and see its meaning.<span class="keys-hint"> Keyboard: Space to turn, ← and → to change cards.</span>`
    : passage ? "Read the passage with the new words of this lesson."
    : `Tap a ${currentKind} to see its meaning and hear it read aloud.`;
  if (cards) return;
  $("book-editor-title").textContent = passage ? (editingId ? "Edit the passage" : "Add the passage") : `Add ${currentKind}s`;
  $("f-sentence-label").textContent = passage ? "Title" : word ? "English word" : "English sentence";
  $("f-sentence").placeholder = passage ? "The Storm" : word ? "gift" : "I have to complete my English assignment tonight.";
  $("f-meaning-label").textContent = passage ? "Meaning of the title (optional)" : "Meaning";
  $("f-meaning").required = !passage;
  $("f-text").required = passage;
  $("f-meaning").placeholder = passage ? "Cơn bão" : word ? "quà" : "Tối nay tôi phải làm xong bài tập tiếng Anh.";
  $("word-fields").hidden = !word;
  $("passage-fields").hidden = !passage;
  $("csv-label").textContent = passage ? "Or add it from an Excel or CSV file" : `Add many ${currentKind}s from an Excel or CSV file`;
  $("csv-help-words").hidden = !word; $("csv-help-passages").hidden = !passage; $("csv-help-sentences").hidden = word || passage;
  // File mẫu từ vựng có sẵn một dòng đoạn văn
  $("csv-sample").href = word || passage ? "/static/sample_words.csv" : "/static/sample.csv";
  $("csv-sample").download = word || passage ? "sample_words.csv" : "sample.csv";
  $("search").placeholder = `Type a ${currentKind} or meaning`;
}

function renderBook() {
  const b = books.find(x => x.id === currentBook);
  if (!b) { closeBook(); return; }
  $("book-title").textContent = bookTitle(b);
  document.title = b.name + " · My English Notebooks";
  const editable = canEdit(b);
  $("book-library-tag").hidden = !b.library;
  $("book-actions").hidden = !editable || currentKind === "flashcard";
  $("book-editor").hidden = !editable || currentKind === "flashcard";
  if (!editable) stopRename();

  const all = items.filter(it => it.notebookId === b.id);
  const mine = all.filter(it => kindOf(it) === currentKind);
  renderTabs(all);
  if (currentKind === "flashcard") { renderCard(); return; }
  const q = $("search").value.trim().toLowerCase();
  const shown = mine
    .filter(it => !q || it.term.toLowerCase().includes(q) || it.meaning.toLowerCase().includes(q));
  if (currentKind === "passage") {
    // Mỗi sổ một đoạn văn: có rồi thì chỉ sửa, không thêm nữa
    $("book-editor").hidden = !editable || (mine.length > 0 && !editingId);
    $("list").innerHTML = mine.map(it => passageHtml(it, editable)).join("")
      || `<p class="empty">${editable ? "No passage yet. Add it above." : "This notebook has no passage yet."}</p>`;
    return;
  }
  $("count").textContent = mine.length ? countText(mine) : "";
  const doneIn = (m) => mine.filter(it => stateOf(it, m) === "done").length;
  const wrong = mine.filter(it => MODES.some(m => stateOf(it, m) === "wrong")).length;
  const st = bookStatus(mine);
  $("book-progress").innerHTML = mine.length
    ? `<span class="status ${st.cls}">${st.text}</span> Learn ${doneIn("meaning")}/${mine.length} · Listen ${doneIn("listen")}/${mine.length} · Speak ${doneIn("speak")}/${mine.length}${wrong ? ` · ${wrong} to retry` : ""}`
    : "";
  $("reset-progress").hidden = !mine.some(it => it.progress);

  if (!mine.length) {
    $("list").innerHTML = `<p class="empty">${editable ? `No ${currentKind}s yet. Add your first ${currentKind} above.` : `This notebook has no ${currentKind}s yet.`}</p>`;
    return;
  }
  if (!shown.length) { $("list").innerHTML = `<p class="empty">No ${currentKind}s match. Try a different search.</p>`; return; }

  $("list").innerHTML = `
    <ul class="items">
      ${shown.map(it => {
        const open = it.id === openId;
        return `
        <li class="item${open ? " open" : ""}" data-id="${it.id}">
          <button class="sentence" aria-expanded="${open}"><span class="text">${esc(it.term)}${wordTag(it)}</span>${badges(it)}</button>
          <div class="detail" ${open ? "" : "hidden"}>
            <p class="meaning">${esc(it.meaning)}</p>
            <div class="row">
              <button class="icon-btn" data-act="speak">Listen</button>
              <button class="icon-btn" data-act="review">${it.review ? "Remove from review" : "Add to review"}</button>
              ${it.progress ? `<button class="icon-btn" data-act="reset">Reset</button>` : ""}
              ${editable ? `<button class="icon-btn" data-act="edit">Edit</button>
              <button class="icon-btn danger" data-act="delete">Delete</button>` : ""}
            </div>
          </div>
        </li>`;
      }).join("")}
    </ul>`;
}

// Trong đoạn văn, <b>từ mới</b> được in đậm và <br> là xuống dòng; các thẻ khác chỉ hiện như chữ thường
const withLines = (text) => text.replace(/<br\s*\/?>/gi, "\n");
const passageText = (text) => esc(withLines(text)).replace(/&lt;b&gt;(.*?)&lt;\/b&gt;/gis, "<b>$1</b>").replace(/&lt;\/?b&gt;/gi, "");
const passageSpeech = (text) => splitSentences(withLines(text).replace(/<\/?b>/gi, ""));

// Tên đoạn văn, đoạn văn, rồi tới bản dịch (chỉ bản dịch ẩn cho tới khi bấm xem)
function passageHtml(it, editable) {
  const { text, translation } = it.word;
  return `
    <article class="item passage-item" data-id="${it.id}">
      <h2 class="passage-title" lang="en">${esc(it.term)}</h2>
      <p class="passage" lang="en">${passageText(text)}</p>
      ${it.meaning || translation ? `<details class="passage-meaning"><summary>Show meaning</summary>
        <div class="meaning">${it.meaning ? `<b>${esc(it.meaning)}</b>` : ""}${translation ? `<p>${passageText(translation)}</p>` : ""}</div>
      </details>` : ""}
      <div class="row">
        <button class="icon-btn" data-act="speak">Listen</button>
        <button class="icon-btn" data-act="stop">Stop</button>
        ${editable ? `<button class="icon-btn" data-act="edit">Edit</button>
        <button class="icon-btn danger" data-act="delete">Delete</button>` : ""}
      </div>
    </article>`;
}

$("list").addEventListener("click", (e) => {
  const li = e.target.closest(".item"); if (!li) return;
  const it = items.find(x => x.id === li.dataset.id); if (!it) return;
  if (e.target.closest("button.sentence")) { openId = openId === it.id ? null : it.id; renderBook(); return; }
  const act = e.target.closest("button[data-act]")?.dataset.act;
  if (act === "speak") speak(it.word?.text ? passageSpeech(it.word.text) : it.term);
  if (act === "stop" && synth) synth.cancel();
  // Tiến độ là của riêng mỗi người, nên câu trong Library cũng reset được
  if (act === "reset") resetSentence(it);
  // Danh sách ôn tập cũng là của riêng mỗi người
  if (act === "review") toggleReview(it).then(renderBook);
  if (!canEdit(books.find(b => b.id === it.notebookId))) return;
  if (act === "edit") {
    editingId = it.id;
    $("f-sentence").value = it.term; $("f-meaning").value = it.meaning;
    if (it.word) for (const [key, id] of Object.entries(fieldsOf(kindOf(it)))) $(id).value = it.word[key] || "";
    $("word-fields").open = !!it.word;
    if (currentKind === "passage") renderBook(); // hiện form, đang ẩn vì sổ đã có đoạn văn
    $("book-editor").open = true;
    $("save-btn").textContent = "Save changes"; $("cancel-btn").hidden = false; showMsg("");
    $("form").scrollIntoView({ behavior: "smooth", block: "start" });
    $("f-sentence").focus({ preventScroll: true });
  }
  if (act === "delete") deleteSentence(it);
});
$("search").addEventListener("input", renderBook);

$("reset-progress").addEventListener("click", async () => {
  const b = books.find(x => x.id === currentBook); if (!b) return;
  const ok = await showModal({
    title: "Reset progress?",
    html: `All ${currentKind}s in this notebook will be marked as not done, for Learn, Listen and Speak.<span class="quote">${esc(b.name)}</span>`,
    okText: "Reset",
  });
  if (!ok) return;
  const mine = bookItems();
  const saved = mine.map(it => it.progress);
  mine.forEach(it => delete it.progress);
  try { await persist(); }
  catch {
    mine.forEach((it, i) => { if (saved[i]) it.progress = saved[i]; });
    await showModal({ title: "Could not reset", html: "The progress could not be reset. Try again.", okText: "OK", alert: true });
  }
  renderBook();
});

// Xoá tiến độ Learn / Listen / Speak của một câu
async function resetSentence(it) {
  const ok = await showModal({
    title: `Reset this ${kindOf(it)}?`,
    html: `It will be marked as not done for Learn, Listen and Speak.<span class="quote">${esc(it.term)}</span>`,
    okText: "Reset",
  });
  if (!ok) return;
  const saved = it.progress;
  delete it.progress;
  try { await persist(); }
  catch {
    it.progress = saved;
    await showModal({ title: "Could not reset", html: saveFail("the progress"), okText: "OK", alert: true });
  }
  renderBook();
}

async function deleteSentence(it) {
  const ok = await showModal({
    title: `Delete this ${kindOf(it)}?`,
    html: `This will remove it from the notebook.<span class="quote">${esc(it.term)}</span>`,
    okText: "Delete",
  });
  if (!ok) return;
  const before = items;
  items = items.filter(x => x.id !== it.id);
  try {
    await persist();
    if (editingId === it.id) resetForm();
    if (openId === it.id) openId = null;
  } catch {
    items = before;
    await showModal({ title: "Could not delete", html: `The ${kindOf(it)} could not be deleted. Try again.`, okText: "OK", alert: true });
  }
  renderBook();
}
