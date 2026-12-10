
import { createContext, useCallback, useContext, useState } from 'react';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const savedUser = localStorage.getItem('mediflow-user');
      return savedUser ? JSON.parse(savedUser) : null;
    } catch {
      localStorage.removeItem('mediflow-user');
      return null;
    }
  });

  const [token, setToken] = useState(
    () => localStorage.getItem('mediflow-token')
  );

  const login = useCallback((userData, jwtToken) => {
    localStorage.setItem('mediflow-user', JSON.stringify(userData));
    localStorage.setItem('mediflow-token', jwtToken);

    setUser(userData);
    setToken(jwtToken);
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem('mediflow-user');
    localStorage.removeItem('mediflow-token');

    setUser(null);
    setToken(null);
  }, []);

  const updateUser = useCallback((changes) => {
    setUser((current) => {
      if (!current) return current;
      const next = { ...current, name: changes.name, email: changes.email };
      localStorage.setItem('mediflow-user', JSON.stringify(next));
      return next;
    });
  }, []);

  const value = {
    user,
    token,
    isAuthenticated: Boolean(user && token),
    login,
    logout,
    updateUser,
  };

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
