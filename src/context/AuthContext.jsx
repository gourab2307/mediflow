
import { createContext, useContext, useState } from 'react';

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

  function login(userData, jwtToken) {
    localStorage.setItem('mediflow-user', JSON.stringify(userData));
    localStorage.setItem('mediflow-token', jwtToken);

    setUser(userData);
    setToken(jwtToken);
  }

  function logout() {
    localStorage.removeItem('mediflow-user');
    localStorage.removeItem('mediflow-token');

    setUser(null);
    setToken(null);
  }

  const value = {
    user,
    token,
    isAuthenticated: Boolean(user && token),
    login,
    logout,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error('useAuth must be used inside AuthProvider');
  }

  return context;
}
