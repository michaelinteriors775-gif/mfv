// Called by Supabase Auth for every account email. Checks the signature, picks the template and sends it.
import { type Env, type Fetch, json } from "../_shared/http.ts";
import { type Message, send } from "../_shared/email.ts";

// deno-lint-ignore no-explicit-any
type Payload = { user: any; email_data: any };

const enc = new TextEncoder();
const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** Standard Webhooks check: HMAC-SHA256 over "id.timestamp.body", refused if older than 5 minutes. */
export async function verified(secret: string, h: Headers, body: string, now = Date.now()): Promise<boolean> {
  const id = h.get("webhook-id"), ts = h.get("webhook-timestamp"), sigs = h.get("webhook-signature");
  if (!secret || !id || !ts || !sigs || !(Math.abs(now / 1000 - Number(ts)) < 300)) return false;
  const key = await crypto.subtle.importKey("raw", bytes(secret.replace(/^v1,whsec_/, "")), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  for (const s of sigs.split(" ")) {
    const [v, sig] = s.split(",");
    if (v !== "v1" || !sig) continue;
    try { if (await crypto.subtle.verify("HMAC", key, bytes(sig), enc.encode(`${id}.${ts}.${body}`))) return true; } catch { /* not base64 */ }
  }
  return false;
}

/** Works out who gets what. Links always use our own SITE_URL, never an address from the request. */
export function messages({ user, email_data: d }: Payload, site: string): [string, Message][] {
  const link = (hash: string, type: string) => `${site}/?token_hash=${encodeURIComponent(hash)}&type=${type}`;
  const alert = (heading: string, body: string): Message => ({ subject: heading, heading, body: [body, "If this wasn't you, reset your password straight away."], button: ["Reset password", site + "/#/forgot"], foot: "We send this for your security." });
  const to: string = user.email;
  switch (d.email_action_type) {
    case "signup":
      return [[to, { subject: "Confirm your email for MFV", heading: "Confirm your email", body: ["One step left: confirm this address to open your MFV account. The link works once and expires in an hour."], button: ["Confirm email", link(d.token_hash, "signup")] }]];
    case "invite":
      return [[to, { subject: "You're invited to MFV", heading: "You're invited", body: ["Someone set up an MFV account for you."], button: ["Accept invitation", link(d.token_hash, "invite")] }]];
    case "magiclink": case "email":
      return [[to, { subject: "Your MFV sign-in link", heading: "Sign in to MFV", body: ["This link works once and expires in an hour."], button: ["Sign in", link(d.token_hash, "email")] }]];
    case "recovery":
      return [[to, { subject: "Reset your MFV password", heading: "Reset your password", body: ["Choose a new password with the button below. The link works once and expires in an hour."], button: ["Choose a new password", link(d.token_hash, "recovery")], foot: "If you didn't ask for this, ignore this email. Your password stays the same." }]];
    case "email_change": {
      const both = d.token_hash && d.token_hash_new, out: [string, Message][] = [];
      // Supabase names these the opposite way round: token_hash belongs to the NEW address.
      if (both) out.push([to, { subject: "Approve your new email address", heading: "Approve the change", body: [`Someone asked to change your MFV email to ${user.new_email}. Approve it here, then confirm from the new address too.`], button: ["Approve change", link(d.token_hash_new, "email_change")], foot: "If this wasn't you, don't approve it, and reset your password." }]);
      out.push([user.new_email, { subject: "Confirm your new email address", heading: "Confirm this address", body: ["Confirm this address to use it for your MFV account."], button: ["Confirm address", link(d.token_hash || d.token_hash_new, "email_change")] }]);
      return out;
    }
    case "reauthentication":
      return [[to, { subject: "Your MFV security code", heading: "Your security code", body: ["Enter this code to continue. Never share it with anyone."], code: d.token }]];
    case "password_changed_notification": return [[to, alert("Your password was changed", "The password for your MFV account was just changed.")]];
    case "email_changed_notification": return [[d.old_email || to, alert("Your email address was changed", "The email address for your MFV account was just changed.")]];
    case "mfa_factor_enrolled_notification": return [[to, alert("Two-step sign-in is on", "An authenticator app was added to your MFV account.")]];
    case "mfa_factor_unenrolled_notification": return [[to, alert("Two-step sign-in was removed", "An authenticator app was removed from your MFV account.")]];
    case "identity_linked_notification": return [[to, alert("A new sign-in method was added", "A new way to sign in was linked to your MFV account.")]];
    case "identity_unlinked_notification": return [[to, alert("A sign-in method was removed", "A way to sign in was removed from your MFV account.")]];
    default: return [];
  }
}

const refuse = (code: number, message: string) => json(code, { error: { http_code: code, message } });

export async function handle(req: Request, env: Env, f: Fetch = fetch): Promise<Response> {
  if (req.method !== "POST") return refuse(405, "Not allowed");
  const body = await req.text();
  if (!(await verified(env("SEND_EMAIL_HOOK_SECRET") ?? "", req.headers, body))) return refuse(401, "Invalid signature");
  try {
    const list = messages(JSON.parse(body), env("SITE_URL") ?? "");
    const id = req.headers.get("webhook-id")!;
    await Promise.all(list.map(([to, m], i) => send(env, f, to, m, `${id}-${i}`))); // a retry cannot send twice
    return json(200, {});
  } catch (e) {
    console.error("send-email:", (e as Error).message); // no addresses or tokens in the log
    return refuse(500, "The email could not be sent. Please try again in a few minutes.");
  }
}
