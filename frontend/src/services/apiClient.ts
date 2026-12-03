import axios, { AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import {
  clearAuthTokens,
  getAccessToken,
  getRefreshToken,
  refreshSessionTokens,
} from './authService';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

/**
 * Pre-configured Axios instance with automatic JWT Bearer token injection
 */
export const apiClient: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
});

/**
 * Request interceptor: injects active JWT access token into Authorization header
 */
apiClient.interceptors.request.use(
  async (config: InternalAxiosRequestConfig) => {
    const token = getAccessToken();
    if (token) {
      if (config.headers && typeof (config.headers as any).set === 'function') {
        (config.headers as any).set('Authorization', `Bearer ${token}`);
      }
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

/**
 * Response interceptor: silently refreshes expired JWT access token once on 401
 * without interrupting the user with session timeout popups.
 */
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error?.config as
      | (InternalAxiosRequestConfig & { _retry?: boolean })
      | undefined;
    const reqUrl = originalRequest?.url || '';
    const isAuthMutation =
      reqUrl.includes('/auth/login') ||
      reqUrl.includes('/auth/register') ||
      reqUrl.includes('/auth/refresh');

    if (
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !isAuthMutation &&
      getRefreshToken()
    ) {
      originalRequest._retry = true;
      try {
        const refreshedToken = await refreshSessionTokens();
        if (refreshedToken) {
          if (originalRequest.headers && typeof (originalRequest.headers as any).set === 'function') {
            (originalRequest.headers as any).set('Authorization', `Bearer ${refreshedToken}`);
          } else if (originalRequest.headers) {
            (originalRequest.headers as any).Authorization = `Bearer ${refreshedToken}`;
          }
          return apiClient(originalRequest);
        }
      } catch (refreshError) {
        clearAuthTokens();
        console.warn('[ApiClient] Silent JWT refresh failed:', refreshError);
      }
    }
    return Promise.reject(error);
  }
);

/**
 * Fetches database profile for current authenticated JWT user
 */
export async function fetchCurrentUserProfile() {
  const response = await apiClient.get('/auth/me');
  return response.data;
}
