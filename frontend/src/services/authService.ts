import axios from 'axios';
import { API_BASE_URL } from '../config/api';

const ACCESS_TOKEN_KEY = 'smart_ats_access_token';
const REFRESH_TOKEN_KEY = 'smart_ats_refresh_token';

let inflightRefreshPromise: Promise<string> | null = null;

export interface JwtAuthResponse {
  success: boolean;
  message?: string;
  token?: string;
  accessToken: string;
  refreshToken: string;
  expiresIn?: number;
  user: any;
}

export function getAccessToken(): string | null {
  try {
    return localStorage.getItem(ACCESS_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getRefreshToken(): string | null {
  try {
    return localStorage.getItem(REFRESH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAuthTokens(accessToken: string, refreshToken?: string | null): void {
  try {
    localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
    if (refreshToken) {
      localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
    }
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export function clearAuthTokens(): void {
  try {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
  } catch {
    // ignore
  }
}

/**
 * Extracts a clean, human-readable error message from Axios/API responses.
 */
export function formatAuthError(error: any): string {
  const apiMsg =
    error?.response?.data?.error?.message ||
    error?.response?.data?.message ||
    error?.message;
  return apiMsg || 'Authentication error occurred. Please try again.';
}

/**
 * Sign in existing user with email and password via /api/auth/login.
 */
export async function loginWithEmail(email: string, pass: string): Promise<JwtAuthResponse> {
  try {
    const res = await axios.post<JwtAuthResponse>(`${API_BASE_URL}/auth/login`, {
      email,
      password: pass,
    });
    if (res.data?.accessToken) {
      setAuthTokens(res.data.accessToken, res.data.refreshToken);
    }
    return res.data;
  } catch (error: any) {
    throw new Error(formatAuthError(error));
  }
}

/**
 * Register a new user with name, email, password, and role via /api/auth/register.
 */
export async function registerWithEmail(
  name: string,
  email: string,
  pass: string,
  role?: string
): Promise<JwtAuthResponse> {
  try {
    const res = await axios.post<JwtAuthResponse>(`${API_BASE_URL}/auth/register`, {
      fullName: name,
      email,
      password: pass,
      role: role || 'CANDIDATE',
    });
    if (res.data?.accessToken) {
      setAuthTokens(res.data.accessToken, res.data.refreshToken);
    }
    return res.data;
  } catch (error: any) {
    throw new Error(formatAuthError(error));
  }
}

/**
 * Silently exchanges the stored refresh token for a fresh JWT access + refresh pair.
 * Deduplicates concurrent refresh calls across parallel Axios requests.
 */
export async function refreshSessionTokens(): Promise<string> {
  if (inflightRefreshPromise) {
    return inflightRefreshPromise;
  }

  const refreshToken = getRefreshToken();
  if (!refreshToken) {
    clearAuthTokens();
    throw new Error('No refresh token available');
  }

  inflightRefreshPromise = (async () => {
    try {
      const res = await axios.post<JwtAuthResponse>(`${API_BASE_URL}/auth/refresh`, {
        refreshToken,
      });
      if (!res.data?.accessToken) {
        throw new Error('Invalid refresh response');
      }
      setAuthTokens(res.data.accessToken, res.data.refreshToken);
      return res.data.accessToken;
    } catch (err) {
      clearAuthTokens();
      throw err;
    } finally {
      inflightRefreshPromise = null;
    }
  })();

  return inflightRefreshPromise;
}

/**
 * Dispatches password reset request to /api/auth/forgot-password.
 */
export async function resetPassword(email: string): Promise<void> {
  try {
    await axios.post(`${API_BASE_URL}/auth/forgot-password`, { email });
  } catch (error: any) {
    throw new Error(formatAuthError(error));
  }
}

/**
 * Completes a password reset using a single-use reset token from email link.
 */
export async function completePasswordReset(token: string, newPassword: string): Promise<void> {
  try {
    await axios.post(`${API_BASE_URL}/auth/reset-password`, { token, newPassword });
  } catch (error: any) {
    throw new Error(formatAuthError(error));
  }
}

/**
 * Accepts a workspace invitation token and activates the invited user account.
 */
export async function acceptInvite(
  token: string,
  password: string,
  fullName?: string
): Promise<JwtAuthResponse> {
  try {
    const res = await axios.post<JwtAuthResponse>(`${API_BASE_URL}/auth/accept-invite`, {
      token,
      password,
      ...(fullName ? { fullName } : {}),
    });
    if (res.data?.accessToken) {
      setAuthTokens(res.data.accessToken, res.data.refreshToken);
    }
    return res.data;
  } catch (error: any) {
    throw new Error(formatAuthError(error));
  }
}

/**
 * Signs out current user, revokes refresh tokens on server, and clears local JWT storage.
 */
export async function logoutUser(): Promise<void> {
  const token = getAccessToken();
  clearAuthTokens();
  try {
    await axios.post(
      `${API_BASE_URL}/auth/logout`,
      {},
      token ? { headers: { Authorization: `Bearer ${token}` } } : undefined
    );
  } catch {
    // Local tokens are already cleared; ignore network errors during logout
  }
}
