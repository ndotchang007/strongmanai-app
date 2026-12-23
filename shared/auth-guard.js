/**
 * The app needs a signed-in user. Everyone else goes to the login page on www,
 * which sends them back here (?next= is a path on this site).
 * Missing profile details (name, birthday) are collected by the app's own onboarding sheet.
 */
(function () {
  if (window.isLoggedIn()) return;
  var next = window.location.pathname + window.location.search + window.location.hash;
  window.location.replace(window.SITES.www + '/login?next=' + encodeURIComponent(next));
})();
