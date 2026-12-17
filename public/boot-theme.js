(function () {
  var resolved = "dark";
  try {
    var mode = "system";
    var raw = window.localStorage.getItem("coreterm_settings");
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && (parsed.themeMode === "light" || parsed.themeMode === "dark" || parsed.themeMode === "system")) {
        mode = parsed.themeMode;
      }
    }
    if (mode === "light" || mode === "dark") {
      resolved = mode;
    } else if (window.matchMedia) {
      resolved = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
  } catch (_e) {
    if (window.matchMedia && !window.matchMedia("(prefers-color-scheme: dark)").matches) {
      resolved = "light";
    }
  }
  var root = document.documentElement;
  if (root) {
    root.setAttribute("data-theme", resolved);
    if (resolved === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    root.style.colorScheme = resolved;
  }
})();
