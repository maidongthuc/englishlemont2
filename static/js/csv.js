// Importing sentences, words or passages from a CSV or Excel file
/* ---------- Nhập câu hoặc từ vựng từ file CSV hoặc Excel ---------- */
// Đọc CSV chuẩn: hỗ trợ ô có dấu phẩy trong ngoặc kép, "" là một dấu ", xuống dòng trong ô
function parseCSV(text) {
  text = text.replace(/^\uFEFF/, "");
  const firstLine = text.split(/\r?\n/, 1)[0];
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ";" : ",";
  const rows = [];
  let row = [], cell = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const HEADER_WORDS = ["sentence", "term", "english", "word", "câu", "tiếng anh"];
// Cột của file từ vựng (các cột khác, vd. định nghĩa, được bỏ qua), theo thứ tự mặc định khi file không có dòng tiêu đề.
// Có cả sentence và nghĩa của nó thì câu đó được thêm vào tab Sentences của cùng sổ
const WORD_COLUMNS = {
  term: ["từ vựng", "từ", "word", "term", "english", "tiếng anh"],
  ipa: ["phiên âm", "ipa", "pronunciation"],
  pos: ["từ loại", "part of speech", "type"],
  meaning: ["nghĩa", "meaning", "nghĩa tiếng việt", "word meaning"],
  sentence: ["sentence", "example", "example sentence", "câu", "câu ví dụ (en)", "câu ví dụ", "ví dụ"],
  sentenceMeaning: ["sentence meaning", "meaning of sentence", "example meaning", "nghĩa của câu", "nghĩa câu", "dịch câu ví dụ", "dịch ví dụ"],
};
// Dòng có từ loại này là đoạn văn: cột word là tên đoạn văn, cột sentence là cả đoạn văn
const PASSAGE_POS = ["đoạn văn", "bài đọc", "passage", "paragraph"];
const cleanHeader = (row) => row.map(x => x.normalize("NFC").trim().toLowerCase().replace(/[\s_]+/g, " "));

// Vị trí từng cột nếu dòng đầu là tiêu đề của file từ vựng, không phải thì null
function wordHeader(row = []) {
  const head = cleanHeader(row), at = {};
  for (const [key, names] of Object.entries(WORD_COLUMNS)) {
    const i = head.findIndex(h => names.includes(h));
    if (i >= 0) at[key] = i;
  }
  // "word, meaning, sentence, meaning": cột meaning đứng sau sentence là nghĩa của câu
  if ("sentence" in at && !("sentenceMeaning" in at)) {
    const i = head.findIndex((h, n) => n > at.sentence && n !== at.meaning && WORD_COLUMNS.meaning.includes(h));
    if (i >= 0) at.sentenceMeaning = i;
  }
  return "term" in at && "meaning" in at ? at : null;
}

$("csv-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = ""; // cho phép chọn lại cùng một file
  if (!file || !canEdit(books.find(x => x.id === currentBook))) return;
  const msg = $("csv-msg");
  msg.classList.remove("error");
  let rows;
  try {
    const buffer = await file.arrayBuffer();
    // File Excel (.xlsx) là file zip, luôn bắt đầu bằng "PK"
    const isExcel = new TextDecoder().decode(buffer.slice(0, 2)) === "PK";
    rows = isExcel ? await parseXLSX(buffer) : parseCSV(new TextDecoder().decode(buffer));
  }
  catch { msg.textContent = "Could not read this file. Use an Excel file (.xlsx) or a CSV file."; msg.classList.add("error"); return; }

  // File có cột phiên âm hoặc từ loại là file từ vựng, dù đang mở tab Sentences
  const header = wordHeader(rows[0]);
  // Ngược lại, file "sentence, meaning" luôn là file câu, dù đang mở tab Words
  const sentenceFile = !header && WORD_COLUMNS.sentence.includes(cleanHeader(rows[0] || [])[0]);
  const isWords = !sentenceFile && (currentKind !== "sentence" || (!!header && Object.keys(header).length > 2));
  if (isWords && !wordsReady) { msg.textContent = WORDS_NOT_READY; msg.classList.add("error"); return; }
  let columns = { term: 0, meaning: 1 };
  if (isWords) {
    const width = Math.max(0, ...rows.map(r => r.length));
    // Không có tiêu đề: chỉ lấy câu khi file có đúng 6 cột, để không nhầm cột khác (vd. định nghĩa) là câu
    const keys = Object.keys(WORD_COLUMNS).slice(0, width === 6 ? 6 : 4);
    columns = header || (width > 2 ? Object.fromEntries(keys.map((key, i) => [key, i])) : columns);
  }
  const kind = isWords ? "word" : "sentence";
  if (rows.length && (isWords ? header : HEADER_WORDS.includes(cleanHeader(rows[0])[0]))) rows.shift();

  const added = [];
  const existing = { word: new Set(), sentence: new Set(), passage: new Set() };
  for (const x of items) if (x.notebookId === currentBook) existing[kindOf(x)].add(sameKey(kindOf(x), x.term));
  const dup = { word: 0, sentence: 0, passage: 0 }, bad = { word: 0, sentence: 0, passage: 0 };
  function add(kind, term, meaning, word) {
    if (!term && !meaning) return; // ô trống
    if (!term || !(kind === "passage" ? word.text : meaning)) { bad[kind]++; return; }
    // Mỗi sổ chỉ có một đoạn văn
    if (kind === "passage" ? existing.passage.size : existing[kind].has(sameKey(kind, term))) { dup[kind]++; return; }
    existing[kind].add(sameKey(kind, term));
    const it = { id: uid(), term, meaning, notebookId: currentBook, createdAt: Date.now() };
    if (word) it.word = word;
    added.push(it);
  }
  for (const r of rows) {
    const cell = (key) => (r[columns[key]] || "").trim();
    if (!isWords) { add("sentence", cell("term"), cell("meaning")); continue; }
    if (PASSAGE_POS.includes(cleanHeader([cell("pos")])[0])) {
      const passage = { text: withLines(cell("sentence")) };
      if (cell("sentenceMeaning")) passage.translation = withLines(cell("sentenceMeaning"));
      add("passage", cell("term"), cell("meaning"), passage);
      continue;
    }
    const word = {};
    for (const key of Object.keys(WORD_FIELDS)) if (cell(key)) word[key] = cell(key);
    add("word", cell("term"), cell("meaning"), word);
    // Từ đã có trong sổ thì câu của nó vẫn được thêm nếu chưa có
    if ("sentence" in columns && "sentenceMeaning" in columns) add("sentence", cell("sentence"), cell("sentenceMeaning"));
  }

  const notes = [];
  for (const k of ["word", "sentence", "passage"]) {
    if (dup[k]) notes.push(`${plural(dup[k], k)} ${k === "passage" ? "(a notebook has only one)" : "already in the notebook"}`);
    if (bad[k]) notes.push(`${plural(bad[k], k)} incomplete (${k === "passage" ? "title or text" : `${k} or meaning`} missing)`);
  }
  const skipped = notes.length ? ` Skipped: ${notes.join(", ")}.` : "";
  if (!added.length) {
    msg.textContent = `Nothing new found in “${file.name}”.${skipped}`;
    msg.classList.add("error");
    return;
  }
  items.push(...added);
  try {
    await persist();
    // File từ vựng thì mở tab Words, file câu thì mở tab Sentences, để thấy ngay phần vừa thêm.
    // Chỉ thêm được đoạn văn thì mở tab Passage
    const tab = added.every(x => kindOf(x) === "passage") ? "passage" : kind;
    if (tab !== currentKind) openBook(currentBook, tab); else renderBook();
    $("book-editor").open = true; // để thấy thông báo bên dưới
    msg.textContent = `Added ${new Intl.ListFormat("en").format(countText(added).split(" · "))} from “${file.name}”.${skipped}`;
  } catch {
    const ids = new Set(added.map(x => x.id));
    items = items.filter(x => !ids.has(x.id));
    msg.textContent = saveFail("the imported file");
    msg.classList.add("error");
  }
});
