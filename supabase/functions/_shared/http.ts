// Shared helpers for MFV Edge Functions. No outside packages.
export type Fetch = typeof fetch;
export type Env = (name: string) => string | undefined;

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });

/** The server key. It bypasses Row Level Security, so it must never leave the function. */
export function secretKey(env: Env): string {
  try {
    const keys = JSON.parse(env("SUPABASE_SECRET_KEYS") ?? "{}");
    if (keys.default) return keys.default;
  } catch { /* fall through to the older key */ }
  return env("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

/** Calls this project's own API with the server key. */
export function admin(env: Env, f: Fetch) {
  const key = secretKey(env), base = env("SUPABASE_URL") ?? "";
  // New keys go in "apikey" only. The older kind is a JWT and is also expected in Authorization.
  const auth: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, authorization: "Bearer " + key };
  return (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    f(base + path, { method, headers: { ...auth, "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
}
