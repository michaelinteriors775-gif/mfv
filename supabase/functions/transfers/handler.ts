// MFV Transfer cloud links. The browser uploads to and downloads from storage directly; this only hands out short-lived addresses.
//   GET    ?action=config                              what this site allows
//   POST   ?action=create   {files, expiryHours}       upload addresses and the sender's token
//   POST   ?action=complete {id, token}                checks the uploads and makes the link live
//   GET    ?code=… or ?id=…                            the file list
//   GET    ?id=…&dl=FID|all                            download addresses that work for a few minutes
//   DELETE ?id=…[&reason=cancel]                       stops the link and deletes the files
// The sender is recognised by the token kept in their browser, or by being signed in to the account that made the link.
import { admin, cors, type Env, type Fetch, json, keyed, needsTwoStep, Refused, rpc, session, sha256, visitor } from "../_shared/http.ts";
import { storage } from "../_shared/storage.ts";

const LOOKUPS_PER_MINUTE = 30, UPLOAD_SECONDS = 3600, DOWNLOAD_SECONDS = 900;
const GONE = "This link has expired or was removed by the sender. Files are deleted automatically when a link expires.";
type File = { fid: string; name: string; size: number; mime: string; storage_key: string | null };
type Row = { id: string; owner_id: string | null; status: string; owner_token_hash: string | null; total_bytes: number; downloads: number; created_at: string; expires_at: string; files: File[] };

const pick = (abc: string, n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => abc[x % abc.length]).join(""); // both alphabets divide 256 evenly
const randomId = (n: number) => pick("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_", n);
const randomCode = () => pick("0123456789ABCDEFGHJKMNPQRSTVWXYZ", 10);
export function normCode(raw: string | null) {
  const s = String(raw ?? "").toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return /^[0-9A-HJKMNP-TV-Z]{10}$/.test(s) ? s : null;
}
export function safeName(name: unknown) {
  // deno-lint-ignore no-control-regex
  let n = String(name ?? "").normalize("NFC").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069<>:"/\\|?*]+/g, "_").replace(/^[.\s]+|[.\s]+$/g, "").replace(/\s+/g, " ");
  if (n.length > 180) { const dot = n.lastIndexOf("."), ext = dot > 0 && n.length - dot <= 12 ? n.slice(dot) : ""; n = n.slice(0, 180 - ext.length) + ext; }
  return n || "file";
}
const safeType = (t: unknown) => /^[\w.+-]+\/[\w.+-]+$/.test(String(t ?? "")) && String(t).length <= 100 ? String(t) : "application/octet-stream";
const same = (a: string, b: string | null) => { if (!b || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

export async function handle(req: Request, env: Env, f: Fetch = fetch): Promise<Response> {
  const { allowed, headers } = cors(req, env, "GET, POST, DELETE");
  const reply = (b: unknown, s = 200) => json(s, b, headers);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (!allowed) return reply({ error: "Requests are only accepted from MFV." }, 403);
  try { return reply(await run(req, env, f)); }
  catch (e) {
    if (e instanceof Refused) return reply({ error: e.message }, e.status);
    console.error(e instanceof Error ? e.message : "error");
    return reply({ error: "Something went wrong on the server. Please try again." }, 500);
  }
}

async function run(req: Request, env: Env, f: Fetch): Promise<unknown> {
  const q = new URL(req.url).searchParams, action = q.get("action"), call = admin(env, f), s3 = storage(env, f);

  if (req.method === "GET" && action === "config") {
    const r = await call("GET", "/rest/v1/platform_settings?is_public=eq.true&select=key,value");
    if (!r.ok) throw new Error("settings: " + r.status);
    const v = Object.fromEntries((await r.json()).map((x: { key: string; value: unknown }) => [x.key, x.value]));
    return { cloud: !!s3 && v.transfer_enabled !== false && v.maintenance_mode !== true, limits: { maxTransferBytes: Number(v.transfer_max_mb ?? 100) * 1048576, maxFiles: v.transfer_max_files ?? 20, expiryHours: v.transfer_expiry_hours ?? [1, 24] } };
  }
  if (!s3) throw new Refused(503, "Cloud transfers are not set up on this server yet. Direct transfers still work.");

  const find = async (by: string): Promise<Row | null> => {
    const r = await call("GET", `/rest/v1/transfer_sessions?${by}&method=eq.link&status=in.(uploading,ready)&select=id,owner_id,status,owner_token_hash,total_bytes,downloads,created_at,expires_at,files:transfer_files(fid,name,size,mime,storage_key)`);
    if (!r.ok) throw new Error("find: " + r.status);
    return (await r.json())[0] ?? null;
  };
  const load = (id: unknown) => typeof id === "string" && /^[A-Za-z0-9_-]{22}$/.test(id) ? find("id=eq." + id) : Promise.resolve(null);
  /** The signed-in caller's id, or null for a guest. A session that has expired is refused rather than treated as a guest. */
  const account = async () => {
    if (!req.headers.get("authorization")) return null;
    const s = await session(req, call);
    if (!s || needsTwoStep(s)) throw new Refused(401, "Please sign in again.");
    return s.user.id as string;
  };
  const isSender = async (t: Row, token: string | null) => {
    if (token) return same(await sha256(token), t.owner_token_hash);
    return !!t.owner_id && !!req.headers.get("authorization") && (await account()) === t.owner_id;
  };

  if (req.method === "POST") {
    const text = await req.text();
    if (text.length > 65536) throw new Refused(413, "Request too large.");
    // deno-lint-ignore no-explicit-any
    let body: any; try { body = JSON.parse(text); } catch { throw new Refused(400, "Invalid request."); }

    if (action === "create") {
      const owner = await account(), id = randomId(22), token = randomId(32), hours = Math.trunc(Number(body?.expiryHours)) || 24;
      const files = (Array.isArray(body?.files) ? body.files : []).map((x: { name?: unknown; size?: unknown; type?: unknown }) => ({ fid: randomId(10), name: safeName(x?.name), size: x?.size, mime: safeType(x?.type) }));
      let code = "", expires = "";
      for (let i = 0; !expires; i++) { // a clash with another live code is very unlikely; try again if it happens
        code = randomCode();
        try { expires = await rpc(call, "create_transfer", { p_id: id, p_owner: owner, p_who: await visitor(req, env), p_code_hash: await keyed(env, "code", code), p_token_hash: await sha256(token), p_hours: hours, p_files: files }); }
        catch (e) { if ((e as { code?: string }).code !== "23505" || i > 3) throw e; }
      }
      const uploads = await Promise.all(files.map(async (x: File) => ({ fid: x.fid, url: await s3.putUrl(`t/${id}/${x.fid}`, x.size, UPLOAD_SECONDS) })));
      return { id, code, token, expires: Date.parse(expires), hours, uploads };
    }

    if (action === "complete") {
      const t = await load(body?.id);
      if (!t) throw new Refused(404, "This transfer no longer exists.");
      if (!(await isSender(t, String(body?.token || "") || null))) throw new Refused(403, "Not allowed.");
      if (t.status === "uploading") {
        const sizes = await Promise.all(t.files.map((x) => s3.size(x.storage_key!)));
        const bad = t.files.find((x, i) => sizes[i] !== x.size);
        if (bad) throw new Refused(409, `“${bad.name}” did not upload completely. Please try again.`);
        // False means another request got there first: fine if it finished the link, not if it removed it.
        if (!(await rpc(call, "complete_transfer", { p_id: t.id })) && !(await load(t.id))) throw new Refused(404, "This transfer no longer exists.");
      }
      return { ok: true, expires: Date.parse(t.expires_at) };
    }
    throw new Refused(400, "Unknown action.");
  }

  if (req.method === "GET") {
    if (!(await rpc(call, "consume_rate_limit", { p_bucket: "lookup:" + await visitor(req, env), p_max: LOOKUPS_PER_MINUTE, p_window_seconds: 60 }))) throw new Refused(429, "Too many attempts. Wait a minute and try again.");
    let t: Row | null;
    if (q.get("id")) t = await load(q.get("id"));
    else {
      const code = normCode(q.get("code"));
      if (!code) throw new Refused(400, "Codes have 10 letters and numbers, like 7KQ2M-X9PTB.");
      t = await find("code_hash=eq." + await keyed(env, "code", code));
      if (!t) throw new Refused(404, "No cloud transfer uses this code.");
    }
    if (!t || Date.parse(t.expires_at) <= Date.now()) throw new Refused(410, GONE);
    const token = req.headers.get("x-mfv-token"), sender = !!token && await isSender(t, token);
    const view = { id: t.id, status: t.status, created: Date.parse(t.created_at), expires: Date.parse(t.expires_at), total: t.total_bytes, downloads: t.downloads, files: t.files.map((x) => ({ fid: x.fid, name: x.name, size: x.size, type: x.mime })) };
    if (sender) return { ...view, owner: true };
    if (t.status !== "ready") throw new Refused(409, "The sender is still uploading these files. Try again in a moment.");
    const dl = q.get("dl");
    if (!dl) return view;
    const files: File[] = await rpc(call, "issue_download", { p_id: t.id, p_fid: dl === "all" ? null : dl });
    const ttl = Math.min(DOWNLOAD_SECONDS, Math.max(30, Math.floor((Date.parse(t.expires_at) - Date.now()) / 1000)));
    return { ttl, urls: await Promise.all(files.map(async (x) => ({ fid: x.fid, name: x.name, size: x.size, url: await s3.getUrl(x.storage_key!, x.name, x.mime, ttl) }))) };
  }

  if (req.method === "DELETE") {
    const t = await load(q.get("id"));
    if (!t) return { ok: true, gone: true };
    if (!(await isSender(t, req.headers.get("x-mfv-token")))) throw new Refused(403, "Only the sender can remove this link.");
    await rpc(call, "end_transfer", { p_id: t.id, p_status: q.get("reason") === "cancel" ? "cancelled" : "revoked" });
    // The link is dead and the files are queued. Delete them now; anything that fails is retried by the schedule.
    const gone = await s3.remove(t.files.map((x) => x.storage_key).filter((k): k is string => !!k));
    if (gone.length) await rpc(call, "finish_storage_deletions", { p_keys: gone });
    return { ok: true };
  }
  throw new Refused(405, "Not allowed.");
}
