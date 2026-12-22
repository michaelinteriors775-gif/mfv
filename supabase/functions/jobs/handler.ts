// Deletes stored files whose links have ended. The database calls this when there is something to do.
import { admin, type Env, type Fetch, json, rpc } from "../_shared/http.ts";
import { storage } from "../_shared/storage.ts";

export async function handle(req: Request, env: Env, f: Fetch = fetch): Promise<Response> {
  const call = admin(env, f), key = req.headers.get("x-mfv-jobs-key") ?? "";
  if (req.method !== "POST" || key.length !== 64) return json(401, { error: "Not allowed" });
  try {
    if (!(await rpc(call, "check_jobs_key", { p_key: key }))) return json(401, { error: "Not allowed" });
    const s3 = storage(env, f);
    if (!s3) return json(503, { error: "Storage is not set up" });
    let deleted = 0, failed = 0;
    for (const end = Date.now() + 15000; Date.now() < end;) {
      const keys: string[] = await rpc(call, "take_storage_deletions", { p_limit: 50 });
      if (!keys.length) break;
      const gone = await s3.remove(keys);
      if (gone.length) await rpc(call, "finish_storage_deletions", { p_keys: gone });
      deleted += gone.length; failed += keys.length - gone.length;
    }
    if (failed) console.error(`${failed} stored files could not be deleted; they will be tried again`);
    return json(200, { deleted, failed });
  } catch (e) {
    console.error(e instanceof Error ? e.message : "error");
    return json(500, { error: "The job failed" });
  }
}
