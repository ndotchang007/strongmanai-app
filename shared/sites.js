/**
 * Where each Strongman AI site lives, plus cookies shared between them.
 * Identical in the landing, blog and app repos: change all three together.
 * Load it first: <script src="/shared/sites.js" data-site="www|blog|app"></script>
 */
(function () {
  var LIVE = {
    www: 'https://www.strongmanai.com',
    blog: 'https://blog.strongmanai.com',
    app: 'https://app.strongmanai.com',
  };
  /** Must match the "start" script in each repo's package.json. */
  var LOCAL_PORTS = { www: 3000, blog: 3001, app: 3002 };

  var host = window.location.hostname.toLowerCase();
  var isLocal = host === 'localhost' || host === '127.0.0.1';
  // Cookies ignore ports, so local sites share them without a Domain.
  var cookieDomain = /(^|\.)strongmanai\.com$/.test(host) ? '; Domain=strongmanai.com' : '';
  var secure = window.location.protocol === 'https:' ? '; Secure' : '';

  function urlFor(site) {
    return isLocal ? 'http://' + host + ':' + LOCAL_PORTS[site] : LIVE[site];
  }

  window.SITES = {
    current: document.currentScript.getAttribute('data-site'),
    www: urlFor('www'),
    blog: urlFor('blog'),
    app: urlFor('app'),

    readCookie: function (name) {
      try {
        var hit = document.cookie.split('; ').find(function (c) { return c.indexOf(name + '=') === 0; });
        return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null;
      } catch (e) {
        return null;
      }
    },

    /** maxAge in seconds; 0 deletes. */
    writeCookie: function (name, value, maxAge) {
      try {
        document.cookie =
          name + '=' + encodeURIComponent(value) + '; Max-Age=' + maxAge + '; Path=/; SameSite=Lax' + cookieDomain + secure;
      } catch (e) {}
    },
  };

  // Pages link to the live sites; when running locally, follow those links to the local copies.
  if (isLocal) {
    ['click', 'auxclick'].forEach(function (type) {
      document.addEventListener(type, function (e) {
        var a = e.target.closest && e.target.closest('a[href]');
        if (!a) return;
        Object.keys(LIVE).forEach(function (site) {
          if (a.origin === LIVE[site]) a.href = urlFor(site) + a.pathname + a.search + a.hash;
        });
      }, true);
    });
  }
})();
