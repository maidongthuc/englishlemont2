// Which TOEIC Listening tests there are, and where their files come from: the private "toeic" bucket in Supabase,
// or toeic_data/ in the preview on this computer. Used by the home page and by TOEIC Listening.
const TOEIC_LOCAL = (window.APP_CONFIG.toeicTests || []).length > 0;
let TOEIC_TESTS = window.APP_CONFIG.toeicTests || [];
const toeicBucket = () => sb.storage.from("toeic");
async function toeicJson(path) {
  if (TOEIC_LOCAL) {
    const res = await fetch(`/files/toeic/${path.replace("test", "")}`);
    if (!res.ok) throw new Error();
    return res.json();
  }
  const { data, error } = await toeicBucket().download(path);
  if (error) throw error;
  return JSON.parse(await data.text());
}
// tests.json do công cụ tải lên tạo ra, ví dụ [1, 2]; chưa có thì mục TOEIC hiện "Coming soon"
async function findToeicTests() {
  if (TOEIC_LOCAL || !signedIn) return;
  try { TOEIC_TESTS = await toeicJson("tests.json"); } catch { TOEIC_TESTS = []; }
}

