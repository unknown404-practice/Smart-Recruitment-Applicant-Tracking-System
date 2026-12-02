import React, { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '../config/firebaseClient';
import {
  loginWithEmail,
  registerWithEmail,
  loginWithGoogle,
  logoutUser,
  resetPassword as resetPasswordApi,
} from '../services/authService';
import { syncUserWithBackend, fetchCurrentUserProfile } from '../services/apiClient';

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
  user: User | null;
  dbUser: DbUserProfile | null;
  role: string;
  loading: boolean;
  error: string | null;
  signIn: (email: string, pass: string, role?: string) => Promise<DbUserProfile | null>;
  signUp: (email: string, pass: string, fullName: string, role?: string) => Promise<DbUserProfile | null>;
  signInWithGoogle: (role?: string) => Promise<DbUserProfile | null>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Module-level deduplication and pending intent map (immune to React StrictMode & Vite HMR remounts)
const activeSyncPromises = new Map<string, Promise<DbUserProfile | null>>();
const pendingIntentByEmail = new Map<string, { fullName?: string; role?: string }>();
let manualAuthFlowDepth = 0;

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [dbUser, setDbUser] = useState<DbUserProfile | null>(null);
  const [tokenRole, setTokenRole] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const syncProfile = async (
    firebaseUser: User,
    extraData?: { fullName?: string; role?: string }
  ): Promise<DbUserProfile | null> => {
    const emailKey = (firebaseUser.email || '').toLowerCase();
    const pendingIntent = emailKey ? pendingIntentByEmail.get(emailKey) : undefined;
    const effectiveRole = extraData?.role || pendingIntent?.role || undefined;
    const effectiveFullName =
      extraData?.fullName || pendingIntent?.fullName || firebaseUser.displayName || undefined;
    const syncKey = firebaseUser.uid;

    const existingSync = activeSyncPromises.get(syncKey);
    if (existingSync) {
      return existingSync;
    }

    const syncPromise = (async () => {
      try {
        const syncResult = await syncUserWithBackend({
          fullName: effectiveFullName,
          role: effectiveRole,
          avatarUrl: firebaseUser.photoURL || undefined,
        });

        // Force token refresh once to capture newly minted Firebase Custom Claims
        try {
          await firebaseUser.getIdToken(true);
          const refreshedResult = await firebaseUser.getIdTokenResult();
          const refreshedClaimRole = (refreshedResult.claims.role as string) || null;
          if (refreshedClaimRole) {
            setTokenRole(refreshedClaimRole.toUpperCase());
          } else if (syncResult?.user?.role) {
            setTokenRole(String(syncResult.user.role).toUpperCase());
          }
        } catch (tokenErr) {
          console.warn('[AuthProvider] Forced token refresh warning:', tokenErr);
        }

        if (syncResult?.user) {
          setDbUser(syncResult.user);
          return syncResult.user;
        }
        return null;
      } catch (syncErr: any) {
        if (syncErr?.response?.status === 403) {
          // Account deactivated by administrator — sign out immediately and bubble clear error
          const deactivatedMsg =
            syncErr.response?.data?.message ||
            syncErr.response?.data?.error?.message ||
            'Your account has been deactivated by an administrator.';
          await logoutUser().catch(() => {});
          setUser(null);
          setDbUser(null);
          setTokenRole(null);
          throw new Error(deactivatedMsg);
        }

        console.warn('[AuthProvider] Sync warning:', syncErr.message);
        try {
          const fetched = await fetchCurrentUserProfile();
          if (fetched?.user) {
            setDbUser(fetched.user);
            return fetched.user;
          }
        } catch {
          // Propagate unavailable/rate-limit state instead of forging a fake client role
        }
        throw syncErr;
      } finally {
        activeSyncPromises.delete(syncKey);
        if (emailKey && pendingIntentByEmail.has(emailKey)) {
          pendingIntentByEmail.delete(emailKey);
        }
      }
    })();

    activeSyncPromises.set(syncKey, syncPromise);
    return syncPromise;
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        // Defer state/sync if signIn/signUp/signInWithGoogle owns the active registration/login flow
        if (manualAuthFlowDepth > 0) {
          return;
        }
        setUser(currentUser);
        try {
          const tokenRes = await currentUser.getIdTokenResult();
          const claimRole = (tokenRes.claims.role as string) || null;
          if (claimRole) {
            setTokenRole(claimRole.toUpperCase());
          }
        } catch {
          // ignore token parse errors
        }
        try {
          await syncProfile(currentUser);
          setError(null);
        } catch (err: any) {
          setError(err.message || 'Authentication session validation failed.');
        }
      } else {
        setUser(null);
        setDbUser(null);
        setTokenRole(null);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const signIn = async (email: string, pass: string, role?: string): Promise<DbUserProfile | null> => {
    setError(null);
    setLoading(true);
    manualAuthFlowDepth += 1;
    const emailKey = email.trim().toLowerCase();
    if (role) {
      pendingIntentByEmail.set(emailKey, { role });
    }
    try {
      const cred = await loginWithEmail(email, pass);
      const synced = await syncProfile(cred.user, role ? { role } : undefined);
      setUser(cred.user);
      return synced;
    } catch (err: any) {
      pendingIntentByEmail.delete(emailKey);
      setError(err.message || 'Failed to sign in');
      throw err;
    } finally {
      manualAuthFlowDepth = Math.max(0, manualAuthFlowDepth - 1);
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
    manualAuthFlowDepth += 1;
    const emailKey = email.trim().toLowerCase();
    pendingIntentByEmail.set(emailKey, { fullName, role });
    try {
      const cred = await registerWithEmail(fullName, email, pass);
      const synced = await syncProfile(cred.user, { fullName, role });
      setUser(cred.user);
      return synced;
    } catch (err: any) {
      pendingIntentByEmail.delete(emailKey);
      setError(err.message || 'Failed to register account');
      throw err;
    } finally {
      manualAuthFlowDepth = Math.max(0, manualAuthFlowDepth - 1);
      setLoading(false);
    }
  };

  const signInWithGoogle = async (role?: string): Promise<DbUserProfile | null> => {
    setError(null);
    setLoading(true);
    manualAuthFlowDepth += 1;
    try {
      const cred = await loginWithGoogle();
      const emailKey = (cred.user.email || '').toLowerCase();
      if (emailKey && role) {
        pendingIntentByEmail.set(emailKey, { role });
      }
      const synced = await syncProfile(cred.user, { role });
      setUser(cred.user);
      return synced;
    } catch (err: any) {
      setError(err.message || 'Google sign-in failed');
      throw err;
    } finally {
      manualAuthFlowDepth = Math.max(0, manualAuthFlowDepth - 1);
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
      setTokenRole(null);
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
    if (auth.currentUser) {
      await syncProfile(auth.currentUser);
    }
  };

  const role = (dbUser?.role || tokenRole || 'CANDIDATE').toUpperCase();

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
        signInWithGoogle,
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
