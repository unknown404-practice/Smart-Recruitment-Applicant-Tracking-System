import axios, { AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import { auth } from '../config/firebaseClient';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

/**
 * Pre-configured Axios instance with automatic Firebase ID Token injection
 */
export const apiClient: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
});

/**
 * Request interceptor: injects fresh Firebase ID Token into Authorization header
 */
apiClient.interceptors.request.use(
  async (config: InternalAxiosRequestConfig) => {
    try {
      if (typeof auth.authStateReady === 'function') {
        await auth.authStateReady();
      }
      const currentUser = auth.currentUser;
      if (currentUser) {
        const idToken = await currentUser.getIdToken();
        if (idToken) {
          if (config.headers && typeof (config.headers as any).set === 'function') {
            (config.headers as any).set('Authorization', `Bearer ${idToken}`);
          }
          config.headers.Authorization = `Bearer ${idToken}`;
        }
      }
    } catch (error) {
      console.warn('[ApiClient] Failed to acquire Firebase ID token:', error);
    }
    return config;
  },
  (error) => Promise.reject(error)
);

/**
 * Response interceptor: silently refreshes expired Firebase ID token once on 401
 * without interrupting the user with session timeout popups.
 */
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error?.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined;
    if (error.response?.status === 401 && originalRequest && !originalRequest._retry && auth.currentUser) {
      originalRequest._retry = true;
      try {
        const refreshedToken = await auth.currentUser.getIdToken(true);
        if (refreshedToken) {
          if (originalRequest.headers && typeof (originalRequest.headers as any).set === 'function') {
            (originalRequest.headers as any).set('Authorization', `Bearer ${refreshedToken}`);
          } else if (originalRequest.headers) {
            (originalRequest.headers as any).Authorization = `Bearer ${refreshedToken}`;
          }
          return apiClient(originalRequest);
        }
      } catch (refreshError) {
        console.warn('[ApiClient] Silent Firebase token refresh failed:', refreshError);
      }
    }
    return Promise.reject(error);
  }
);

/**
 * Synchronizes Firebase authenticated user with backend PostgreSQL database
 */
export async function syncUserWithBackend(userData?: {
  fullName?: string;
  role?: string;
  avatarUrl?: string;
  companyId?: string | null;
}) {
  const response = await apiClient.post('/auth/sync', userData || {});
  return response.data;
}

/**
 * Fetches database profile for current user
 */
export async function fetchCurrentUserProfile() {
  const response = await apiClient.get('/auth/me');
  return response.data;
}
