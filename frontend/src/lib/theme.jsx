// lib/theme.jsx
// Light/dark theme with a saved preference and a system default.
//
// The class lives on <html> so every page (and the native form controls via
// color-scheme) can react to it. index.html applies the saved theme before
// React loads to avoid a white flash on a dark screen.

import { createContext, useContext, useEffect, useRef, useState } from 'react';

const STORAGE_KEY = 'triplink_theme';
const ThemeContext = createContext(null);

const systemTheme = () =>
  window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light';

const savedTheme = () => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Private mode can block localStorage; fall back to the system setting.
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
  const [theme, setThemeState] = useState(() => savedTheme() || systemTheme());
  // Until the person presses the toggle, keep following the system setting.
  const explicit = useRef(null);
  if (explicit.current === null) explicit.current = Boolean(savedTheme());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const query = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!query) return undefined;
    const onChange = (event) => {
      if (!explicit.current) setThemeState(event.matches ? 'dark' : 'light');
    };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const choose = (next) => {
    explicit.current = true;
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
