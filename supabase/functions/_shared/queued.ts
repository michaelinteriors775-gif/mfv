// Emails that wait in the queue: what each one says, and the unsubscribe address for announcements.
import { type Env, keyed } from "./http.ts";
import type { Message } from "./email.ts";

// deno-lint-ignore no-explicit-any
export type Queued = { id: number; to_user: string | null; email: string; template: string; payload: any };

/** Proves an unsubscribe link came from us, so nobody can unsubscribe someone else. */
export const unsubscribeToken = (env: Env, user: string) => keyed(env, "unsubscribe", user);

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** The message for a queued email, with any extra mail headers it needs. */
export async function compose(env: Env, q: Queued): Promise<[Message, Record<string, string>]> {
  const site = env("SITE_URL") ?? "", p = q.payload ?? {};
  switch (q.template) {
    case "welcome":
      return [{ subject: "Welcome to MFV", heading: "Your account is ready", body: ["Convert files in your browser, send them to any device, and keep track of both in one place.", "Converting still happens on your own device. Having an account doesn't change that."], button: ["Open MFV", site + "/#/account"], foot: "You're receiving this because you created an MFV account." }, {}];
    case "account_status": {
      const reason = p.reason ? ["Reason: " + p.reason] : [], contact = "If you think this is a mistake, use the contact page: " + site + "/#/contact";
      if (p.status === "active") return [{ subject: "Your MFV account is active again", heading: "Your account is active again", body: ["You can sign in and use your account as before."], button: ["Open my account", site + "/#/account"], foot: "This is a notice about your account." }, {}];
      if (p.status === "banned") return [{ subject: "Your MFV account was banned", heading: "Your account is banned", body: ["You can no longer use this account.", ...reason, contact], foot: "This is a notice about your account." }, {}];
      return [{ subject: "Your MFV account is suspended", heading: "Your account is suspended", body: [p.until ? `You can use it again from ${day(p.until)}.` : "You can't use it for now.", ...reason, contact], foot: "This is a notice about your account." }, {}];
    }
    case "account_deleted":
      return [{ subject: "Your MFV account was deleted", heading: "Your account was deleted", body: ["Your MFV account and everything saved with it have been removed."], foot: "This is the last email about this account." }, {}];
    case "support_reply":
      return [{ subject: "Support replied: " + String(p.subject ?? "").replace(/\s+/g, " "), heading: "Support replied", body: ["There is a new reply to your request. Sign in to read it and answer."], button: ["Read the reply", `${site}/#/account/support/${p.id}`], foot: "You are getting this because you contacted MFV support." }, {}];
    case "announcement": {
      if (!q.to_user) throw new Error("announcement without an account");
      const t = await unsubscribeToken(env, q.to_user), link = `${site}/#/unsubscribe/${q.to_user}/${t}`;
      return [{ subject: String(p.title), heading: String(p.title), body: String(p.body).split(/\n+/).filter(Boolean), foot: "You asked for MFV announcements. Unsubscribe: " + link },
        { "List-Unsubscribe": `<${env("SUPABASE_URL")}/functions/v1/unsubscribe?u=${q.to_user}&t=${t}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }];
    }
    default: throw new Error("unknown template " + q.template);
  }
}
