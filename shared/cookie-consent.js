/**
 * Small cookie consent bar. The choice is shared by all Strongman AI sites (needs sites.js first).
 */
(function () {
  var CONSENT_KEY = 'strongmanai_cookie_consent';

  function hasConsent() {
    return window.SITES.readCookie(CONSENT_KEY) === '1';
  }

  function setConsent() {
    window.SITES.writeCookie(CONSENT_KEY, '1', 365 * 24 * 60 * 60);
  }

  function mountBanner() {
    if (hasConsent()) return;
    if (document.getElementById('cookie-consent-bar')) return;
    if (document.body && document.body.classList.contains('auth-page')) return;
    if (document.documentElement.classList.contains('pwa-standalone')) return;

    var bar = document.createElement('div');
    bar.id = 'cookie-consent-bar';
    bar.className = 'cookie-consent-bar';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Cookie notice');

    bar.innerHTML =
      '<div class="cookie-consent-inner">' +
      '<p class="cookie-consent-text">' +
      'We use cookies to keep you signed in and remember your preferences. ' +
      '<a href="' + window.SITES.www + '/legal" class="cookie-consent-link">Learn more</a>' +
      '</p>' +
      '<button type="button" class="cookie-consent-accept" id="cookie-consent-accept">Accept</button>' +
      '</div>';

    document.body.appendChild(bar);

    var btn = document.getElementById('cookie-consent-accept');
    if (btn) {
      btn.addEventListener('click', function () {
        setConsent();
        bar.classList.add('cookie-consent-bar--hide');
        window.setTimeout(function () {
          if (bar.parentNode) bar.parentNode.removeChild(bar);
        }, 280);
      });
    }
  }

  window.hasCookieConsent = hasConsent;
  window.acceptCookieConsent = setConsent;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountBanner);
  } else {
    mountBanner();
  }
})();
