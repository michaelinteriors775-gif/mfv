// Run with: deno test supabase/functions/tests
import { handle as email, messages } from "../send-email/handler.ts";
import { handle as account } from "../account/handler.ts";
import { render } from "../_shared/email.ts";

const eq = (a: unknown, b: unknown, m = "") => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const SITE = "https://mfv.test", RAW = btoa("a-test-signing-key-32-bytes-long!");
const vars: Record<string, string> = { SITE_URL: SITE, SUPABASE_URL: "https://db.test", SUPABASE_SECRET_KEYS: '{"default":"sb_secret_test"}', SEND_EMAIL_HOOK_SECRET: "v1,whsec_" + RAW, RESEND_API_KEY: "re_test", EMAIL_FROM: "MFV <hi@mfv.test>" };
const env = (n: string) => vars[n];

type Call = { method: string; url: string; body: any; headers: Headers };
function net(answer: (c: Call) => [number, unknown]) {
  const calls: Call[] = [];
  const f = ((u: string, o: RequestInit) => {
    const c = { method: o.method!, url: String(u), body: o.body ? JSON.parse(String(o.body)) : null, headers: new Headers(o.headers) };
    calls.push(c); const [s, b] = answer(c);
    return Promise.resolve(new Response(JSON.stringify(b), { status: s }));
  }) as unknown as typeof fetch;
  return { f, calls };
}

// ---------- send-email ----------
async function signed(payload: unknown, at = Date.now(), secret = RAW) {
  const body = JSON.stringify(payload), ts = String(Math.floor(at / 1000));
  const key = await crypto.subtle.importKey("raw", Uint8Array.from(atob(secret), (c) => c.charCodeAt(0)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`msg1.${ts}.${body}`)))));
  return new Request("https://fn.test", { method: "POST", body, headers: { "webhook-id": "msg1", "webhook-timestamp": ts, "webhook-signature": "v1," + sig } });
}
const signup = { user: { email: "a@test.dev" }, email_data: { email_action_type: "signup", token_hash: "h1", redirect_to: "https://evil.test" } };

Deno.test("a signed request sends one email with our own link", async () => {
  const n = net(() => [200, {}]); const r = await email(await signed(signup), env, n.f);
  eq(r.status, 200); eq(n.calls.length, 1); eq(n.calls[0].body.to, ["a@test.dev"]);
  if (!n.calls[0].body.html.includes("https://mfv.test/?token_hash=h1&amp;type=signup") || n.calls[0].body.html.includes("evil")) throw new Error("wrong link");
});
Deno.test("a wrong key, an old request or no signature is refused", async () => {
  const n = net(() => [200, {}]);
  eq((await email(await signed(signup, Date.now(), btoa("some-other-key-that-is-not-ours!")), env, n.f)).status, 401);
  eq((await email(await signed(signup, Date.now() - 600_000), env, n.f)).status, 401);
  eq((await email(new Request("https://fn.test", { method: "POST", body: "{}" }), env, n.f)).status, 401);
  eq((await email(await signed(signup), () => undefined, n.f)).status, 401, "no secret set");
  eq(n.calls.length, 0);
});
Deno.test("a sending failure is reported, not hidden", async () => {
  eq((await email(await signed(signup), env, net(() => [500, {}]).f)).status, 500);
});
Deno.test("an email change sends each address its own link", () => {
  const list = messages({ user: { email: "old@x.dev", new_email: "new@x.dev" }, email_data: { email_action_type: "email_change", token_hash: "forNew", token_hash_new: "forOld" } }, SITE);
  eq(list.map(([to, m]) => [to, m.button![1].match(/token_hash=(\w+)/)![1]]), [["old@x.dev", "forOld"], ["new@x.dev", "forNew"]]);
});
Deno.test("templates escape text", () => {
  if (render({ subject: "s", heading: "<script>", body: ["a & b"] }, SITE).html.includes("<script>")) throw new Error("not escaped");
});

// ---------- account ----------
const jwt = (c: unknown) => "h." + btoa(JSON.stringify(c)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_") + ".s";
const now = () => Math.floor(Date.now() / 1000);
const ask = (body: unknown, claims: unknown = { aal: "aal1", amr: [{ method: "password", timestamp: now() }] }, origin = SITE) =>
  new Request("https://fn.test", { method: "POST", headers: { origin, authorization: "Bearer " + jwt(claims) }, body: JSON.stringify(body) });
const world = (o: { factors?: unknown[]; staff?: unknown[]; user?: number; limit?: boolean; del?: number; queued?: unknown[] } = {}) => net((c) =>
  c.url.endsWith("/auth/v1/user") ? [o.user ?? 200, { id: "u1", email: "a@test.dev", factors: o.factors }] :
  c.url.includes("consume_rate_limit") ? [200, o.limit ?? true] :
  c.url.includes("admin_members") ? [200, o.staff ?? []] :
  c.url.includes("/admin/users/") ? [o.del ?? 200, {}] :
  c.url.includes("email_outbox?to_user") ? [200, o.queued ?? []] : [200, {}]);
const del = { action: "delete", confirm: "DELETE" };
const deleted = (n: { calls: Call[] }) => n.calls.filter((c) => c.method === "DELETE").map((c) => c.url);

Deno.test("deleting removes only the caller's account", async () => {
  const n = world(); const r = await account(ask({ ...del, user_id: "someone-else" }), env, n.f);
  eq(r.status, 200); eq(deleted(n), ["https://db.test/auth/v1/admin/users/u1"]);
});
for (const [name, req, w, status] of [
  ["without typing DELETE", () => ask({ action: "delete" }), {}, 400],
  ["with an old sign-in", () => ask(del, { aal: "aal1", amr: [{ timestamp: now() - 3600 }] }), {}, 403],
  ["with no sign-in time", () => ask(del, { aal: "aal1" }), {}, 403],
  ["when the second step is missing", () => ask(del), { factors: [{ status: "verified" }] }, 403],
  ["for staff", () => ask(del), { staff: [{ user_id: "u1" }] }, 403],
  ["with a rejected token", () => ask(del), { user: 401 }, 401],
  ["over the limit", () => ask(del), { limit: false }, 429],
  ["from another website", () => ask(del, undefined, "https://evil.test"), {}, 403],
] as [string, () => Request, Parameters<typeof world>[0], number][]) {
  Deno.test("deleting is refused " + name, async () => { const n = world(w); eq((await account(req(), env, n.f)).status, status); eq(deleted(n), []); });
}
Deno.test("a failed deletion is not reported as done", async () => { eq((await account(ask(del), env, world({ del: 500 }).f)).status, 502); });
Deno.test("the welcome email is sent once", async () => {
  const sent = (n: { calls: Call[] }) => n.calls.filter((c) => c.url.includes("resend")).length;
  const a = world({ queued: [{ id: 1 }] }), b = world();
  await account(ask({ action: "welcome" }), env, a.f); await account(ask({ action: "welcome" }), env, b.f); eq([sent(a), sent(b)], [1, 0]);
});
Deno.test("the server key goes only to our own project", async () => {
  const n = world(); await account(ask(del), env, n.f);
  for (const c of n.calls) if (!c.url.startsWith("https://db.test/") && JSON.stringify([...c.headers]).includes("sb_secret")) throw new Error("leaked to " + c.url);
});
