// Cloudflare R2 through short-lived signed addresses (AWS Signature Version 4). No outside packages.
import type { Env, Fetch } from "./http.ts";

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
async function hmac(key: string | ArrayBuffer, data: string) {
  const k = await crypto.subtle.importKey("raw", typeof key === "string" ? enc.encode(key) : key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(data));
}
export const uriEncode = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

type Presign = { method: string; host: string; path: string; query?: Record<string, string>; headers?: Record<string, string | number>; accessKeyId: string; secretAccessKey: string; region?: string; expires?: number; date?: Date };
/** `headers` become part of the signature, so the browser must send them unchanged (used to fix the upload size). */
export async function presign({ method, host, path, query = {}, headers = {}, accessKeyId, secretAccessKey, region = "auto", expires = 900, date = new Date() }: Presign) {
  const at = date.toISOString().replace(/[:-]|\.\d{3}/g, ""), day = at.slice(0, 8), scope = `${day}/${region}/s3/aws4_request`;
  const h: Record<string, string> = { host };
  for (const [k, v] of Object.entries(headers)) h[k.toLowerCase()] = String(v).trim();
  const names = Object.keys(h).sort(), signed = names.join(";");
  const q: Record<string, string> = { ...query, "X-Amz-Algorithm": "AWS4-HMAC-SHA256", "X-Amz-Credential": `${accessKeyId}/${scope}`, "X-Amz-Date": at, "X-Amz-Expires": String(expires), "X-Amz-SignedHeaders": signed };
  const cq = Object.keys(q).map((k) => [uriEncode(k), uriEncode(q[k])]).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0).map(([k, v]) => k + "=" + v).join("&");
  const cp = path.split("/").map(uriEncode).join("/");
  const request = [method, cp, cq, names.map((k) => k + ":" + h[k] + "\n").join(""), signed, "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", at, scope, hex(await crypto.subtle.digest("SHA-256", enc.encode(request)))].join("\n");
  let key = await hmac("AWS4" + secretAccessKey, day);
  for (const part of [region, "s3", "aws4_request"]) key = await hmac(key, part);
  return `https://${host}${cp}?${cq}&X-Amz-Signature=${hex(await hmac(key, toSign))}`;
}

/** Null until all four R2 settings are present. */
export function storage(env: Env, f: Fetch) {
  const v = (n: string) => (env(n) ?? "").trim();
  const account = v("R2_ACCOUNT_ID"), accessKeyId = v("R2_ACCESS_KEY_ID"), secretAccessKey = v("R2_SECRET_ACCESS_KEY"), bucket = v("R2_BUCKET");
  if (!account || !accessKeyId || !secretAccessKey || !bucket) return null;
  const sign = (method: string, key: string, expires: number, more: Partial<Presign> = {}) => presign({ method, host: `${account}.r2.cloudflarestorage.com`, path: `/${bucket}/${key}`, accessKeyId, secretAccessKey, expires, ...more });
  const attach = (name: string) => `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_")}"; filename*=UTF-8''${uriEncode(name)}`;
  const wait = () => ({ signal: AbortSignal.timeout(8000) });
  return {
    putUrl: (key: string, size: number, ttl: number) => sign("PUT", key, ttl, { headers: { "content-length": size } }),
    getUrl: (key: string, name: string, mime: string, ttl: number) => sign("GET", key, ttl, { query: { "response-content-disposition": attach(name), "response-content-type": mime } }),
    /** The stored size, or null if the file is not there. */
    size: async (key: string) => { const r = await f(await sign("HEAD", key, 60), { method: "HEAD", ...wait() }); return r.ok ? Number(r.headers.get("content-length")) : null; },
    /** Deletes files and returns the keys that are certainly gone. */
    remove: async (keys: string[]) => (await Promise.all(keys.map(async (k) => {
      try { const r = await f(await sign("DELETE", k, 60), { method: "DELETE", ...wait() }); return r.ok || r.status === 404 ? k : null; } catch { return null; }
    }))).filter((k): k is string => k !== null),
  };
}
