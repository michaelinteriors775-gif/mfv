// MFV email templates and sending through Resend.
import type { Env, Fetch } from "./http.ts";

export type Message = { subject: string; heading: string; body: string[]; button?: [string, string]; code?: string; foot?: string };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export function render(m: Message, site: string) {
  const font = "font-family:Archivo,Helvetica,Arial,sans-serif";
  const foot = m.foot ?? "If you didn't ask for this, you can ignore this email.";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(m.subject)}</title></head>
<body style="margin:0;background:#f2efe8;color:#131311;${font}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fbfaf6;border:1px solid #131311">
<tr><td style="background:#131311;padding:18px 28px;color:#f2efe8;font-size:20px;font-weight:800;${font}">MFV<span style="color:#ff4d00">.</span></td></tr>
<tr><td style="padding:32px 28px;${font}"><h1 style="margin:0 0 16px;font-size:28px;line-height:1.1">${esc(m.heading)}</h1>
${m.body.map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.5">${esc(p)}</p>`).join("\n")}
${m.code ? `<p style="margin:0 0 16px;padding:14px;background:#131311;color:#f2efe8;font:700 28px monospace;letter-spacing:6px;text-align:center">${esc(m.code)}</p>` : ""}
${m.button ? `<p style="margin:24px 0"><a href="${esc(m.button[1])}" style="display:inline-block;background:#ff4d00;color:#131311;padding:14px 22px;font-size:16px;font-weight:700;text-decoration:none">${esc(m.button[0])}</a></p>
<p style="margin:0;font-size:13px;line-height:1.5;color:#5f5b52">Or copy this link into your browser:<br><span style="word-break:break-all">${esc(m.button[1])}</span></p>` : ""}
</td></tr><tr><td style="padding:18px 28px;border-top:1px solid #d8d3c7;font-size:13px;line-height:1.5;color:#5f5b52;${font}">${esc(foot)}<br>Miko File Converter · ${esc(site.replace(/^https?:\/\//, ""))}</td></tr>
</table></td></tr></table></body></html>`;
  const text = [m.heading, ...m.body, m.code, m.button && m.button[0] + ": " + m.button[1], foot].filter(Boolean).join("\n\n");
  return { html, text };
}

export async function send(env: Env, f: Fetch, to: string, m: Message, id?: string, extra?: Record<string, string>): Promise<void> {
  const r = await f("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: "Bearer " + env("RESEND_API_KEY"), "content-type": "application/json", ...(id ? { "idempotency-key": id } : {}) },
    body: JSON.stringify({ from: env("EMAIL_FROM"), to: [to], subject: m.subject, ...render(m, env("SITE_URL") ?? ""), ...(extra && Object.keys(extra).length ? { headers: extra } : {}) }),
    signal: AbortSignal.timeout(4000), // Supabase waits 5 seconds
  });
  if (!r.ok) throw new Error("Resend answered " + r.status);
}
