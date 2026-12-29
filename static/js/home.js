// Home page: links to Vocabulary, TOEIC Listening and Practice tests
function setCard(id, tests) {
  $(`${id}-count`).textContent = tests.length ? `${plural(tests.length, "test")} ready` : "Coming soon";
  if (!tests.length) $(`go-${id}`).removeAttribute("href"); // chưa có đề thì không bấm được
}
async function startPage() {
  showView("home");
  await Promise.all([loadData(), findToeicTests(), findExamTests()]);
  $("vocab-count").textContent = areaCount(books);
  setCard("toeic", TOEIC_TESTS);
  setCard("exam", EXAM_TESTS);
  if (loadFailed) showLoadError();
}
