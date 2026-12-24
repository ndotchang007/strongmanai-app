/**
 * API client and session. Identical in the landing, blog and app repos (needs sites.js first).
 *
 * People sign in on www and use the app on app.strongmanai.com. Page scripts never see the
 * login token: the API keeps it in an HttpOnly cookie shared by the subdomains, and every
 * request sends it with credentials: 'include'. The API also sets a readable marker cookie
 * holding only the signed-in user's id. Alongside it, the sites share the profile (name,
 * settings; never the token) in a script cookie, and the app keeps a copy in localStorage.
 * Someone counts as signed in only while the marker is there and matches the profile.
 */
(function () {
  var PRODUCTION_API_BASE = 'https://api.strongmanai.com/api/v1';
  var LOCAL_API_BASE = 'http://127.0.0.1:8080/api/v1';

  function trimSlash(s) {
    return String(s || '').replace(/\/+$/, '');
  }

  function isLocalDev() {
    try {
      if (window.location.protocol === 'file:') return true;
      var host = (window.location.hostname || '').toLowerCase();
      return host === 'localhost' || host === '127.0.0.1';
    } catch (e) {
      return false;
    }
  }

  function resolveApiBase() {
    // 1) Optional override: localStorage.strongman_api_base
    try {
      var ls = localStorage.getItem('strongman_api_base');
      if (ls && ls.trim()) return trimSlash(ls.trim());
    } catch (e) {}
    // 2) Localhost / file:// → always local API (ignore production meta tags)
    if (isLocalDev()) return LOCAL_API_BASE;
    // 3) Page meta (static hosting / private builds)
    try {
      var meta = document.querySelector('meta[name="strongman-api-base"]');
      if (meta) {
        var c = (meta.getAttribute('content') || '').trim();
        if (c) return trimSlash(c);
      }
    } catch (e) {}
    // 4) Default production API
    return PRODUCTION_API_BASE;
  }

  var API_BASE = resolveApiBase();
  var USER_KEY = 'strongmanai_user';
  var SESSION_COOKIE = 'strongmanai_shared_session';
  /** Set and cleared by the API; holds only the user id. */
  var SIGNED_IN_COOKIE = 'strongmanai_signed_in';
  var SESSION_MAX_AGE_SEC = 60 * 24 * 60 * 60;
  var IS_APP = window.SITES.current === 'app';

  function readSessionCookie() {
    try {
      var user = JSON.parse(window.SITES.readCookie(SESSION_COOKIE));
      return user && user.id ? user : null;
    } catch (e) {
      return null;
    }
  }

  function writeSessionCookie(user) {
    if (!user || user.id == null) return;
    window.SITES.writeCookie(
      SESSION_COOKIE,
      JSON.stringify({
        id: user.id,
        username: user.username,
        email: user.email,
        emailVerified: user.emailVerified,
        notifyEmail: user.notifyEmail,
        notifyPush: user.notifyPush,
        firstName: user.firstName,
        lastName: user.lastName,
        profileInitialized: user.profileInitialized,
        lastSeenVersion: user.lastSeenVersion,
        dateOfBirth: user.dateOfBirth,
        weight: user.weight,
        measurement: user.measurement
      }),
      SESSION_MAX_AGE_SEC
    );
  }

  function clearSessionCookie() {
    window.SITES.writeCookie(SESSION_COOKIE, '', 0);
  }

  function readStoredUser() {
    try {
      var user = JSON.parse(localStorage.getItem(USER_KEY));
      return user && user.id ? user : null;
    } catch (e) {
      return null;
    }
  }

  function signedInId() {
    var id = window.SITES.readCookie(SIGNED_IN_COOKIE);
    return id ? String(id) : null;
  }

  function withoutToken(user) {
    if (!user || !('token' in user)) return user;
    var copy = Object.assign({}, user);
    delete copy.token;
    return copy;
  }

  function getCurrentUser() {
    var id = signedInId();
    if (!id) return null;
    var shared = readSessionCookie();
    if (shared && String(shared.id) !== id) shared = null;
    if (!IS_APP) return shared;
    var stored = readStoredUser();
    if (stored && String(stored.id) !== id) stored = null;
    // A profile in the cookie but not here means someone just signed in on www.
    if (shared && !stored) {
      try {
        localStorage.setItem(USER_KEY, JSON.stringify(shared));
      } catch (e) {}
      return shared;
    }
    return stored;
  }

  /**
   * Older builds kept the token in localStorage (www) or in the shared cookie. Trade such a
   * token for the HttpOnly cookie once, then forget it.
   */
  function migrateOldSession() {
    var shared = readSessionCookie();
    if (shared && shared.token) writeSessionCookie(shared);
    if (window.SITES.current !== 'www') return;
    var old = readStoredUser();
    try {
      localStorage.removeItem(USER_KEY);
      document.cookie = 'strongmanai_session=; Max-Age=0; Path=/';
    } catch (e) {}
    var oldToken = (old && old.token) || (shared && shared.token);
    if (!oldToken || signedInId()) return;
    fetch(API_BASE + '/users/session', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + oldToken }
    })
      .then(function (res) {
        if (!res.ok) return;
        return res.json().then(function (body) {
          setCurrentUser(mergeServerUser(withoutToken(old || shared), body));
          var path = window.location.pathname.replace(/\/$/, '') || '/';
          if (path === '/' || path === '/login') window.location.replace(resolvePostAuthPath());
        });
      })
      .catch(function () {});
  }

  /** The app renews the HttpOnly cookie about once a day, so active people stay signed in. */
  var RENEWED_KEY = 'strongmanai_session_renewed';
  function renewSession() {
    if (!IS_APP || !isLoggedIn()) return;
    try {
      if (Date.now() - Number(localStorage.getItem(RENEWED_KEY) || 0) < 24 * 60 * 60 * 1000) return;
      localStorage.setItem(RENEWED_KEY, String(Date.now()));
    } catch (e) {}
    apiPost('/users/session', {}).catch(function () {});
  }

  var BADGES_STORE_KEY = 'strongman_user_badges_v1';

  function ensureJoinPlatformBadge(userId) {
    if (userId == null) return;
    try {
      var uid = String(userId);
      var raw = localStorage.getItem(BADGES_STORE_KEY);
      var bag = raw ? JSON.parse(raw) : {};
      if (typeof bag !== 'object' || bag === null) bag = {};
      var list = Array.isArray(bag[uid]) ? bag[uid].slice() : [];
      var has = list.some(function (b) {
        return b && b.id === 'join-platform';
      });
      if (!has) {
        list.push({ id: 'join-platform', kind: 'platform', label: 'Joined Strongman AI' });
        bag[uid] = list;
        localStorage.setItem(BADGES_STORE_KEY, JSON.stringify(bag));
      }
    } catch (e) {}
  }

  /** Only the API can remove the HttpOnly token cookie. Resolves once it has (or after 4 s). */
  function clearServerSession() {
    var request = fetch(API_BASE + '/users/logout', {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers: authHeaders()
    }).catch(function () {});
    return Promise.race([request, new Promise(function (r) { setTimeout(r, 4000); })]);
  }

  var loggingOut = false;
  function logoutUser() {
    if (loggingOut) return;
    loggingOut = true;
    if (window.StrongmanPush && typeof window.StrongmanPush.unsubscribe === 'function') {
      window.StrongmanPush.unsubscribe().catch(function () {});
    }
    var cleared = setCurrentUser(null);
    var leave = function () { window.location.replace(window.SITES.www + '/login'); };
    cleared.then(leave, leave);
  }

  function setCurrentUser(user, opts) {
    opts = opts || {};
    var cleared = Promise.resolve();
    user = withoutToken(user);
    if (user) {
      if (IS_APP) localStorage.setItem(USER_KEY, JSON.stringify(user));
      writeSessionCookie(user);
      if (user.id) ensureJoinPlatformBadge(user.id);
    } else {
      localStorage.removeItem(USER_KEY);
      clearSessionCookie();
      // Signed out on every site at once; the API then drops the token cookie.
      window.SITES.writeCookie(SIGNED_IN_COOKIE, '', 0);
      cleared = clearServerSession();
    }
    if (window.UserAvatar && typeof window.UserAvatar.syncAll === 'function') {
      window.UserAvatar.syncAll();
    }
    if (window.RockySetupAlert && typeof window.RockySetupAlert.renderAll === 'function') {
      window.RockySetupAlert.renderAll();
    }
    if (!opts.silent) {
      try {
        window.dispatchEvent(new CustomEvent('strongman:user-updated'));
      } catch (eUserEvt) {}
    }
    return cleared;
  }

  var profileRefreshInflight = null;

  function mergeServerUser(local, server) {
    if (!local || !server) return server || local;
    var merged = Object.assign({}, local, server);
    if (local.lastSeenVersion && !server.lastSeenVersion) {
      merged.lastSeenVersion = local.lastSeenVersion;
    }
    if (local.profileInitialized === true && server.profileInitialized !== true) {
      merged.profileInitialized = true;
    }
    return merged;
  }

  function refreshCurrentUserFromServer() {
    if (!isLoggedIn()) return Promise.resolve(false);
    var u = getCurrentUser();
    if (!u || u.id == null || typeof window.apiGet !== 'function') return Promise.resolve(false);
    if (profileRefreshInflight) return profileRefreshInflight;

    profileRefreshInflight = window
      .apiGet('/users/' + u.id)
      .then(function (res) {
        if (!res.ok) return false;
        return res.json().then(function (body) {
          if (!body || body.id == null) return false;
          var merged = mergeServerUser(u, body);
          var changed = JSON.stringify(u) !== JSON.stringify(merged);
          if (changed) {
            setCurrentUser(merged, { silent: true });
            try {
              window.dispatchEvent(
                new CustomEvent('strongman:profile-synced', { detail: { user: merged } })
              );
            } catch (eProfileEvt) {}
          }
          return true;
        });
      })
      .catch(function () {
        return false;
      })
      .then(function (ok) {
        profileRefreshInflight = null;
        return ok;
      });

    return profileRefreshInflight;
  }

  /** No Authorization header: the HttpOnly cookie carries the session. */
  function authHeaders() {
    return { 'Content-Type': 'application/json' };
  }

  function fetchOpts(method, body) {
    var opts = {
      method: method,
      credentials: 'include',
      headers: authHeaders()
    };
    if (body !== undefined) {
      opts.body = JSON.stringify(body);
    }
    return opts;
  }

  /** In the app, a 401 means the session cookie expired or was revoked: sign out everywhere. */
  function send(path, opts) {
    return fetch(API_BASE + path, opts).then(function (res) {
      if (res.status === 401 && IS_APP && isLoggedIn()) logoutUser();
      return res;
    });
  }

  function apiGet(path) {
    return send(path, fetchOpts('GET'));
  }

  function apiPost(path, body) {
    return send(path, fetchOpts('POST', body));
  }

  function apiPut(path, body) {
    return send(path, fetchOpts('PUT', body));
  }

  function apiDelete(path) {
    return send(path, fetchOpts('DELETE'));
  }

  function isLoggedIn() {
    var u = getCurrentUser();
    return !!(u && u.id != null);
  }

  function needsProfileInit(user) {
    if (!user) return true;
    if (user.profileInitialized === true) return false;
    if (user.firstName && user.dateOfBirth) return false;
    return true;
  }

  /**
   * After signing in, people always land on the app's home address. Nothing about the
   * account goes in the URL: the app reads the session from the shared cookie.
   */
  function resolvePostAuthPath() {
    return window.SITES.app + '/';
  }

  window.API_BASE = API_BASE;
  window.getCurrentUser = getCurrentUser;
  window.setCurrentUser = setCurrentUser;
  window.isLoggedIn = isLoggedIn;
  window.needsProfileInit = needsProfileInit;
  window.resolvePostAuthPath = resolvePostAuthPath;
  window.apiGet = apiGet;
  window.apiPost = apiPost;
  window.apiPut = apiPut;
  window.apiDelete = apiDelete;
  window.ensureJoinPlatformBadge = ensureJoinPlatformBadge;
  window.strongmanLogout = logoutUser;
  window.refreshCurrentUserFromServer = refreshCurrentUserFromServer;

  migrateOldSession();
  // Opening the app keeps the shared cookies fresh.
  if (IS_APP) writeSessionCookie(getCurrentUser());
  renewSession();
})();
