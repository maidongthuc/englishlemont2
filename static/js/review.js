// Review: each person's own list of sentences to practise again, from any notebook
/* ---------- Ôn tập ---------- */
const reviewItems = () => items.filter(it => it.review);

// Thêm / bỏ một câu khỏi danh sách ôn tập; trả về true nếu lưu được
async function toggleReview(it) {
  const was = !!it.review;
  if (was) delete it.review; else it.review = true;
  try {
    await persist();
    return true;
  } catch {
    if (was) it.review = true; else delete it.review;
    await showModal({ title: "Could not save", html: esc(saveFail("the review list")), okText: "OK", alert: true });
    return false;
  }
}

function openReview() {
  currentArea = null;
  $("view-home").hidden = true; $("view-review").hidden = false;
  $("review-msg").textContent = "";
  document.title = "Review · My English Notebooks";
  renderReview();
  window.scrollTo(0, 0);
}

function renderReview() {
  const list = reviewItems();
  const n = list.length;
  $("review-total").textContent = n ? `${n} ${n === 1 ? "sentence" : "sentences"}` : "";
  for (const id of ["review-learn", "review-listen", "review-speak"]) $(id).disabled = !n;
  if (!n) {
    $("review-list").innerHTML = `<p class="empty">Nothing to review yet. Open a notebook, tap a sentence and choose “Add to review”.</p>`;
    return;
  }
  const bookName = (it) => books.find(b => b.id === it.notebookId)?.name || "";
  $("review-list").innerHTML = `
    <ul class="items">
      ${list.map(it => `
        <li class="review-item" data-id="${it.id}">
          <div class="review-text">
            <span class="review-term">${esc(it.term)}</span>
            <span class="review-meaning">${esc(it.meaning)}</span>
            <span class="review-from">${esc(bookName(it))}</span>
          </div>
          <div class="row">
            <button class="icon-btn" data-act="speak">Listen</button>
            <button class="icon-btn danger" data-act="remove">Remove</button>
          </div>
        </li>`).join("")}
    </ul>`;
}

$("review-list").addEventListener("click", async (e) => {
  const li = e.target.closest(".review-item"); if (!li) return;
  const it = items.find(x => x.id === li.dataset.id); if (!it) return;
  const act = e.target.closest("button[data-act]")?.dataset.act;
  if (act === "speak") speak(it.term);
  if (act === "remove" && await toggleReview(it)) {
    $("review-msg").textContent = `Removed “${it.term}” from review.`;
    renderReview();
  }
});

// Ôn tập luôn học tất cả câu trong danh sách
function startReview(mode) {
  learnSource = "review";
  startLearn(reviewItems(), mode);
}
$("review-learn").addEventListener("click", () => startReview("meaning"));
$("review-listen").addEventListener("click", () => startReview("listen"));
$("review-speak").addEventListener("click", () => startReview("speak"));

$("go-review").addEventListener("click", openReview);
$("review-back").addEventListener("click", showHome);
