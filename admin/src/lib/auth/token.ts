// The Bearer token of the signed-in user (contracts/README.md §6): POST /auth/login gives it
// with its expiry (12 h); every request sends `Authorization: Bearer <token>`. Kept in
// localStorage so a reload or a new tab stays signed in; dropped on sign-out and on any 401.
export const TOKEN_STORAGE_KEY = 'bq.admin.token';

interface stored {
  token: string;
  expires_at: string;
}

let memory: stored | null = null;

function read(): stored | null {
  try {
    const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as stored) : null;
  } catch {
    return memory; // private mode or no storage: this tab only
  }
}

/** The token, or null when there is none or it has expired. */
export function get_token(now: number = Date.now()): string | null {
  const s = read();
  if (!s?.token) return null;
  if (Date.parse(s.expires_at) <= now) {
    clear_token();
    return null;
  }
  return s.token;
}

export function set_token(token: string, expires_at: string): void {
  memory = { token, expires_at };
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(memory));
  } catch {
    /* kept in memory */
  }
}

export function clear_token(): void {
  memory = null;
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    /* nothing stored */
  }
}

/** Headers for requests that do not go through the typed client (uploads). */
export function auth_header(): Record<string, string> {
  const t = get_token();
  return t ? { authorization: `Bearer ${t}` } : {};
}
