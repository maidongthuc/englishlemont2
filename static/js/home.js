// Home page: links to TOEIC Listening, ETS 2027 and Vocabulary
function setCard(id, tests) {
  $(`${id}-count`).textContent = tests.length ? `${plural(tests.length, "test")} ready` : "Coming soon";
  if (!tests.length) $(`go-${id}`).removeAttribute("href"); // chưa có đề thì không bấm được
}
async function startPage() {
  showView("home");
  await Promise.all([loadData(), findToeicTests()]);
  $("vocab-count").textContent = areaCount(books);
  setCard("toeic", TOEIC_TESTS);
  setCard("exam", window.APP_CONFIG.examTests);
  if (loadFailed) showLoadError();
}
