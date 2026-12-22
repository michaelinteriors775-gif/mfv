// Turns announcement emails off. The link in the email carries a token, so no sign-in is needed.
// Used by the button on our unsubscribe page, and by mail apps that offer one-click unsubscribe.
import { admin, cors, type Env, type Fetch, json, rpc, sha256 } from "../_shared/http.ts";
import { unsubscribeToken } from "../_shared/queued.ts";

export async function handle(req: Request, env: Env, f: Fetch = fetch): Promise<Response> {
  const { headers } = cors(req, env, "POST");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return json(405, { error: "Not allowed" }, headers); // opening the address must never unsubscribe: mail scanners do that
  const q = new URL(req.url).searchParams, u = (q.get("u") ?? "").toLowerCase(), t = q.get("t") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(u) || (await sha256(t)) !== (await sha256(await unsubscribeToken(env, u)))) return json(400, { error: "This unsubscribe link isn't valid. You can turn announcements off under Privacy in your account." }, headers);
  try {
    await rpc(admin(env, f), "unsubscribe", { p_user: u });
    return json(200, { ok: true }, headers);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "error");
    return json(500, { error: "Something went wrong. Please try again." }, headers);
  }
}
