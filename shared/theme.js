/**
 * Fixed app appearance: Signal (black, orange, white).
 * document.documentElement[data-theme] is always "signal".
 */
(function () {
  var STORAGE_KEY = "strongman-home-theme";
  var FIXED_THEME = "signal";

  function applyDocumentTheme() {
    document.documentElement.setAttribute("data-theme", FIXED_THEME);
    document.documentElement.style.colorScheme = "dark";
    try {
      var stored = localStorage.getItem(STORAGE_KEY);
      if (stored && stored !== FIXED_THEME) {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch (e) {}
  }

  function getStoredTheme() {
    return FIXED_THEME;
  }

  function getEffectiveTheme() {
    return FIXED_THEME;
  }

  function setThemePreference() {
    applyDocumentTheme();
  }

  applyDocumentTheme();

  window.StrongmanTheme = {
    STORAGE_KEY: STORAGE_KEY,
    getStoredTheme: getStoredTheme,
    getEffectiveTheme: getEffectiveTheme,
    applyDocumentTheme: applyDocumentTheme,
    setThemePreference: setThemePreference,
  };

  window.getStoredTheme = getStoredTheme;
  window.getEffectiveTheme = getEffectiveTheme;
  window.applyDocumentTheme = applyDocumentTheme;
})();
