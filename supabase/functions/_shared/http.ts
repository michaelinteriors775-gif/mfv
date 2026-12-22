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

/** Only MFV's own pages may call these functions from a browser. */
export function cors(req: Request, env: Env, methods: string) {
  const origin = req.headers.get("origin") ?? "";
  const allowed = !!origin && [env("SITE_URL"), ...(env("ALLOWED_ORIGINS") ?? "").split(",").map((s) => s.trim())].filter(Boolean).includes(origin);
  const headers: Record<string, string> = allowed
    ? { "access-control-allow-origin": origin, "access-control-allow-headers": "authorization, apikey, content-type, x-client-info, x-mfv-token", "access-control-allow-methods": methods, "access-control-max-age": "3600", vary: "origin" }
    : {};
  return { allowed, headers };
}

// deno-lint-ignore no-explicit-any
export type Session = { user: any; claims: any };
/** Who is calling, or null. Supabase Auth checks the token's signature, expiry and session. */
export async function session(req: Request, call: ReturnType<typeof admin>): Promise<Session | null> {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, "");
  if (token.split(".").length !== 3) return null;
  const who = await call("GET", "/auth/v1/user", undefined, { authorization: "Bearer " + token });
  if (!who.ok) return null;
  return { user: await who.json(), claims: JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) };
}
/** True if the account has two-step sign-in on and this session has not done it. */
export const needsTwoStep = (s: Session) =>
  (s.user.factors ?? []).some((x: { status: string }) => x.status === "verified") && s.claims.aal !== "aal2";

/** An error whose message is meant for the person using MFV. */
export class Refused extends Error {
  constructor(public status: number, message: string) { super(message); }
}
/** Calls a database function. Errors it raises with a PTnnn code become HTTP status nnn. */
export async function rpc(call: ReturnType<typeof admin>, name: string, args: Record<string, unknown>) {
  const r = await call("POST", "/rest/v1/rpc/" + name, args), b = await r.json().catch(() => null);
  if (r.ok) return b;
  if (/^PT[45]\d\d$/.test(b?.code ?? "")) throw new Refused(Number(b.code.slice(2)), b.message);
  throw Object.assign(new Error(`${name}: ${r.status} ${b?.code ?? ""}`), { code: b?.code });
}

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
export const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
/** A keyed hash, so stored values cannot be reversed by trying every IP address or code. */
export async function keyed(env: Env, kind: string, value: string) {
  const k = await crypto.subtle.importKey("raw", enc.encode(secretKey(env)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(kind + "|" + value)));
}
/** Stands in for the visitor in rate limits. The address itself is never stored. */
export const visitor = async (req: Request, env: Env) => {
  const h = req.headers, ip = h.get("cf-connecting-ip") || h.get("x-real-ip") || (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  return (await keyed(env, "ip", ip)).slice(0, 24);
};
