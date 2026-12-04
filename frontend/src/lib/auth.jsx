// lib/auth.jsx
// Authentication context shared by every page.
//
// Trade-off (documented for the viva):
//   The JWT is stored in localStorage. This is simple and survives a refresh,
//   but any JavaScript running on the page can read it, so it is vulnerable
//   to XSS. A production system would prefer an HttpOnly, Secure, SameSite
//   cookie and a short-lived access token with refresh rotation.

import { createContext, useContext, useEffect, useMemo, useState } from 'react';

const STORAGE_KEY = 'triplink_session';
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const value = useMemo(
    () => ({
      session,
      login(data) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
        setSession(data);
      },
      logout() {
        localStorage.removeItem(STORAGE_KEY);
        setSession(null);
      },
    }),
    [session]
  );

  // The API client fires this when the backend rejects the stored token (for
  // example after the demo database is re-seeded). Drop the dead session so
  // RequireRole sends the user to the login screen.
  useEffect(() => {
    const clearSession = () => {
      localStorage.removeItem(STORAGE_KEY);
      setSession(null);
    };
    window.addEventListener('triplink:session-expired', clearSession);
    return () => window.removeEventListener('triplink:session-expired', clearSession);
  }, []);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return context;
}
