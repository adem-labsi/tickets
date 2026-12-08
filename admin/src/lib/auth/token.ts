// The Bearer token of the signed-in user (contracts/README.md §6): POST /auth/login gives it
// with its expiry (12 h); every request sends `Authorization: Bearer <token>`. Kept in
// localStorage so a reload or a new tab stays signed in; dropped on sign-out and on any 401.
export const TOKEN_STORAGE_KEY = 'bq.admin.token';

interface Stored {
  token: string;
  expiresAt: string;
}

let memory: Stored | null = null;

function read(): Stored | null {
  try {
    const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return memory; // private mode or no storage: this tab only
  }
}

/** The token, or null when there is none or it has expired. */
export function getToken(now: number = Date.now()): string | null {
  const s = read();
  if (!s?.token) return null;
  if (Date.parse(s.expiresAt) <= now) {
    clearToken();
    return null;
  }
  return s.token;
}

export function setToken(token: string, expiresAt: string): void {
  memory = { token, expiresAt };
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(memory));
  } catch {
    /* kept in memory */
  }
}

export function clearToken(): void {
  memory = null;
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    /* nothing stored */
  }
}

/** Headers for requests that do not go through the typed client (uploads). */
export function authHeader(): Record<string, string> {
  const t = getToken();
  return t ? { authorization: `Bearer ${t}` } : {};
}
