// Vocabulary page: the Library, My notebooks or Review, and each area's shelf
/* ---------- Chọn khu: Library hoặc My notebooks ---------- */
let currentArea = null; // "library" | "mine" | null (đang ở màn hình chọn)

// kind: "word" | "sentence" | "passage" | "flashcard"; bỏ trống thì mở tab nào có nội dung
const bookPath = (id, kind) => `/vocabulary/book/${encodeURIComponent(id)}${kind ? `/${kind}s` : ""}`;
// /vocabulary, /vocabulary/library[/a1], /vocabulary/mine[/a1], /vocabulary/review hoặc /vocabulary/book/<id>[/words | /sentences | /passages | /flashcards]
function route() {
  stopSounds();
  const [where, id, tab] = pathParts();
  if (where === "library" || where === "mine") openArea(where, id);
  else if (where === "review") openReview();
  else if (where === "book" && books.some(b => b.id === id)) openBook(id, { words: "word", sentences: "sentence", passages: "passage", flashcards: "flashcard" }[tab]);
  else showVocab();
}
async function startPage() {
  await loadData();
  if (loadFailed) showLoadError();
  route();
}

function showVocab() {
  setPath("/vocabulary");
  currentArea = null;
  showView("vocab");
  document.title = "My English Notebooks";
  renderShelf();
}

const AREA_NAMES = { library: "Library", mine: "My notebooks" };
let currentGroup = null; // bộ đang mở trong khu, vd. "a1"; null: đang xem các bộ

// "a1 - lesson 3" -> bộ A1, bài "Lesson 3"; "Youtube - 8000 sentence - lesson 1" -> bộ "Youtube - 8000 sentence".
// "topic - family" -> bộ Topic, bài "Family" (gạch ngang phải có khoảng trắng hai bên, để "T-shirt" không bị tách).
// Tên không theo dạng này thì không thuộc bộ nào
const upperFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function groupOf(b) {
  const name = (b?.name || "").trim();
  const level = name.match(/^([abc][12])(?![\p{L}\p{N}])[\s\-–—:.|]*(.*)$/iu);
  if (level) return { key: level[1].toLowerCase(), name: level[1].toUpperCase(), lesson: upperFirst(level[2] || name) };
  const series = name.match(/^(.*[^\s\-–—:.|])[\s\-–—:.|]+((?:lesson|unit|day|chapter|bài)\s*\d.*)$/iu)
    || name.match(/^(.*?\S)\s+[-–—]\s+(\S.*)$/u);
  return series && { key: series[1].toLowerCase(), name: upperFirst(series[1]), lesson: upperFirst(series[2]) };
}
// "a1 - lesson 3" hiện là "A1 · Lesson 3"
function bookTitle(b) {
  const g = groupOf(b);
  return g ? (g.lesson.toLowerCase() === b.name.trim().toLowerCase() ? g.lesson : `${g.name} · ${g.lesson}`) : b.name;
}
const byName = (a, b) => a.localeCompare(b, "vi", { sensitivity: "base", numeric: true });
const areaBooks = (area) => books.filter(b => !!b.library === (area === "library"));

// group: mở luôn một bộ, vd. "a1"; bộ không còn sổ nào thì về danh sách bộ
function openArea(area, group = null) {
  currentArea = area;
  currentGroup = areaBooks(area).some(b => groupOf(b)?.key === group) ? group : null;
  setPath(`/vocabulary/${area}${currentGroup ? `/${encodeURIComponent(currentGroup)}` : ""}`);
  $("book-msg").textContent = "";
  $("book-form").reset();
  $("new-book-box").open = area === "mine" && !areaBooks(area).length;
  showView("shelf");
  renderShelf();
}

$("go-library").addEventListener("click", () => openArea("library"));
$("go-mine").addEventListener("click", () => openArea("mine"));
$("shelf-back").addEventListener("click", () => currentGroup ? openArea(currentArea) : showVocab());

/* ---------- Các bộ và các sổ ---------- */
function renderShelf() {
  $("admin-tag").hidden = !isAdmin;
  $("library-choice-text").textContent = isAdmin
    ? "Lessons for everyone. You are an admin: you can add and edit them."
    : "Lessons prepared for everyone. Your progress is your own.";
  $("library-count").textContent = areaCount(areaBooks("library"));
  $("mine-count").textContent = areaCount(areaBooks("mine"));
  $("review-count").textContent = countText(items.filter(it => it.review));
  if (!currentArea) return;

  const library = currentArea === "library", all = areaBooks(currentArea);
  const groups = new Map(), loose = [];
  for (const b of all) {
    const g = groupOf(b);
    if (!g) loose.push(b);
    else if (groups.has(g.key)) groups.get(g.key).books.push(b);
    else groups.set(g.key, { ...g, books: [b] });
  }
  const open = groups.get(currentGroup);
  $("shelf-back").textContent = open ? `‹ ${AREA_NAMES[currentArea]}` : "‹ Vocabulary";
  $("shelf-title").textContent = open ? open.name : AREA_NAMES[currentArea];
  $("shelf-help").textContent = open ? areaCount(open.books)
    : library ? "Choose a level, then a lesson. Your progress is your own." : "Only you can see these.";
  document.title = `${open ? open.name : AREA_NAMES[currentArea]} · My English Notebooks`;
  $("new-book-box").hidden = library && !isAdmin;
  $("b-name").placeholder = open ? `${open.name} - ${open.books.some(b => /\d/.test(groupOf(b).lesson)) ? `Lesson ${open.books.length + 1}` : "New lesson"}` : library ? "A2 - Lesson 1" : "Everyday conversation";

  $("levels").hidden = !!open || !groups.size;
  $("levels").innerHTML = open ? "" : [...groups.values()].sort((a, b) => byName(a.name, b.name)).map((g, i) => {
    const ids = new Set(g.books.map(b => b.id)), mine = items.filter(it => ids.has(it.notebookId));
    return `
      <button type="button" class="level tint-${["mint", "sky", "peach", "lilac"][i % 4]}" data-group="${esc(g.key)}">
        <span class="level-name${g.name.length > 8 ? " long" : g.name.length > 3 ? " mid" : ""}">${esc(g.name)}</span>
        ${lemonSlice(...progressOf(mine))}
        <span class="level-text"><b>${plural(g.books.length, "lesson")}</b><span>${countText(mine)}</span></span>
      </button>`;
  }).join("");
  const shown = open ? open.books : loose;
  $("shelf-other").hidden = !!open || !groups.size || !loose.length;
  $("shelf").innerHTML = shown.length ? [...shown].sort((a, b) => byName(a.name, b.name)).map(b => bookHtml(b, open)).join("")
    : groups.size ? "" : `<p class="empty">${!library ? "You don't have any notebooks yet. Enter a name below to create the first one."
      : isAdmin ? "The Library is empty. Add the first notebook below." : "The Library is empty for now."}</p>`;
}

function bookHtml(b, inGroup) {
  const mine = items.filter(it => it.notebookId === b.id), st = bookStatus(mine);
  return `
    <button type="button" class="book" data-id="${b.id}">
      <span class="book-text"><span class="book-name">${esc(inGroup ? groupOf(b).lesson : b.name)}</span>
        <span class="book-count">${countText(mine)}</span>
        ${mine.length && !mine.some(canPractise) ? "" : `<span class="status ${st.cls}">${st.text}</span>`}</span>
      ${lemonSlice(...progressOf(mine))}
    </button>`;
}

// Tên sổ không trùng trong cùng một khu (Library hoặc My notebooks)
const sameSection = (a, b) => !!a.library === !!b.library;

$("book-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("b-name").value.trim(), msg = $("book-msg"), library = currentArea === "library";
  msg.classList.remove("error");
  if (!name || (library && !isAdmin)) return;
  if (books.some(b => sameSection(b, { library }) && b.name.toLowerCase() === name.toLowerCase())) {
    msg.textContent = "A notebook with this name already exists."; msg.classList.add("error"); return;
  }
  const b = { id: uid(), kind: "notebook", name, color: COLORS[books.length % COLORS.length], createdAt: Date.now() };
  if (library) b.library = true;
  books.push(b);
  try {
    await persist();
    $("book-form").reset();
    // Sổ mới thuộc bộ khác thì mở bộ đó để thấy ngay
    const group = groupOf(b)?.key || null;
    if (group !== currentGroup) openArea(currentArea, group); else renderShelf();
    msg.textContent = `Created “${name}”.`;
  } catch {
    books = books.filter(x => x.id !== b.id);
    msg.textContent = saveFail("the notebook");
    msg.classList.add("error");
  }
});

$("levels").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-group]");
  if (btn) openArea(currentArea, btn.dataset.group);
});
$("shelf").addEventListener("click", (e) => {
  const btn = e.target.closest(".book");
  if (btn) openBook(btn.dataset.id);
});
