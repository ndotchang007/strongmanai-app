/**
 * Where each Strongman AI site lives, plus cookies shared between them.
 * Identical in the landing, blog and app repos: change all three together.
 * Load it first: <script src="/shared/sites.js" data-site="www|blog|app"></script>
 * ("www" is the main site, strongmanai.com.)
 */
(function () {
  window.SITES = {
    current: document.currentScript.getAttribute('data-site'),
    www: 'https://strongmanai.com',
    blog: 'https://blog.strongmanai.com',
    app: 'https://app.strongmanai.com',

    readCookie: function (name) {
      try {
        var hit = document.cookie.split('; ').find(function (c) { return c.indexOf(name + '=') === 0; });
        return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null;
      } catch (e) {
        return null;
      }
    },

    /** Shared by strongmanai.com and every subdomain. maxAge in seconds; 0 deletes. */
    writeCookie: function (name, value, maxAge) {
      try {
        document.cookie =
          name + '=' + encodeURIComponent(value) + '; Max-Age=' + maxAge +
          '; Path=/; SameSite=Lax; Domain=strongmanai.com; Secure';
      } catch (e) {}
    },
  };
})();
