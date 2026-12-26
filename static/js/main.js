// Start-up: show sign-in, or load the data and show the dashboard
(async () => {
  // Chưa đăng nhập: chỉ hiện trang giới thiệu (toàn màn hình)
  const session = sb ? (await sb.auth.getSession()).data.session : null;
  if (!session && !window.APP_CONFIG.preview) {
    document.body.classList.add("signed-out");
    $("view-login").hidden = false;
    if (!sb) {
      signinButtons.forEach(b => { b.disabled = true; });
      $("login-msg").textContent = CONFIG_PROBLEM || "Sign-in could not load. Check your connection and reload the page.";
    }
    return;
  }
  if (session) {
    showSignedIn(session.user);
    toeicUser = session.user.id;
    toeicOnline = true;
  } else {
    // Xem thử trên máy này, chưa nối database
    $("user-name").textContent = "Preview on this computer";
    $("signout").hidden = true; $("userbar").hidden = false;
  }
  // Đăng xuất ở tab khác thì tab này cũng về trang đăng nhập
  if (sb) sb.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") location.reload(); });

  await Promise.all([loadData(), findToeicTests()]);
  if (loadFailed) {
    showModal({ title: "Could not load your data", html: `${esc(loadError || "Your notebooks could not be loaded.")} Nothing will be saved. Reload the page to try again.`, okText: "OK", alert: true });
  }
  if (currentBook && !books.some(b => b.id === currentBook)) currentBook = null;
  showHome();
})();
