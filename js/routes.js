/** Runs on 404.html: sends old and moved addresses to the right place. */
(function () {
  var SITES = window.SITES;
  var path = location.pathname.replace(/\.html$/, '').replace(/\/+$/, '') || '/';
  var rest = location.search + location.hash;

  // The app is a single page; these were separate screens before.
  var RETIRED = /^\/(home|init|catchup|tracking|log|create|you|customize|info|learn|timeline|stats|coach|generate|explore|leaderboards?|user-settings)$/;
  var ON_WWW = /^\/(login|signup|verify-email|forgot-password|reset-password|about|legal)$/;

  if (RETIRED.test(path)) location.replace('/' + rest);
  else if (ON_WWW.test(path)) location.replace(SITES.www + path + rest);
})();
