// Inside a notebook: rename, delete, add / edit / delete sentences, reset progress
/* ---------- Trong sổ tay ---------- */
let currentKind = "sentence"; // tab đang mở: "word" | "sentence"

// Chi tiết của một từ: tên trong it.word -> ô nhập trong form
const WORD_FIELDS = { ipa: "f-ipa", pos: "f-pos" };

// Để so trùng trong một sổ. Câu: bỏ qua hoa thường, dấu câu, khoảng trắng thừa; từ: chỉ bỏ qua hoa thường ("re-sign" khác "resign")
const sameKey = (kind, term) => (kind === "sentence" && normalize(term)) || term.trim().toLowerCase();

// Phiên âm và từ loại, hiện ngay sau từ
function wordTag(it) {
  const text = [it.word?.ipa, it.word?.pos].filter(Boolean).join(" · ");
  return text ? ` <span class="word-tag">${esc(text)}</span>` : "";
}
// kind bỏ trống: mở Sentences, trừ khi sổ chỉ có từ
function openBook(id, kind) {
  currentBook = id; openId = null; editingId = null;
  setPath(bookPath(id, kind));
  const kinds = new Set(items.filter(it => it.notebookId === id).map(kindOf));
  currentKind = kind || (kinds.has("word") && !kinds.has("sentence") ? "word" : "sentence");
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
  currentBook = null;
  $("view-book").hidden = true;
  document.title = "My English Notebooks";
  openArea(currentArea || "mine", currentGroup);
}
$("back").addEventListener("click", closeBook);
$("tab-words").addEventListener("click", () => openBook(currentBook, "word"));
$("tab-sentences").addEventListener("click", () => openBook(currentBook, "sentence"));

// Database cũ chưa có cột từ vựng: lưu vào sẽ mất phiên âm, từ loại nên không cho lưu
const WORDS_NOT_READY = "Words can't be saved yet: run the new supabase.sql in the Supabase SQL Editor, then reload this page.";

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
  if (!term || !meaning) { showMsg(`Enter both a ${currentKind} and its meaning.`, true); return; }
  let word = null;
  if (currentKind === "word") {
    if (!wordsReady) { showMsg(WORDS_NOT_READY, true); return; }
    word = {};
    for (const [key, id] of Object.entries(WORD_FIELDS)) if ($(id).value.trim()) word[key] = $(id).value.trim();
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
    openId = it.id; showMsg(currentKind === "word" ? "Word updated." : "Sentence updated.");
  } else {
    if (items.some(x => x.notebookId === currentBook && kindOf(x) === currentKind && sameKey(currentKind, x.term) === sameKey(currentKind, term))) {
      showMsg(`This ${currentKind} is already in the notebook.`, true); return;
    }
    createdItem = { id: uid(), term, meaning, notebookId: currentBook, createdAt: Date.now() };
    if (word) createdItem.word = word;
    items.push(createdItem);
    showMsg(currentKind === "word" ? "Word saved." : "Sentence saved.");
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
$("cancel-btn").addEventListener("click", () => { resetForm(); showMsg(""); });

function badges(it) {
  const html = (it.review ? `<span class="badge review">Review</span>` : "") + MODES.map(m => [m, MODE_NAMES[m]]).map(([m, name]) => {
    const x = stateOf(it, m);
    return x === "done" ? `<span class="badge done">${name} ✓</span>`
      : x === "wrong" ? `<span class="badge wrong">${name} ✗</span>` : "";
  }).join("");
  return html ? `<span class="badges">${html}</span>` : "";
}

// Tab Words / Sentences và các chữ trong form theo tab đang mở
function renderTabs(all) {
  const word = currentKind === "word";
  const n = all.filter(it => it.word).length;
  $("tab-words").textContent = `Words (${n})`;
  $("tab-sentences").textContent = `Sentences (${all.length - n})`;
  $("tab-words").setAttribute("aria-pressed", word);
  $("tab-sentences").setAttribute("aria-pressed", !word);
  $("book-intro").textContent = `Tap a ${currentKind} to see its meaning and hear it read aloud.`;
  $("book-editor-title").textContent = `Add ${currentKind}s`;
  $("f-sentence-label").textContent = word ? "English word" : "English sentence";
  $("f-sentence").placeholder = word ? "gift" : "I have to complete my English assignment tonight.";
  $("f-meaning").placeholder = word ? "quà" : "Tối nay tôi phải làm xong bài tập tiếng Anh.";
  $("word-fields").hidden = !word;
  $("csv-label").textContent = `Add many ${currentKind}s from a CSV file`;
  $("csv-help-words").hidden = !word; $("csv-help-sentences").hidden = word;
  $("csv-sample").href = word ? "/static/sample_words.csv" : "/static/sample.csv";
  $("csv-sample").download = word ? "sample_words.csv" : "sample.csv";
  $("search").placeholder = `Type a ${currentKind} or meaning`;
}

function renderBook() {
  const b = books.find(x => x.id === currentBook);
  if (!b) { closeBook(); return; }
  $("book-title").textContent = bookTitle(b);
  document.title = b.name + " · My English Notebooks";
  const editable = canEdit(b);
  $("book-library-tag").hidden = !b.library;
  $("book-actions").hidden = !editable;
  $("book-editor").hidden = !editable;
  if (!editable) stopRename();

  const all = items.filter(it => it.notebookId === b.id);
  const mine = all.filter(it => kindOf(it) === currentKind);
  renderTabs(all);
  const q = $("search").value.trim().toLowerCase();
  const shown = mine
    .filter(it => !q || it.term.toLowerCase().includes(q) || it.meaning.toLowerCase().includes(q));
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

$("list").addEventListener("click", (e) => {
  const li = e.target.closest(".item"); if (!li) return;
  const it = items.find(x => x.id === li.dataset.id); if (!it) return;
  if (e.target.closest("button.sentence")) { openId = openId === it.id ? null : it.id; renderBook(); return; }
  const act = e.target.closest("button[data-act]")?.dataset.act;
  if (act === "speak") speak(it.term);
  // Tiến độ là của riêng mỗi người, nên câu trong Library cũng reset được
  if (act === "reset") resetSentence(it);
  // Danh sách ôn tập cũng là của riêng mỗi người
  if (act === "review") toggleReview(it).then(renderBook);
  if (!canEdit(books.find(b => b.id === it.notebookId))) return;
  if (act === "edit") {
    editingId = it.id;
    $("f-sentence").value = it.term; $("f-meaning").value = it.meaning;
    if (it.word) for (const [key, id] of Object.entries(WORD_FIELDS)) $(id).value = it.word[key] || "";
    $("word-fields").open = !!it.word;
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
