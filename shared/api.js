/**
 * API client and session. Identical in the landing, blog and app repos (needs sites.js first).
 *
 * People sign in on www and use the app on app.strongmanai.com, so the session lives in a
 * cookie shared by the subdomains. www and blog only ever read that cookie. The app also keeps
 * the full profile in localStorage, which survives browsers that expire script cookies early.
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
        token: user.token,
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

  function getCurrentUser() {
    var shared = readSessionCookie();
    if (!IS_APP) return shared;
    var stored = readStoredUser();
    // A different session in the cookie means someone just signed in on www.
    if (shared && (!stored || stored.id !== shared.id || stored.token !== shared.token)) {
      try {
        localStorage.setItem(USER_KEY, JSON.stringify(shared));
      } catch (e) {}
      return shared;
    }
    return stored;
  }

  /** Before the split everything ran on www: carry that sign-in over once. */
  function migrateOldSession() {
    if (window.SITES.current !== 'www') return;
    var old = readStoredUser();
    if (old && old.token && !readSessionCookie()) writeSessionCookie(old);
    try {
      localStorage.removeItem(USER_KEY);
      document.cookie = 'strongmanai_session=; Max-Age=0; Path=/';
    } catch (e) {}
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

  function clearServerSession() {
    try {
      fetch(API_BASE + '/users/logout', {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders()
      }).catch(function () {});
    } catch (e) {}
  }

  function logoutUser() {
    if (window.StrongmanPush && typeof window.StrongmanPush.unsubscribe === 'function') {
      window.StrongmanPush.unsubscribe().catch(function () {});
    }
    setCurrentUser(null);
    window.location.replace(window.SITES.www + '/login');
  }

  function setCurrentUser(user, opts) {
    opts = opts || {};
    if (user) {
      try {
        var prev = getCurrentUser();
        if (prev && prev.token && !user.token && prev.id === user.id) {
          user = Object.assign({}, user, { token: prev.token });
        }
      } catch (e) {}
      if (IS_APP) localStorage.setItem(USER_KEY, JSON.stringify(user));
      writeSessionCookie(user);
      if (user.id) ensureJoinPlatformBadge(user.id);
    } else {
      localStorage.removeItem(USER_KEY);
      clearSessionCookie();
      clearServerSession();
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
  }

  var profileRefreshInflight = null;

  function mergeServerUser(local, server) {
    if (!local || !server) return server || local;
    var merged = Object.assign({}, local, server);
    if (local.token) merged.token = local.token;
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

  function authHeaders() {
    var h = { 'Content-Type': 'application/json' };
    try {
      var u = getCurrentUser();
      if (u && u.token) {
        h.Authorization = 'Bearer ' + u.token;
      }
    } catch (e) {}
    return h;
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

  function apiGet(path) {
    return fetch(API_BASE + path, fetchOpts('GET'));
  }

  function apiPost(path, body) {
    return fetch(API_BASE + path, fetchOpts('POST', body));
  }

  function apiPut(path, body) {
    return fetch(API_BASE + path, fetchOpts('PUT', body));
  }

  function apiDelete(path) {
    return fetch(API_BASE + path, fetchOpts('DELETE'));
  }

  function isLoggedIn() {
    var u = getCurrentUser();
    return !!(u && u.id && u.token);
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
  // Opening the app keeps the shared cookie fresh.
  if (IS_APP) writeSessionCookie(getCurrentUser());
})();
