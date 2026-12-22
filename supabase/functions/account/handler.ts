// Account actions that need the server key. The caller is always the signed-in user, acting on their own account.
import { admin, type Env, type Fetch, json } from "../_shared/http.ts";
import { send } from "../_shared/email.ts";

const RECENT_SECONDS = 600; // deleting needs a sign-in within the last 10 minutes

export async function handle(req: Request, env: Env, f: Fetch = fetch): Promise<Response> {
  const origin = req.headers.get("origin") ?? "";
  const allowed = [env("SITE_URL"), ...(env("ALLOWED_ORIGINS") ?? "").split(",")].filter(Boolean).includes(origin);
  const cors: Record<string, string> = allowed ? { "access-control-allow-origin": origin, "access-control-allow-headers": "authorization, apikey, content-type, x-client-info", "access-control-allow-methods": "POST", vary: "origin" } : {};
  const reply = (s: number, b: unknown) => json(s, b, cors);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Not allowed" });
  if (!allowed) return reply(403, { error: "Not allowed from this address" });

  const call = admin(env, f), token = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, "");
  if (token.split(".").length !== 3) return reply(401, { error: "Please sign in" });
  // Supabase Auth checks the token's signature, expiry and session.
  const who = await call("GET", "/auth/v1/user", undefined, { authorization: "Bearer " + token });
  if (!who.ok) return reply(401, { error: "Please sign in again" });
  const user = await who.json();
  const claims = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  const input = await req.json().catch(() => ({}));

  const limited = async (name: string, max: number) => {
    const r = await call("POST", "/rest/v1/rpc/consume_rate_limit", { p_bucket: `${name}:${user.id}`, p_max: max, p_window_seconds: 3600 });
    return !r.ok || (await r.json()) !== true; // if the check itself fails, refuse
  };

  if (input.action === "welcome") {
    // Take the queued email in one step, so two tabs cannot both send it.
    const r = await call("PATCH", `/rest/v1/email_outbox?to_user=eq.${user.id}&template=eq.welcome&status=eq.queued`, { status: "sending", attempts: 1 }, { prefer: "return=representation" });
    const rows = r.ok ? await r.json() : [];
    if (!rows.length) return reply(200, { sent: false });
    let ok = true;
    try {
      await send(env, f, user.email, { subject: "Welcome to MFV", heading: "Your account is ready", body: ["Convert files in your browser, send them to any device, and keep track of both in one place.", "Converting still happens on your own device. Having an account doesn't change that."], button: ["Open MFV", env("SITE_URL") + "/#/account"], foot: "You're receiving this because you created an MFV account." }, "welcome-" + user.id);
    } catch { ok = false; }
    await call("PATCH", `/rest/v1/email_outbox?id=eq.${rows[0].id}`, ok ? { status: "sent", sent_at: new Date().toISOString() } : { status: "failed", last_error: "Could not send" });
    return reply(200, { sent: ok });
  }

  if (input.action === "delete") {
    if (input.confirm !== "DELETE") return reply(400, { error: "Type DELETE to confirm" });
    if (await limited("account-delete", 5)) return reply(429, { error: "Too many attempts. Try again in an hour." });
    const signedIn = Math.max(0, ...(claims.amr ?? []).map((a: { timestamp?: number }) => Number(a.timestamp) || 0));
    if (Date.now() / 1000 - signedIn > RECENT_SECONDS) return reply(403, { error: "For your security, sign in again first", code: "reauth" });
    if ((user.factors ?? []).some((x: { status: string }) => x.status === "verified") && claims.aal !== "aal2") return reply(403, { error: "Finish two-step sign-in first", code: "reauth" });
    const staff = await call("GET", `/rest/v1/admin_members?user_id=eq.${user.id}&select=user_id`);
    if (!staff.ok) return reply(503, { error: "Could not check the account. Try again." });
    if ((await staff.json()).length) return reply(403, { error: "This is a staff account. Ask a Super Admin to remove your staff access first." });
    const gone = await call("DELETE", `/auth/v1/admin/users/${user.id}`); // the database removes everything linked to it
    if (!gone.ok) return reply(502, { error: "The account could not be deleted. Nothing was changed." });
    await send(env, f, user.email, { subject: "Your MFV account was deleted", heading: "Your account is deleted", body: ["Your profile, history and settings have been removed. You can still use MFV without an account."], foot: "This is the last email we will send you." }).catch(() => {});
    return reply(200, { deleted: true });
  }
  return reply(400, { error: "Unknown action" });
}
