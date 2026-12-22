
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { createAuthSession } from './authSession.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [store] = useState(() => createAuthSession({ storage: localStorage, eventTarget: window }));
  const session = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useEffect(() => store.start(), [store]);

  // Each logout function is bound to its render's session, so stale 401 handlers
  // cannot clear a newer login.
  const login = useCallback((userData, jwtToken) => store.login(userData, jwtToken), [store]);
  const logout = useMemo(() => (options) => store.logout(session, options), [store, session]);
  const updateUser = useMemo(() => (changes) => store.updateUser(session, changes), [store, session]);

  const value = { user: session?.user ?? null, token: session?.token ?? null,
    isAuthenticated: Boolean(session?.user && session?.token), login, logout, updateUser };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

// Context consumers intentionally share this module with its provider.
// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error('useAuth must be used inside AuthProvider');
  }

  return context;
}
