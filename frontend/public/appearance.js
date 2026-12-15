// Apply before first paint, including when launched from the home screen.
(() => {
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  const root = document.documentElement;
  const key = "openbook.appearance";
  function apply(value) {
    const choice = ["light", "dark"].includes(value) ? value : "system";
    const dark = choice === "dark" || (choice === "system" && system.matches);
    root.dataset.appearance = choice;
    root.dataset.theme = dark ? "dark" : "light";
    root.style.colorScheme = root.dataset.theme;
    document.querySelector('meta[name="theme-color"]').content = dark
      ? "#11151d"
      : "#ffffff";
    window.dispatchEvent(new Event("openbook:theme"));
  }
  let initial;
  try {
    initial = localStorage.getItem(key);
  } catch {}
  apply(initial);
  window.addEventListener("openbook:appearance", (event) => {
    apply(event.detail);
    try {
      localStorage.setItem(key, root.dataset.appearance);
    } catch {}
  });
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) apply(event.newValue);
  });
  const refresh = () => apply(root.dataset.appearance);
  if (system.addEventListener) system.addEventListener("change", refresh);
  else system.addListener(refresh);
})();
