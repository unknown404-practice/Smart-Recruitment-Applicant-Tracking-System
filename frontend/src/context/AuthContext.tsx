import React, { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import {
  clearAuthTokens,
  getAccessToken,
  getRefreshToken,
  loginWithEmail,
  logoutUser,
  registerWithEmail,
  resetPassword as resetPasswordApi,
} from '../services/authService';
import { fetchCurrentUserProfile } from '../services/apiClient';

export interface AuthUser {
  uid: string;
  email: string;
  displayName?: string | null;
  photoURL?: string | null;
}

export interface DbUserProfile {
  id: string;
  firebase_uid: string;
  email: string;
  full_name: string;
  role: 'ADMIN' | 'HR' | 'CANDIDATE';
  company_id?: string | null;
  avatar_url?: string | null;
  is_active: boolean;
  created_at: string;
}

export interface AuthContextType {
  user: AuthUser | null;
  dbUser: DbUserProfile | null;
  role: string;
  loading: boolean;
  error: string | null;
  signIn: (email: string, pass: string, role?: string) => Promise<DbUserProfile | null>;
  signUp: (email: string, pass: string, fullName: string, role?: string) => Promise<DbUserProfile | null>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function toAuthUser(profile: DbUserProfile | null): AuthUser | null {
  if (!profile) return null;
  return {
    uid: profile.firebase_uid || profile.id,
    email: profile.email,
    displayName: profile.full_name,
    photoURL: profile.avatar_url || null,
  };
}

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [dbUser, setDbUser] = useState<DbUserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const hydrateSession = async (): Promise<DbUserProfile | null> => {
    const hasToken = Boolean(getAccessToken() || getRefreshToken());
    if (!hasToken) {
      setUser(null);
      setDbUser(null);
      return null;
    }

    try {
      const data = await fetchCurrentUserProfile();
      const profile = (data?.user as DbUserProfile) || null;
      if (profile && profile.is_active === false) {
        clearAuthTokens();
        setUser(null);
        setDbUser(null);
        return null;
      }
      setDbUser(profile);
      setUser(toAuthUser(profile));
      setError(null);
      return profile;
    } catch {
      clearAuthTokens();
      setUser(null);
      setDbUser(null);
      return null;
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      await hydrateSession();
      if (active) {
        setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const signIn = async (
    email: string,
    pass: string,
    _role?: string
  ): Promise<DbUserProfile | null> => {
    setError(null);
    setLoading(true);
    try {
      const res = await loginWithEmail(email, pass);
      const profile = (res?.user as DbUserProfile) || null;
      setDbUser(profile);
      setUser(toAuthUser(profile));
      return profile;
    } catch (err: any) {
      setError(err.message || 'Failed to sign in');
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const signUp = async (
    email: string,
    pass: string,
    fullName: string,
    role?: string
  ): Promise<DbUserProfile | null> => {
    setError(null);
    setLoading(true);
    try {
      const res = await registerWithEmail(fullName, email, pass, role);
      const profile = (res?.user as DbUserProfile) || null;
      setDbUser(profile);
      setUser(toAuthUser(profile));
      return profile;
    } catch (err: any) {
      setError(err.message || 'Failed to register account');
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const signOut = async (): Promise<void> => {
    setError(null);
    setLoading(true);
    try {
      await logoutUser();
      setUser(null);
      setDbUser(null);
    } catch (err: any) {
      setError(err.message || 'Failed to sign out');
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const resetPassword = async (email: string): Promise<void> => {
    setError(null);
    try {
      await resetPasswordApi(email);
    } catch (err: any) {
      setError(err.message || 'Failed to send password reset');
      throw err;
    }
  };

  const refreshProfile = async (): Promise<void> => {
    await hydrateSession();
  };

  const role = (dbUser?.role || 'CANDIDATE').toUpperCase();

  return (
    <AuthContext.Provider
      value={{
        user,
        dbUser,
        role,
        loading,
        error,
        signIn,
        signUp,
        signOut,
        resetPassword,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
