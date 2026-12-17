import { useState } from "react";
import { Icon } from "./Icon";

/** Switch the entire app between light and dark without leaving the current page. */
export function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === "dark");
  const label = dark ? "Switch to light mode" : "Switch to dark mode";

  /** Apply immediately even when browser storage is unavailable. */
  function toggleTheme() {
    const theme = dark ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    setDark(!dark);
    try {
      localStorage.setItem("room-find:theme", theme);
    } catch {
      console.warn("Room Find could not remember the theme in this browser.");
    }
  }

  return (
    <button type="button" className="theme-toggle" onClick={toggleTheme} aria-label={label} title={label}>
      <Icon name={dark ? "sun" : "moon"} />
    </button>
  );
}
