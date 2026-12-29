// Checking typed answers, letter hints and the "correct" sound: used by Learn (vocabulary) and TOEIC Listening
// Nhạc khi trả lời đúng: 3 nốt đi lên (Đô - Mi - Sol), tạo bằng Web Audio, không cần file mp3
let audioCtx = null;
function playCorrect() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const t0 = audioCtx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;
      const t = t0 + i * 0.11;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + (i === 2 ? 0.5 : 0.18));
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + 0.55);
    });
  } catch {}
}

// So sánh không phân biệt hoa thường, dấu câu và khoảng trắng thừa
// Ký tự đặc biệt (dấu câu, ', -, ...) không bắt lỗi: bỏ đi rồi mới so sánh.
// sep = "" : "don't" -> "dont";  sep = " " : "well-known" -> "well known"
const normalize = (s, sep = "") => String(s).toLowerCase()
  .replace(/[^\p{L}\p{N}\s]/gu, sep)
  .replace(/\s+/g, " ").trim();
// Số viết bằng chữ số hay bằng chữ đều đúng: nhận dạng giọng nói nghe "one minute" sẽ viết "1 minute"
const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
  "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const ORDINALS = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };
function numberWords(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : "");
  if (n < 1000) return ONES[Math.floor(n / 100)] + " hundred" + (n % 100 ? " " + numberWords(n % 100) : "");
  for (const [size, name] of [[1e9, "billion"], [1e6, "million"], [1e3, "thousand"]]) {
    if (n >= size) return numberWords(Math.floor(n / size)) + " " + name + (n % size ? " " + numberWords(n % size) : "");
  }
}
// "21st" -> "twenty first", "1,000" (đã bỏ dấu phẩy) -> "one thousand"; "one hundred and five" = "one hundred five"
const spellNumbers = (s) => s
  .replace(/\b(\d{1,12})(st|nd|rd|th)?\b/g, (m, digits, suffix) => {
    const words = numberWords(Number(digits));
    if (!suffix) return words;
    return words.replace(/\w+$/, (w) => ORDINALS[w] || (w.endsWith("y") ? w.slice(0, -1) + "ieth" : w + "th"));
  })
  .replace(/\b(hundred|thousand|million|billion) and\b/g, "$1");
// Khoảng trắng cũng không bắt lỗi: "school work" = "schoolwork"
// Cách viết Anh - Anh cũng đúng: favourite, metres, organise, cancelled
const BRITISH = [[/\b(col|fav|hon|lab|neighb|hum|harb|flav|rum)our/g, "$1or"], [/\b(cent|theat|kilomet|centimet|millimet|met|lit)re(s?)\b/g, "$1er$2"],
  [/\b(organ|final|real|recogn|apolog|special|custom|summar|modern|author|priorit|emphas|minim|maxim|util)is(e|es|ed|er|ers|ing|ation|ations)\b/g, "$1iz$2"],
  [/\btyre(s?)\b/g, "tire$1"], [/\btonne(s?)\b/g, "ton$1"],
  [/\b(cancel|travel|label|model)l(ed|ing|er|ers)\b/g, "$1$2"]];
const american = (s) => BRITISH.reduce((t, [from, to]) => t.replace(from, to), s);
// Dấu của chữ (café = cafe), "50%" = "50 percent", "4 pm" = "4:00 P.M.", OK = okay, Mr. = mister, "BITE 50" = "BITE50" cũng không bắt lỗi
const fold = (s) => String(s).normalize("NFD").replace(/\p{M}/gu, "");
const squash = (s) => american(spellNumbers(normalize(fold(s).replace(/%/g, " percent").replace(/&/g, " and ").replace(/(\d)([ap]\.?m\b)/gi, "$1 $2")
  .replace(/\b(\d{1,2}):00\b/g, "$1").replace(/\b(\d{1,2})[:.](\d\d)\b/g, "$1 $2").replace(/\$([\d,]+)/g, "$1 dollars").replace(/([a-z])(\d)/gi, "$1 $2"))))
  .replace(/\ba (hundred|thousand|million)\b/g, "one $1")
  .replace(/\bokay\b/g, "ok").replace(/\bmister\b/g, "mr").replace(/\bdoctor\b/g, "dr").replace(/\bsaint\b/g, "st").replace(/\bdollars\b/g, "dollar").replace(/ /g, "");
const isCorrect = (ans, term) => squash(ans) === squash(term);

// Gợi ý: mỗi chữ cái là *, gõ đúng từ đầu từ đến đâu thì hiện chữ đến đó
const isLetter = (ch) => /[\p{L}\p{N}]/u.test(ch);
const sameChar = (a, b) => a != null && fold(a).toLowerCase() === fold(b).toLowerCase();

// Ẩn/hiện gợi ý, nhớ lựa chọn trên trình duyệt này
let hintOn = true;
try { hintOn = localStorage.getItem("hintOn") !== "0"; } catch {}
function toggleHint() {
  hintOn = !hintOn;
  try { localStorage.setItem("hintOn", hintOn ? "1" : "0"); } catch {}
}

// Trả về từng từ, mỗi chữ cái có: ch, key, shown (đã gõ đúng hoặc đã được gợi ý)
function maskWords(term, value, hinted, showAll) {
  const words = term.trim().split(/\s+/);
  const typed = value.trim().split(/\s+/).map(w => Array.from(w).filter(isLetter));
  return words.map((w, wi) => {
    let li = 0, ok = true; // gặp chữ sai thì các chữ sau trong từ đó không hiện nữa
    return Array.from(w).map(ch => {
      if (!isLetter(ch)) return { ch, letter: false };
      ok = ok && sameChar(typed[wi]?.[li], ch);
      const key = `${wi}:${li++}`;
      return { ch, letter: true, key, typed: ok, shown: showAll || ok || hinted.has(key) };
    });
  });
}

const maskHtml = (cells, showAll) => cells.map(w => `<span class="w">${w.map(c =>
    !c.letter ? `<span class="sp">${esc(c.ch)}</span>`
    : !c.shown ? "*"
    : `<span class="${c.typed || showAll ? "hit" : "hinted"}">${esc(c.ch)}</span>`
  ).join("")}</span>`).join("");

