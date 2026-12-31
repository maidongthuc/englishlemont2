// Flashcards tab of a notebook: turn a card over to hear it and see its meaning and example; nothing is saved
/* ---------- Flashcards ---------- */
let deck = [], cardIndex = 0, cardTurned = false;

// Thẻ là các từ của sổ; sổ không có từ nào thì dùng các câu. Thứ tự theo công tắc Random
function dealCards() {
  const mine = items.filter(it => it.notebookId === currentBook);
  const words = mine.filter(it => kindOf(it) === "word");
  deck = arrange(words.length ? words : mine.filter(it => kindOf(it) === "sentence"));
  cardIndex = 0; cardTurned = false;
}

// Câu ví dụ của một từ. File CSV thêm từ rồi tới câu của nó, nên câu đứng ngay sau từ, thêm cùng lúc, là câu của từ đó;
// không có thì tìm câu trong sổ có chứa từ (kể cả dạng thêm đuôi: adopted, inches)
function exampleOf(it) {
  if (kindOf(it) !== "word") return null;
  const mine = items.filter(x => x.notebookId === it.notebookId);
  const sentences = mine.filter(x => kindOf(x) === "sentence");
  const after = mine[mine.indexOf(it) + 1];
  const own = after && kindOf(after) === "sentence" && Math.abs(after.createdAt - it.createdAt) < 1000 ? after : null;
  const plain = (s) => s.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), term = plain(it.term.trim());
  const has = (pattern) => { const re = new RegExp(`(^|[^\\p{L}])${pattern}($|[^\\p{L}])`, "iu"); return (x) => re.test(x.term); };
  const exact = has(term), inflected = has(`(${term}|${term.replace(/[ey]$/, "")})(s|es|d|ed|ing|r|er|st|est|ies|ied|ier|iest)`);
  if (own && (exact(own) || inflected(own))) return own;
  return sentences.find(exact) || sentences.find(inflected) || own;
}

// Mặt trước: từ, phiên âm, từ loại; mặt sau: nghĩa, từ, câu ví dụ và nghĩa của câu
function renderCard() {
  $("card-area").hidden = !deck.length;
  $("cards-empty").hidden = !!deck.length;
  if (!deck.length) return;
  const it = deck[cardIndex], text = cardTurned ? it.meaning : it.term;
  const sub = cardTurned ? it.term : [it.word?.ipa, it.word?.pos].filter(Boolean).join(" · ");
  $("card").classList.toggle("back-side", cardTurned);
  $("card").innerHTML = `<span class="card-main${text.length > 24 ? " long" : ""}">${esc(text)}</span>`
    + (sub ? `<span class="card-sub">${esc(sub)}</span>` : "");
  const example = cardTurned && exampleOf(it);
  if (example) $("card").insertAdjacentHTML("beforeend", `<span class="card-example"><b lang="en">${esc(example.term)}</b><span>${esc(example.meaning)}</span></span>`);
  $("card-count").textContent = `${cardIndex + 1} / ${deck.length}`;
  $("card-prev").disabled = cardIndex === 0;
  $("card-next").textContent = cardIndex + 1 < deck.length ? "Next ›" : "Start again";
}

function turnCard() {
  cardTurned = !cardTurned;
  renderCard();
  // Hiện nghĩa thì đọc từ (không đọc câu ví dụ)
  if (cardTurned) speak(deck[cardIndex].term);
  else if (synth) synth.cancel();
  // Chạy lại hiệu ứng lật cho mỗi lần bấm
  $("card").classList.remove("turning");
  void $("card").offsetWidth;
  $("card").classList.add("turning");
}
function moveCard(step) {
  const next = cardIndex + step;
  if (next < 0) return;
  if (synth) synth.cancel();
  if (next < deck.length) { cardIndex = next; cardTurned = false; } else dealCards();
  $("card").classList.remove("turning");
  renderCard();
  $("card").focus({ preventScroll: true }); // để phím Space lật thẻ mới
}

$("card").addEventListener("click", turnCard);
$("card-prev").addEventListener("click", () => moveCard(-1));
$("card-next").addEventListener("click", () => moveCard(1));
$("learn-random").addEventListener("change", () => {
  if (currentKind === "flashcard") { if (synth) synth.cancel(); dealCards(); renderCard(); }
});
document.addEventListener("keydown", (e) => {
  if ($("view-book").hidden || currentKind !== "flashcard" || !deck.length) return;
  if (e.ctrlKey || e.altKey || e.metaKey || e.target.closest("input, textarea, dialog")) return;
  if (e.key === "ArrowRight" && cardIndex + 1 < deck.length) moveCard(1);
  else if (e.key === "ArrowLeft") moveCard(-1);
  else if (e.key === " " && !e.target.closest("button, a, summary")) { e.preventDefault(); turnCard(); }
});
