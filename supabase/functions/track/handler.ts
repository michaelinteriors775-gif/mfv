// Anonymous totals: which tool ran and how much was sent. No file names, no contents, nothing about the visitor.
import { admin, cors, type Env, type Fetch, json, rpc, visitor } from "../_shared/http.ts";

const whole = (v: unknown, max: number) => { const n = Math.floor(Number(v)); return n > 0 ? Math.min(n, max) : 0; };

export async function handle(req: Request, env: Env, f: Fetch = fetch): Promise<Response> {
  const { allowed, headers } = cors(req, env, "POST");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST" || !allowed) return json(403, { error: "Not allowed" }, headers);
  try {
    const text = await req.text(), b = text.length <= 1024 ? JSON.parse(text) : null;
    const add: [string, string, number][] =
      b?.type === "convert" && /^[a-z0-9-]{2,60}$/.test(b.tool ?? "") ? [["conversions", b.tool, 1], ["conversion_files", "", whole(b.files, 500)]] :
      b?.type === "convert-failed" ? [["conversions_failed", "", 1]] :
      b?.type === "direct" && b.event === "completed" ? [["direct_completed", "", 1], ["direct_files", "", whole(b.files, 500)], ["direct_bytes", "", whole(b.bytes, 2147483648)]] :
      b?.type === "direct" && (b.event === "started" || b.event === "failed") ? [["direct_" + b.event, "", 1]] : [];
    if (!add.length) return json(400, { error: "Unknown event" }, headers);
    const call = admin(env, f);
    if (!(await rpc(call, "consume_rate_limit", { p_bucket: "track:" + await visitor(req, env), p_max: 120, p_window_seconds: 3600 }))) return json(200, { ok: false }, headers);
    for (const [p_metric, p_tool, p_count] of add) if (p_count) await rpc(call, "track_usage", { p_metric, p_tool, p_count });
    return json(200, { ok: true }, headers);
  } catch { return json(400, { error: "Not counted" }, headers); }
}
