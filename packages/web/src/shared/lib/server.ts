const DEFAULT_SERVER_URL = 'http://localhost:4000';
const API_PREFIX = '/api/v1';

export const withApiPrefix = (baseUrl: string): string => {
  let trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith('/')) {
    trimmed = `https://${trimmed}`;
  }
  if (trimmed.endsWith(API_PREFIX)) {
    return trimmed;
  }
  return `${trimmed}${API_PREFIX}`;
};

export const resolveServerUrl = (): string => {
  const customUrl = import.meta.env?.VITE_SERVER_URL?.trim();
  if (customUrl && customUrl.length > 0) {
    return withApiPrefix(customUrl);
  }

  if (import.meta.env.PROD && typeof window !== 'undefined') {
    return withApiPrefix(window.location.origin);
  }

  return withApiPrefix(DEFAULT_SERVER_URL);
};
