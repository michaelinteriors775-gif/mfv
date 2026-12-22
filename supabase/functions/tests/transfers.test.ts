// Run with: deno test supabase/functions/tests
import { handle as transfers, normCode, safeName } from "../transfers/handler.ts";
import { handle as jobs } from "../jobs/handler.ts";
import { handle as unsubscribe } from "../unsubscribe/handler.ts";
import { compose, unsubscribeToken } from "../_shared/queued.ts";
import { handle as track } from "../track/handler.ts";
import { presign } from "../_shared/storage.ts";
import { sha256 } from "../_shared/http.ts";

const eq = (a: unknown, b: unknown, m = "") => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const SITE = "https://mfv.test", ID = "a".repeat(22), KEY = "t/" + ID + "/f1", JOBS = "j".repeat(64);
const vars: Record<string, string> = { SITE_URL: SITE, SUPABASE_URL: "https://db.test", SUPABASE_SECRET_KEYS: '{"default":"sb_secret_test"}', R2_ACCOUNT_ID: "acct", R2_ACCESS_KEY_ID: "ak", R2_SECRET_ACCESS_KEY: "sk", R2_BUCKET: "b" };
const env = (n: string) => vars[n];
// deno-lint-ignore no-explicit-any
type Call = { method: string; path: string; host: string; body: any };
type World = { status?: string; owner?: string | null; token?: string; stored?: number | null; limit?: boolean; user?: string | null; factors?: unknown[]; rpc?: Record<string, [number, unknown]>; r2?: number; queue?: string[][]; mail?: unknown[][]; resend?: number; settings?: { key: string; value: unknown }[]; pictures?: number };

/** A pretend database and storage that records every call. */
async function world(o: World = {}) {
  const calls: Call[] = [], hash = await sha256(o.token ?? "tok"), queue = [...(o.queue ?? [])], mail = [...(o.mail ?? [])];
  const row = { id: ID, owner_id: o.owner ?? null, status: o.status ?? "ready", owner_token_hash: hash, total_bytes: 5, downloads: 0, created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 3600e3).toISOString(), files: [{ fid: "f1", name: "a.txt", size: 5, mime: "text/plain", storage_key: KEY }] };
  const f = ((u: string, init: RequestInit) => {
    const url = new URL(String(u)), c = { method: init.method!, host: url.host, path: url.pathname + url.search, body: init.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    const R = (s: number, b: unknown, h = {}) => Promise.resolve(new Response(init.method === "HEAD" || s === 204 ? null : JSON.stringify(b), { status: s, headers: h }));
    if (url.host.endsWith("r2.cloudflarestorage.com")) return init.method === "HEAD" ? (o.stored === null ? R(404, null) : R(200, null, { "content-length": String(o.stored ?? 5) })) : R(o.r2 ?? 204, {});
    if (url.host === "api.resend.com") return R(o.resend ?? 200, {});
    if (url.pathname === "/auth/v1/user") return o.user ? R(200, { id: o.user, factors: o.factors }) : R(401, {});
    const fn = url.pathname.split("/rpc/")[1];
    if (fn && o.rpc?.[fn]) return R(...o.rpc[fn]);
    if (fn === "consume_rate_limit") return R(200, o.limit ?? true);
    if (fn === "create_transfer") return R(200, new Date(Date.now() + 3600e3).toISOString());
    if (fn === "issue_download") return R(200, row.files);
    if (fn === "check_jobs_key") return R(200, c.body.p_key === JOBS);
    if (fn === "take_storage_deletions") return R(200, queue.shift() ?? []);
    if (fn === "take_emails") return R(200, mail.shift() ?? []);
    if (fn) return R(200, true);
    if (url.pathname.endsWith("platform_settings")) return R(200, o.settings ?? [{ key: "transfer_max_mb", value: 50 }]);
    if (url.pathname.startsWith("/storage/v1/")) return R(o.pictures ?? 200, []);
    return R(200, url.search.includes(ID) || url.search.includes("code_hash") ? [row] : []);
  }) as unknown as typeof fetch;
  return { f, calls, did: (name: string) => calls.filter((c) => c.path.includes("/rpc/" + name)) };
}
const jwt = (c: unknown) => "h." + btoa(JSON.stringify(c)).replace(/=+$/, "") + ".s";
const ask = (method: string, query: string, o: { body?: unknown; token?: string; aal?: string; origin?: string } = {}) =>
  new Request("https://fn.test/?" + query, { method, headers: { origin: o.origin ?? SITE, ...(o.token ? { "x-mfv-token": o.token } : {}), ...(o.aal ? { authorization: "Bearer " + jwt({ aal: o.aal }) } : {}) }, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
const file = { files: [{ name: "../a<b>.txt", size: 5, type: "text/plain" }], expiryHours: 1 };

Deno.test("signing matches Amazon's published example", async () => {
  const u = await presign({ method: "GET", host: "examplebucket.s3.amazonaws.com", path: "/test.txt", accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1", expires: 86400, date: new Date("2013-05-24T00:00:00Z") });
  eq(u.split("X-Amz-Signature=")[1], "aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404");
});
Deno.test("creating a link stores hashes, never the code or token", async () => {
  const w = await world(), r = await transfers(ask("POST", "action=create", { body: file }), env, w.f), j = await r.json(), sent = w.did("create_transfer")[0].body;
  eq(r.status, 200); eq(j.id.length, 22); eq(j.code.length, 10); eq(j.uploads.length, 1);
  eq(sent.p_owner, null); eq(sent.p_token_hash, await sha256(j.token)); eq(sent.p_files[0].name.includes("<") || sent.p_files[0].name.includes("/"), false);
  if (JSON.stringify(sent).includes(j.code) || JSON.stringify(sent).includes(j.token)) throw new Error("secret stored");
  if (!j.uploads[0].url.includes("X-Amz-SignedHeaders=content-length%3Bhost")) throw new Error("the upload size is not fixed");
});
Deno.test("a signed-in sender owns the link; an unfinished two-step sign-in is refused", async () => {
  const w = await world({ user: "u1" }); await transfers(ask("POST", "action=create", { body: file, aal: "aal1" }), env, w.f); eq(w.did("create_transfer")[0].body.p_owner, "u1");
  const x = await world({ user: "u1", factors: [{ status: "verified" }] }); eq((await transfers(ask("POST", "action=create", { body: file, aal: "aal1" }), env, x.f)).status, 401); eq(x.did("create_transfer").length, 0);
  const y = await world({ user: null }); eq((await transfers(ask("POST", "action=create", { body: file, aal: "aal1" }), env, y.f)).status, 401, "expired session");
});
Deno.test("limits set in the database reach the visitor, internal errors do not", async () => {
  const w = await world({ rpc: { create_transfer: [429, { code: "PT429", message: "Upload limit reached" }] } }), r = await transfers(ask("POST", "action=create", { body: file }), env, w.f);
  eq([r.status, (await r.json()).error], [429, "Upload limit reached"]);
  const x = await world({ rpc: { create_transfer: [500, { code: "XX000", message: "secret detail" }] } }), q = await transfers(ask("POST", "action=create", { body: file }), env, x.f);
  eq(q.status, 500); if ((await q.text()).includes("secret")) throw new Error("leaked");
});
Deno.test("a link goes live only when every file arrived in full, and only for its sender", async () => {
  const go = async (o: World, token = "tok") => { const w = await world({ status: "uploading", ...o }); return [(await transfers(ask("POST", "action=complete", { body: { id: ID, token } }), env, w.f)).status, w.did("complete_transfer").length]; };
  eq(await go({}), [200, 1]); eq(await go({ stored: 4 }), [409, 0]); eq(await go({ stored: null }), [409, 0]); eq(await go({}, "wrong"), [403, 0]); eq(await go({}, ""), [403, 0]);
});
Deno.test("a link cancelled while it was finishing is not reported as live", async () => {
  const w = await world({ status: "uploading", rpc: { complete_transfer: [200, false] } }); let gone = false;
  const f = ((u: string, i: RequestInit) => { if (gone && String(u).includes("transfer_sessions")) return Promise.resolve(new Response("[]")); if (String(u).includes("complete_transfer")) gone = true; return w.f(u, i); }) as unknown as typeof fetch;
  eq((await transfers(ask("POST", "action=complete", { body: { id: ID, token: "tok" } }), env, f)).status, 404);
});
Deno.test("opening a link shows files but no addresses, tokens or storage keys", async () => {
  const w = await world({ owner: "u1" }), t = await (await transfers(ask("GET", "id=" + ID), env, w.f)).text();
  for (const s of ["storage_key", "t/" + ID, "hash", "u1", "http"]) if (t.includes(s)) throw new Error("shows " + s);
  eq(w.did("issue_download").length, 0);
});
Deno.test("a download gives short-lived addresses", async () => {
  const w = await world(), j = await (await transfers(ask("GET", `id=${ID}&dl=all`), env, w.f)).json();
  eq(j.urls.length, 1); if (!/X-Amz-Expires=900&/.test(j.urls[0].url) || !j.urls[0].url.includes("attachment")) throw new Error(j.urls[0].url);
});
Deno.test("guessing is limited, unfinished links are closed, bad ids and codes are refused", async () => {
  eq((await transfers(ask("GET", "code=7KQ2MX9PTB"), env, (await world({ limit: false })).f)).status, 429);
  eq((await transfers(ask("GET", `id=${ID}&dl=all`), env, (await world({ status: "uploading" })).f)).status, 409);
  eq((await transfers(ask("GET", "code=short"), env, (await world()).f)).status, 400);
  const w = await world(); eq((await transfers(ask("GET", "id=x%26status=eq.expired"), env, w.f)).status, 410); eq(w.calls.some((c) => c.path.includes("transfer_sessions")), false, "a bad id reaches the database");
});
Deno.test("only the sender can remove a link, by token or account", async () => {
  const go = async (o: World, a: { token?: string; aal?: string }) => { const w = await world(o); const r = await transfers(ask("DELETE", "id=" + ID, a), env, w.f); return [r.status, w.did("end_transfer").length, w.calls.filter((c) => c.method === "DELETE").length]; };
  eq(await go({}, { token: "tok" }), [200, 1, 1]); eq(await go({}, { token: "wrong" }), [403, 0, 0]); eq(await go({}, {}), [403, 0, 0]);
  eq(await go({ owner: "u1", user: "u1" }, { aal: "aal1" }), [200, 1, 1]); eq(await go({ owner: "u1", user: "u2" }, { aal: "aal1" }), [403, 0, 0]); eq(await go({ user: "u2" }, { aal: "aal1" }), [403, 0, 0], "a guest's link");
});
Deno.test("a file that storage will not delete stays in the queue", async () => {
  const w = await world({ r2: 500 }); eq((await transfers(ask("DELETE", "id=" + ID, { token: "tok" }), env, w.f)).status, 200); eq(w.did("finish_storage_deletions").length, 0);
});
Deno.test("other sites are refused, and without storage only settings answer", async () => {
  const w = await world(); eq((await transfers(ask("GET", "id=" + ID, { origin: "https://evil.test" }), env, w.f)).status, 403); eq(w.calls.length, 0);
  const none = (n: string) => n.startsWith("R2_") ? undefined : vars[n];
  eq((await transfers(ask("GET", "id=" + ID), none, w.f)).status, 503);
  const j = await (await transfers(ask("GET", "action=config"), none, w.f)).json(); eq([j.cloud, j.limits.maxTransferBytes], [false, 52428800]);
});
Deno.test("codes and names are cleaned", () => {
  eq(normCode("7kq2m-x9ptb"), "7KQ2MX9PTB"); eq(normCode("OIL2MX9PTB"), "0112MX9PTB"); eq(normCode("U".repeat(10)), null);
  eq(safeName("..\\..\\x.txt"), "_.._x.txt"); eq(safeName("a\u202Etxt.exe"), "a_txt.exe"); eq(safeName("n".repeat(300) + ".pdf").length, 180); eq(safeName(null), "file");
});
Deno.test("the cleanup job needs the database's key, and finishes only what was deleted", async () => {
  const run = (key: string, w: { f: typeof fetch }) => jobs(new Request("https://fn.test", { method: "POST", headers: { "x-mfv-jobs-key": key } }), env, w.f);
  const a = await world({ queue: [["k1", "k2"], ["k3"]] }), r = await run(JOBS, a); eq(await r.json(), { files: { deleted: 3, failed: 0 }, emails: "not set up" }); eq(a.did("finish_storage_deletions").map((c) => c.body.p_keys), [["k1", "k2"], ["k3"]]);
  const b = await world({ queue: [["k1"]], r2: 500 }); eq(await (await run(JOBS, b)).json(), { files: { deleted: 0, failed: 1 }, emails: "not set up" }); eq(b.did("finish_storage_deletions").length, 0);
  const c = await world({ queue: [["k1"]] }); eq((await run("x".repeat(64), c)).status, 401); eq((await run("", c)).status, 401); eq(c.did("take_storage_deletions").length, 0);
});
Deno.test("profile pictures are deleted through Supabase Storage, even without R2", async () => {
  const noR2 = (n: string) => n.startsWith("R2_") ? undefined as unknown as string : vars[n];
  const run = async (o: World, e = env) => { const w = await world(o); const r = await jobs(new Request("https://fn.test", { method: "POST", headers: { "x-mfv-jobs-key": JOBS } }), e, w.f); return [(await r.json()).files, w.did("finish_storage_deletions").map((c) => c.body.p_keys), w.calls.filter((c) => c.path.startsWith("/storage/")).map((c) => c.body.prefixes)]; };
  eq(await run({ queue: [["avatars/u1/avatar.jpg", "t/x/f1"]] }), [{ deleted: 2, failed: 0 }, [["avatars/u1/avatar.jpg", "t/x/f1"]], [["u1/avatar.jpg"]]]);
  eq(await run({ queue: [["avatars/u1/avatar.jpg"]] }, noR2), [{ deleted: 1, failed: 0 }, [["avatars/u1/avatar.jpg"]], [["u1/avatar.jpg"]]]);
  eq(await run({ queue: [["avatars/u1/avatar.jpg"]], pictures: 500 }), [{ deleted: 0, failed: 1 }, [], [["u1/avatar.jpg"]]]);
});
Deno.test("switching transfers off, or maintenance, stops the site offering cloud links", async () => {
  const cloud = async (key: string, value: unknown) => (await (await transfers(ask("GET", "action=config"), env, (await world({ settings: [{ key, value }] })).f)).json()).cloud;
  eq([await cloud("transfer_enabled", true), await cloud("transfer_enabled", false), await cloud("maintenance_mode", true), await cloud("maintenance_mode", false)], [true, false, false, true]);
});
Deno.test("totals carry no personal details and reject anything unexpected", async () => {
  const go = async (body: unknown, o: World = {}) => { const w = await world(o); return [(await track(ask("POST", "", { body }), env, w.f)).status, w.did("track_usage").map((c) => c.body)]; };
  eq(await go({ type: "convert", tool: "txt-to-pdf", files: 2, name: "private.txt" }), [200, [{ p_metric: "conversions", p_tool: "txt-to-pdf", p_count: 1 }, { p_metric: "conversion_files", p_tool: "", p_count: 2 }]]);
  eq(await go({ type: "convert", tool: "<script>" }), [400, []]); eq(await go({ type: "direct", event: "hacked" }), [400, []]); eq(await go({ type: "convert-failed" }, { limit: false }), [200, []]);
});

const USER = "00000000-0000-0000-0000-000000000010";
const mailEnv = (n: string) => ({ RESEND_API_KEY: "re_test", EMAIL_FROM: "MFV <hi@mfv.test>" } as Record<string, string>)[n] ?? vars[n];
const runJobs = (w: { f: typeof fetch }, e = mailEnv) => jobs(new Request("https://fn.test", { method: "POST", headers: { "x-mfv-jobs-key": JOBS } }), e, w.f, 0);
const queued = (id: number, template: string, payload: unknown = {}) => ({ id, to_user: USER, email: "a@b.test", template, payload });
Deno.test("queued emails are sent and reported one by one", async () => {
  const w = await world({ mail: [[queued(1, "support_reply", { id: "r1", subject: "Help" }), queued(2, "account_deleted")], [queued(3, "welcome")]] });
  eq((await (await runJobs(w)).json()).emails, { sent: 3, unsent: 0 });
  eq(w.did("finish_email").map((c) => [c.body.p_id, c.body.p_ok]), [[1, true], [2, true], [3, true]]);
});
Deno.test("a failed or unknown email is reported and the rest wait", async () => {
  const a = await world({ mail: [[queued(1, "welcome")], [queued(2, "welcome")]], resend: 500 });
  eq((await (await runJobs(a)).json()).emails, { sent: 0, unsent: 1 }); eq(a.did("finish_email")[0].body, { p_id: 1, p_ok: false, p_error: "Resend answered 500" }); eq(a.did("take_emails").length, 1);
  const b = await world({ mail: [[queued(1, "nope")]] }); await runJobs(b); eq(b.did("finish_email")[0].body.p_ok, false); eq(b.calls.filter((c) => c.host === "api.resend.com").length, 0);
});
Deno.test("email still goes out when storage is not set up, and nothing is taken when email is not", async () => {
  const a = await world({ mail: [[queued(1, "welcome")]] }); eq(await (await runJobs(a, (n) => n.startsWith("R2_") ? undefined as unknown as string : mailEnv(n))).json(), { files: "not set up", emails: { sent: 1, unsent: 0 } });
  const b = await world({ mail: [[queued(1, "welcome")]] }); await runJobs(b, env); eq(b.did("take_emails").length, 0);
});
Deno.test("announcements carry a working unsubscribe link, and staff text cannot add HTML", async () => {
  const w = await world({ mail: [[queued(1, "announcement", { title: "News", body: "One\n<b>Two</b>" })]] }); await runJobs(w);
  const m = w.calls.find((c) => c.host === "api.resend.com")!.body, link = m.headers["List-Unsubscribe"].slice(1, -1);
  eq(m.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click"); eq(m.html.includes("<b>Two"), false); eq(m.text.includes(`${SITE}/#/unsubscribe/${USER}/`), true);
  const x = await world(); eq((await unsubscribe(new Request(link, { method: "POST", body: "List-Unsubscribe=One-Click" }), env, x.f)).status, 200); eq(x.did("unsubscribe")[0].body, { p_user: USER });
});
Deno.test("nobody can unsubscribe someone else, and opening the link does nothing", async () => {
  const t = await unsubscribeToken(env, USER), w = await world(), go = (u: string, k: string, method = "POST") => unsubscribe(new Request(`https://fn.test/?u=${u}&t=${k}`, { method }), env, w.f);
  eq([(await go(USER.replace("10", "11"), t)).status, (await go(USER, "")).status, (await go("x", t)).status, (await go(USER, t, "GET")).status], [400, 400, 400, 405]); eq(w.did("unsubscribe").length, 0);
});
Deno.test("a suspension email gives the reason and end date", async () => {
  const [m] = await compose(env, queued(1, "account_status", { status: "suspended", until: "2027-01-05T10:00:00Z", reason: "Spam" })); eq(m.body.slice(0, 2), ["You can use it again from 5 January 2027.", "Reason: Spam"]);
});
