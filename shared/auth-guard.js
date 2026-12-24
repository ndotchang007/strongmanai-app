/**
 * The app needs a signed-in user. Everyone else goes to the plain login page on www,
 * which brings them to the app's home address after they sign in.
 * The address bar never carries account details: the session comes from the shared cookie,
 * and anything after the path is cleared so app addresses stay safe to copy and share.
 * Missing profile details (name, birthday) are collected by the app's own onboarding sheet.
 */
(function () {
  if (!window.isLoggedIn()) {
    window.location.replace(window.SITES.www + '/login');
    return;
  }
  if (window.location.search || window.location.hash) {
    try {
      window.history.replaceState(null, '', window.location.pathname);
    } catch (e) {}
  }
})();
