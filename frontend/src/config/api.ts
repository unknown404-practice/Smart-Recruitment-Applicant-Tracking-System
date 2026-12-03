export function resolveApiBaseUrl(
  rawEnvUrl: string | undefined = import.meta.env.VITE_API_URL,
  isProd: boolean = import.meta.env.PROD
): string {
  const normalized = (rawEnvUrl || '').trim().replace(/\/+$/, '');

  if (!normalized) {
    return isProd ? '/api' : 'http://localhost:5000/api';
  }

  if (normalized === '/api' || normalized.endsWith('/api')) {
    return normalized;
  }

  return `${normalized}/api`;
}

export const API_BASE_URL = resolveApiBaseUrl();
