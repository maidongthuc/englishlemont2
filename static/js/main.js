// Start-up: show sign-in, or start the page that is open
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
    userId = session.user.id;
    signedIn = true;
    // Google luôn đưa về trang chủ: mở lại trang đã bấm đăng nhập
    let back = null;
    try { back = sessionStorage.getItem("afterSignin"); sessionStorage.removeItem("afterSignin"); } catch {}
    if (back?.startsWith("/") && !back.startsWith("//") && back !== location.pathname) { location.replace(back); return; }
  } else {
    // Xem thử trên máy này, chưa nối database
    $("user-name").textContent = "Preview on this computer";
    $("signout").hidden = true; $("userbar").hidden = false;
  }
  // Đăng xuất ở tab khác thì tab này cũng về trang đăng nhập
  if (sb) sb.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") location.reload(); });

  await startPage();
  pageReady = true;
})();
