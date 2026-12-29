// Which TOEIC Listening and practice tests there are, and where their files come from: the private "toeic" bucket
// in Supabase, or toeic_data/ in the preview on this computer. Used by the home page, TOEIC Listening and Practice tests.
// Các bộ đề, mới nhất trước. Hiện chỉ có file của ETS 2027; bộ khác hiện "Coming soon"
const ETS_YEARS = [2027, 2026];
const ETS_READY = 2027;
function etsBooksHtml(tests) {
  return ETS_YEARS.map(year => {
    const n = year === ETS_READY ? tests.length : 0;
    return `<button type="button" class="ets-book" data-year="${year}" ${n ? "" : "disabled"}>
      <span class="ets-name">ETS</span><span class="ets-year">${year}</span>
      <span class="ets-count">${n ? plural(n, "test") : "Coming soon"}</span></button>`;
  }).join("");
}
// Địa chỉ cũ không có năm (/toeic/1/part-3): hiểu là ETS 2027. Trả về phần sau năm, hoặc null nếu chưa chọn bộ đề
function etsPath() {
  const [first, ...rest] = pathParts();
  if (Number(first) === ETS_READY) return rest;
  return Number(first) >= 1 && Number(first) <= 10 ? [first, ...rest] : null;
}
const TOEIC_LOCAL = (window.APP_CONFIG.toeicTests || []).length > 0;
let TOEIC_TESTS = window.APP_CONFIG.toeicTests || [];
const EXAM_LOCAL = (window.APP_CONFIG.examTests || []).length > 0;
let EXAM_TESTS = window.APP_CONFIG.examTests || [];
const toeicBucket = () => sb.storage.from("toeic");
async function toeicJson(path) {
  if (TOEIC_LOCAL) {
    const res = await fetch(`/files/toeic/${path.replace("test", "")}`);
    if (!res.ok) throw new Error();
    return res.json();
  }
  return bucketJson(path);
}
async function bucketJson(path) {
  const { data, error } = await toeicBucket().download(path);
  if (error) throw error;
  return JSON.parse(await data.text());
}
// tests.json do công cụ tải lên tạo ra, ví dụ [1, 2]; chưa có thì mục TOEIC hiện "Coming soon"
async function findToeicTests() {
  if (TOEIC_LOCAL || !signedIn) return;
  try { TOEIC_TESTS = await toeicJson("tests.json"); } catch { TOEIC_TESTS = []; }
}
// exams.json: như tests.json, cho các đề luyện thi
async function findExamTests() {
  if (EXAM_LOCAL || !signedIn) return;
  try { EXAM_TESTS = await bucketJson("exams.json"); } catch { EXAM_TESTS = []; }
}
