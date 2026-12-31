// Which TOEIC Listening and practice tests there are, and where their files come from: the private "toeic" bucket
// in Supabase, or toeic_data/ in the preview on this computer. Used by the home page, TOEIC Listening and Practice tests.
// Các bộ đề, theo thứ tự hiện trên trang. Bộ chưa có file thì hiện "Coming soon".
// ETS 2027 có trước nên file nằm ngay ngoài cùng (test1/, exam1/); bộ khác nằm trong thư mục của năm (2026/test1/, 2026/exam1/)
const ETS_YEARS = [2026, 2027];
let etsYear = ETS_YEARS[0]; // bộ đang mở
const etsFolder = (year = etsYear) => year === 2027 ? "" : `${year}/`;
// Các đề có sẵn của từng bộ: {2027: [1, 2], 2026: [1]}
const TOEIC_BOOKS = window.APP_CONFIG.toeicTests || {}, EXAM_BOOKS = window.APP_CONFIG.examTests || {};
const anyTests = (books) => Object.values(books).flat();
const TOEIC_LOCAL = anyTests(TOEIC_BOOKS).length > 0, EXAM_LOCAL = anyTests(EXAM_BOOKS).length > 0;
const toeicTests = () => TOEIC_BOOKS[etsYear] || [], examTests = () => EXAM_BOOKS[etsYear] || [];
function etsBooksHtml(books) {
  return ETS_YEARS.map(year => {
    const n = (books[year] || []).length;
    return `<button type="button" class="ets-book" data-year="${year}" ${n ? "" : "disabled"}>
      <span class="ets-name">ETS</span><span class="ets-year">${year}</span>
      <span class="ets-count">${n ? plural(n, "test") : "Coming soon"}</span></button>`;
  }).join("");
}
// Mở bộ đề ghi trong địa chỉ rồi trả về phần sau năm, hoặc null nếu chưa chọn bộ đề.
// Địa chỉ cũ không có năm (/toeic/1/part-3): hiểu là ETS 2027
function etsPath() {
  const [first, ...rest] = pathParts();
  if (ETS_YEARS.includes(Number(first))) { etsYear = Number(first); return rest; }
  if (!(Number(first) >= 1 && Number(first) <= 10)) return null;
  etsYear = 2027;
  return [first, ...rest];
}
const toeicBucket = () => sb.storage.from("toeic");
// path: "test1/index.json" của bộ đang mở
async function toeicJson(path) {
  if (TOEIC_LOCAL) {
    const res = await fetch(`/files/toeic/${etsYear}/${path.replace("test", "")}`);
    if (!res.ok) throw new Error();
    return res.json();
  }
  return bucketJson(etsFolder() + path);
}
async function bucketJson(path) {
  const { data, error } = await toeicBucket().download(path);
  if (error) throw error;
  return JSON.parse(await data.text());
}
// tests.json và exams.json của mỗi bộ do công cụ tải lên tạo ra, ví dụ [1, 2]; chưa có thì bộ đó hiện "Coming soon"
async function findTests(books, file) {
  await Promise.all(ETS_YEARS.map(async year => {
    try { books[year] = await bucketJson(etsFolder(year) + file); } catch { books[year] = []; }
  }));
}
async function findToeicTests() { if (!TOEIC_LOCAL && signedIn) await findTests(TOEIC_BOOKS, "tests.json"); }
async function findExamTests() { if (!EXAM_LOCAL && signedIn) await findTests(EXAM_BOOKS, "exams.json"); }
