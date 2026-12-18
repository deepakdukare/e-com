const API_BASE = '/api/v1';

let accessToken: string | null = localStorage.getItem('cc_access_token');
let refreshToken: string | null = localStorage.getItem('cc_refresh_token');

export function setAuthTokens(access: string | null, refresh: string | null) {
  accessToken = access;
  refreshToken = refresh;
  if (access) localStorage.setItem('cc_access_token', access);
  else localStorage.removeItem('cc_access_token');

  if (refresh) localStorage.setItem('cc_refresh_token', refresh);
  else localStorage.removeItem('cc_refresh_token');
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function getStoredRefreshToken(): string | null {
  return refreshToken;
}

function getCsrfCookie(): string | null {
  const match = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

async function tryRefreshToken(): Promise<boolean> {
  if (!refreshToken) return false;
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ refreshToken }),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { accessToken: string; refreshToken: string };
    setAuthTokens(data.accessToken, data.refreshToken);
    return true;
  } catch {
    return false;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  retry = true
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  const method = (options.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrf = getCsrfCookie();
    if (csrf) {
      headers.set('X-CSRF-Token', csrf);
    }
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && !path.startsWith('/auth/')) {
    if (retry && refreshToken) {
      const refreshed = await tryRefreshToken();
      if (refreshed) {
        return apiRequest<T>(path, options, false);
      }
    }
    setAuthTokens(null, null);
    localStorage.removeItem('cc_user');
    window.dispatchEvent(new Event('cc:session-expired'));
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    if (contentType.includes('application/json')) {
      const errBody = (await res.json()) as { error?: { message?: string } };
      message = errBody.error?.message || message;
    }
    throw new Error(message);
  }

  if (contentType.includes('text/csv')) {
    return (await res.text()) as unknown as T;
  }

  return (await res.json()) as T;
}

export function createPlatformWebSocket(
  onMessage: (msg: { type: string; event?: { name: string; payload: unknown } }) => void,
  onStatusChange?: (connected: boolean) => void
): WebSocket | null {
  if (!accessToken || typeof WebSocket === 'undefined') return null;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${window.location.host}/ws?token=${encodeURIComponent(accessToken)}`);

  ws.onopen = () => onStatusChange?.(true);
  ws.onclose = () => onStatusChange?.(false);
  ws.onerror = () => onStatusChange?.(false);
  ws.onmessage = (e) => {
    try {
      onMessage(JSON.parse(String(e.data)));
    } catch {
      // ignore malformed ws message
    }
  };
  return ws;
}
