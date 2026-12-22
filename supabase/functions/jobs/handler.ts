// Deletes stored files whose links have ended and sends queued emails. The database calls this when there is something to do.
import { admin, type Env, type Fetch, json, rpc } from "../_shared/http.ts";
import { send } from "../_shared/email.ts";
import { compose, type Queued } from "../_shared/queued.ts";
import { storage } from "../_shared/storage.ts";

type Call = ReturnType<typeof admin>;

/** Profile pictures are in Supabase Storage, which deletes files only through its own API. Returns the keys that are certainly gone. */
async function removeAvatars(call: Call, keys: string[]) {
  const r = await call("DELETE", "/storage/v1/object/avatars", { prefixes: keys.map((k) => k.slice("avatars/".length)) }).catch(() => null);
  return r?.ok ? keys : [];
}

async function clean(call: Call, s3: ReturnType<typeof storage>, until: number) {
  let deleted = 0, failed = 0;
  while (Date.now() < until) {
    const keys: string[] = await rpc(call, "take_storage_deletions", { p_limit: 50 });
    if (!keys.length) break;
    const pictures = keys.filter((k) => k.startsWith("avatars/")), files = keys.filter((k) => !k.startsWith("avatars/"));
    const gone = [...(pictures.length ? await removeAvatars(call, pictures) : []), ...(s3 && files.length ? await s3.remove(files) : [])];
    if (gone.length) await rpc(call, "finish_storage_deletions", { p_keys: gone });
    deleted += gone.length; failed += keys.length - gone.length;
  }
  if (failed) console.error(`${failed} stored files could not be deleted; they will be tried again`);
  return s3 || deleted || failed ? { deleted, failed } : null;
}

async function mail(call: Call, env: Env, f: Fetch, until: number, gap: number) {
  let sent = 0, unsent = 0;
  while (Date.now() < until) {
    const list: Queued[] = await rpc(call, "take_emails", { p_limit: 5 });
    if (!list.length) break;
    for (const q of list) {
      let problem = "";
      try { const [m, h] = await compose(env, q); await send(env, f, q.email, m, "queued-" + q.id, h); } // the id stops a retry from sending twice
      catch (e) { problem = (e as Error).message; }
      await rpc(call, "finish_email", { p_id: q.id, p_ok: !problem, p_error: problem || null });
      if (problem) { unsent++; console.error(`Queued email ${q.id} was not sent: ${problem}`); } else sent++;
      await new Promise((r) => setTimeout(r, gap)); // Resend accepts a few a second
    }
    if (unsent) break; // probably Resend itself: leave the rest for the next run
  }
  return { sent, unsent };
}

export async function handle(req: Request, env: Env, f: Fetch = fetch, gap = 600): Promise<Response> {
  const call = admin(env, f), key = req.headers.get("x-mfv-jobs-key") ?? "";
  if (req.method !== "POST" || key.length !== 64) return json(401, { error: "Not allowed" });
  try {
    if (!(await rpc(call, "check_jobs_key", { p_key: key }))) return json(401, { error: "Not allowed" });
  } catch { return json(500, { error: "The job failed" }); }
  // Each part runs even if the other is not set up or fails.
  const s3 = storage(env, f), until = Date.now() + 15000, ready = !!(env("RESEND_API_KEY") && env("EMAIL_FROM"));
  const parts = await Promise.allSettled([clean(call, s3, until), ready ? mail(call, env, f, until, gap) : null]);
  for (const p of parts) if (p.status === "rejected") console.error(p.reason instanceof Error ? p.reason.message : "error");
  const [files, emails] = parts.map((p) => p.status === "fulfilled" ? p.value ?? "not set up" : "failed");
  return json(parts.some((p) => p.status === "rejected") ? 500 : 200, { files, emails });
}
