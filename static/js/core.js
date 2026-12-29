// Shared state and helpers used by every other script (they are loaded in order, see index.html)
const COLORS = ["#ffd84d", "#9cc9f5", "#f5b0b0", "#a8dcc1", "#c9b6f2", "#ffb877"];

let items = [];   // {id, term, meaning, notebookId, createdAt, word?: {ipa?, pos?}, progress?: {meaning?, listen?: "done"|"wrong"}}
let books = [];   // {id, kind:"notebook", name, color, createdAt, library?: true}
let isAdmin = false;
let wordsReady = false; // database đã chạy supabase.sql mới, lưu được từ vựng
let currentBook = null, editingId = null, openId = null;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
// Sổ trong Library chỉ admin sửa được; ai đăng nhập cũng học được
const canEdit = (b) => !!b && (!b.library || isAdmin);

/* ---------- Đọc ---------- */
const synth = window.speechSynthesis;
function speak(text, rate = 0.9) {
  if (!synth || !text) return;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const vs = synth.getVoices();
  const v = vs.find(v => v.lang === "en-GB") || vs.find(v => /^en/i.test(v.lang));
  if (v) u.voice = v;
  u.lang = v ? v.lang : "en-GB";
  u.rate = rate;
  synth.speak(u);
}
if (synth) synth.getVoices();

/* ---------- Popup (thay cho confirm/alert của trình duyệt) ---------- */
// Trả về true nếu bấm nút OK, false nếu Cancel / Esc / bấm ra ngoài
function showModal({ title, html, okText = "OK", alert = false, danger = !alert }) {
  const dlg = $("modal");
  $("modal-title").textContent = title;
  $("modal-text").innerHTML = html;
  $("modal-ok").textContent = okText;
  $("modal-ok").classList.toggle("danger-btn", danger);
  $("modal-cancel").hidden = alert;
  dlg.returnValue = "";
  return new Promise(resolve => {
    dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok"), { once: true });
    dlg.showModal();
    (alert ? $("modal-ok") : $("modal-cancel")).focus();
  });
}
$("modal").addEventListener("click", (e) => {
  const r = $("modal").getBoundingClientRect();
  const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  if (e.target === $("modal") && outside) $("modal").close("cancel");
});

/* ---------- Tiến độ ---------- */
// Mỗi câu có trạng thái riêng cho Learn (meaning), Listen và Speak: "done" = đúng ngay lần đầu, "wrong" = sai, không có = chưa làm
const MODES = ["meaning", "listen", "speak"];
const MODE_NAMES = { meaning: "Learn", listen: "Listen", speak: "Speak" };
const stateOf = (it, mode) => it.progress?.[mode];
const isPending = (it, mode) => stateOf(it, mode) !== "done";
function bookStatus(list) {
  const slots = list.flatMap(it => MODES.map(m => stateOf(it, m)));
  if (list.length && slots.every(x => x === "done")) return { cls: "done", text: "Done" };
  if (slots.some(Boolean)) return { cls: "doing", text: "In progress" };
  return { cls: "todo", text: "Not started" };
}

// Tiến độ của nhiều mục: mỗi mục tính cả ba cách học. Trả về [đã xong, tổng]
const progressOf = (list) => [list.reduce((n, it) => n + MODES.filter(m => stateOf(it, m) === "done").length, 0), list.length * MODES.length];

// Lát chanh 8 múi: xong tới đâu múi đầy tới đó (có làm là đầy ít nhất một múi, xong hết mới đủ 8)
function lemonSlice(done, all) {
  const full = !all || !done ? 0 : done >= all ? 8 : Math.max(1, Math.floor(8 * done / all));
  const wedges = Array.from({ length: 8 }, (_, i) =>
    `<path class="${i < full ? "full" : ""}" d="M50 41 L41 18 A33 33 0 0 1 59 18 Z" transform="rotate(${i * 45 + 22.5} 50 50)"/>`).join("");
  return `<svg class="slice" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="46"/>${wedges}</svg>`;
}

/* ---------- Trang và màn hình ---------- */
// Home, TOEIC Listening, Practice tests and Vocabulary are separate pages. Inside a page, each screen has its own address
// (/toeic/2027/1/part-3), so Back, reload and links work. Every page defines startPage(), and route() to open the current address.
function showView(name) {
  for (const s of document.querySelectorAll("main > section")) s.hidden = s.id !== `view-${name}`;
  window.scrollTo(0, 0);
}
function setPath(path) { if (location.pathname !== path) history.pushState(null, "", path); }
const pathParts = () => location.pathname.split("/").slice(2).filter(Boolean).map(decodeURIComponent);
window.addEventListener("popstate", () => { if (typeof route === "function" && pageReady) route(); });
let pageReady = false;
let userId = "preview";   // tên ngăn lưu trong trình duyệt này
let signedIn = false;     // đã đăng nhập: lưu tiến độ vào Supabase
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/* ---------- Từ và câu ---------- */
// Một sổ chứa cả từ lẫn câu; mục có "word" là từ, không có là câu
const kindOf = (it) => it.word ? "word" : "sentence";
// "22 words · 10 sentences"; chỉ ghi loại nào có
function countText(list) {
  const words = list.filter(it => it.word).length, sentences = list.length - words;
  return [words && plural(words, "word"), (sentences || !words) && plural(sentences, "sentence")].filter(Boolean).join(" · ");
}
