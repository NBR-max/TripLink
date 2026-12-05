// lib/theme.jsx
// Light/dark theme with a saved preference. Light is the default; the app no
// longer follows the operating system unless the person chooses dark.
//
// The class lives on <html> so every page (and the native form controls via
// color-scheme) can react to it. index.html applies the saved theme before
// React loads to avoid a flash of the wrong theme.

import { createContext, useContext, useEffect, useState } from 'react';

const STORAGE_KEY = 'triplink_theme';
const DEFAULT_THEME = 'light';
const ThemeContext = createContext(null);

const savedTheme = () => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Private mode can block localStorage; the light default still works.
  }
  return null;
};

const applyTheme = (theme) => {
  const dark = theme === 'dark';
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#020617' : '#0f766e');
};

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(() => savedTheme() || DEFAULT_THEME);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const choose = (next) => {
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage failures; the theme still applies for this session.
    }
    setThemeState(next);
  };

  const value = {
    theme,
    isDark: theme === 'dark',
    toggle() {
      choose(theme === 'dark' ? 'light' : 'dark');
    },
    setTheme: choose,
  };

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used inside ThemeProvider');
  }
  return context;
}
