// Shared server code for MFV Transfer: configuration, Upstash Redis (REST), R2 (presigned S3 API),
// validation, rate limiting and cleanup. No npm dependencies.
import { presign, uriEncode } from './sigv4.mjs';

const env = (k, d) => (process.env[k] ?? '').trim() || d;
const num = (k, d) => { const v = Number(env(k, '')); return Number.isFinite(v) && v > 0 ? v : d; };

export function config() {
  const redisUrl = env('KV_REST_API_URL', env('UPSTASH_REDIS_REST_URL', ''));
  const redisToken = env('KV_REST_API_TOKEN', env('UPSTASH_REDIS_REST_TOKEN', ''));
  const r2 = { account: env('R2_ACCOUNT_ID', ''), key: env('R2_ACCESS_KEY_ID', ''), secret: env('R2_SECRET_ACCESS_KEY', ''), bucket: env('R2_BUCKET', '') };
  const expiry = env('MFV_EXPIRY_HOURS', '1,24').split(',').map(Number).filter(h => h > 0 && h <= 168).sort((a, b) => a - b);
  return {
    redisOk: !!(redisUrl && redisToken),
    r2Ok: !!(r2.account && r2.key && r2.secret && r2.bucket),
    redisUrl: redisUrl.replace(/\/+$/, ''), redisToken, r2,
    adminToken: env('ADMIN_TOKEN', ''), cronSecret: env('CRON_SECRET', ''),
    origins: env('MFV_ALLOWED_ORIGINS', '').split(',').map(s => s.trim()).filter(Boolean),
    lim: {
      maxTransferBytes: num('MFV_MAX_TRANSFER_MB', 100) * 1048576,
      maxFiles: num('MFV_MAX_FILES', 20),
      expiryHours: expiry.length ? expiry : [1, 24],
      storageCapBytes: num('MFV_STORAGE_CAP_GB', 8) * 1073741824,
      uploadsPerHour: num('MFV_UPLOADS_PER_HOUR', 10),
      lookupsPerMinute: num('MFV_LOOKUPS_PER_MINUTE', 30),
      maxDownloads: num('MFV_MAX_DOWNLOADS', 50),
      urlTtl: 900
    }
  };
}

/* ---------- HTTP helpers ---------- */
export const json = (obj, status = 200, extra) => new Response(JSON.stringify(obj), {
  status, headers: Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }, extra || {})
});
export const fail = (status, message, extra) => json(Object.assign({ error: message }, extra || {}), status);

export async function readJson(request, maxBytes = 65536) {
  const text = await request.text();
  if (text.length > maxBytes) throw Object.assign(new Error('Request too large.'), { status: 413 });
  try { return text ? JSON.parse(text) : {}; } catch { throw Object.assign(new Error('Invalid JSON.'), { status: 400 }); }
}

// Accept writes only from MFV's own pages (same host) or explicitly allowed origins.
export function originAllowed(request, cfg) {
  const origin = request.headers.get('origin');
  if (!origin) return true; // non-browser clients still face rate limits
  try {
    const o = new URL(origin), host = request.headers.get('x-forwarded-host') || request.headers.get('host');
    if (o.host === host) return true;
    return cfg.origins.includes(o.origin);
  } catch { return false; }
}

const enc = new TextEncoder();
const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
export async function ipHash(request, cfg) {
  const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || request.headers.get('x-real-ip') || 'unknown';
  return (await sha256('mfv-rl|' + cfg.adminToken + '|' + ip)).slice(0, 20); // never store raw IPs
}

/* ---------- identifiers ---------- */
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
export function randomId(len) { // base64url characters, 6 bits each
  const b = crypto.getRandomValues(new Uint8Array(len)); let s = ''; for (const x of b) s += B64[x & 63]; return s;
}
const CROCK = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function randomCode() { // same 10-character format as direct-transfer codes (50 bits)
  const b = crypto.getRandomValues(new Uint8Array(10)); let s = ''; for (const x of b) s += CROCK[x & 31]; return s;
}
export function normCode(raw) {
  const s = String(raw || '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{10}$/.test(s) ? s : null;
}
export const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{22}$/.test(id);

export function safeName(name) {
  let n = String(name || '').normalize('NFC').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '_').replace(/^[.\s]+|[.\s]+$/g, '').replace(/\s+/g, ' ');
  if (n.length > 180) { const dot = n.lastIndexOf('.'), ext = dot > 0 && n.length - dot <= 12 ? n.slice(dot) : ''; n = n.slice(0, 180 - ext.length) + ext; }
  return n || 'file';
}
export const safeType = t => /^[\w.+-]+\/[\w.+-]+$/.test(String(t || '')) && String(t).length <= 100 ? String(t) : 'application/octet-stream';

/* ---------- Upstash Redis over REST ---------- */
export function redis(cfg) {
  const call = async (path, body) => {
    const r = await fetch(cfg.redisUrl + path, { method: 'POST', headers: { authorization: 'Bearer ' + cfg.redisToken }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) throw new Error('Storage index unavailable (' + r.status + ')');
    return j;
  };
  return {
    cmd: async (...args) => { const j = await call('', args); if (j.error) throw new Error('redis: ' + j.error); return j.result; },
    pipe: async cmds => { const j = await call('/pipeline', cmds); return j.map(x => { if (x.error) throw new Error('redis: ' + x.error); return x.result; }); }
  };
}

/* ---------- R2 via presigned S3 requests ---------- */
export function storage(cfg) {
  const base = { host: `${cfg.r2.account}.r2.cloudflarestorage.com`, accessKeyId: cfg.r2.key, secretAccessKey: cfg.r2.secret, region: 'auto' };
  const p = key => `/${cfg.r2.bucket}/${key}`;
  const disposition = name => {
    const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    return `attachment; filename="${ascii}"; filename*=UTF-8''${uriEncode(name)}`;
  };
  return {
    putUrl: (key, size, ttl) => presign({ ...base, method: 'PUT', path: p(key), headers: { 'content-length': size }, expires: ttl }),
    getUrl: (key, name, type, ttl) => presign({ ...base, method: 'GET', path: p(key), query: { 'response-content-disposition': disposition(name), 'response-content-type': type }, expires: ttl }),
    head: async key => { const r = await fetch(await presign({ ...base, method: 'HEAD', path: p(key), expires: 60 }), { method: 'HEAD' }); return r.ok ? Number(r.headers.get('content-length')) : null; },
    del: async key => { const r = await fetch(await presign({ ...base, method: 'DELETE', path: p(key), expires: 60 }), { method: 'DELETE' }); return r.ok || r.status === 404; }
  };
}

/* ---------- rate limiting (fixed window) ---------- */
export async function limited(db, name, who, max, windowSec) {
  const slot = Math.floor(Date.now() / 1000 / windowSec);
  const key = `mfv:rl:${name}:${who}:${slot}`;
  const [n] = await db.pipe([['INCR', key], ['EXPIRE', key, String(windowSec + 5)]]);
  return n > max;
}

/* ---------- keys ---------- */
export const K = {
  t: id => 'mfv:t:' + id, c: code => 'mfv:c:' + code, d: id => 'mfv:d:' + id, lock: id => 'mfv:lk:' + id,
  exp: 'mfv:exp', pending: 'mfv:pending', stored: 'mfv:stored', stats: 'mfv:stats', tools: 'mfv:tools',
  day: d => 'mfv:day:' + d
};
export const today = () => new Date().toISOString().slice(0, 10);
export async function count(db, fields) { // fields: {name: n}
  const d = K.day(today()), cmds = [];
  for (const [f, n] of Object.entries(fields)) { if (!n) continue; cmds.push(['HINCRBY', K.stats, f, String(n)], ['HINCRBY', d, f, String(n)]); }
  if (!cmds.length) return;
  cmds.push(['EXPIRE', d, String(40 * 86400)]);
  await db.pipe(cmds);
}

/* Delete a transfer's files and index entries. `why` is a stats counter name. */
export async function purge(db, s3, id, why) {
  const got = await db.cmd('SET', K.lock(id), '1', 'NX', 'EX', '120');
  if (got !== 'OK') return false;
  const raw = await db.cmd('GET', K.t(id));
  if (raw) {
    const meta = JSON.parse(raw);
    await Promise.all(meta.files.map(f => s3.del(`t/${id}/${f.fid}`).catch(() => false)));
    await db.pipe([['DEL', K.t(id), K.c(meta.code), K.d(id)], ['DECRBY', K.stored, String(meta.total)]]);
    await count(db, { [why]: 1 });
  }
  await db.pipe([['ZREM', K.exp, id], ['ZREM', K.pending, id]]);
  // never let the storage gauge drift below zero
  const stored = Number(await db.cmd('GET', K.stored) || 0);
  if (stored < 0) await db.cmd('SET', K.stored, '0');
  return !!raw;
}

/* Remove expired transfers and uploads that were never completed. */
export async function cleanupDue(db, s3, limit = 10) {
  const now = String(Date.now());
  const [expired, stale] = await db.pipe([
    ['ZRANGEBYSCORE', K.exp, '-inf', now, 'LIMIT', '0', String(limit)],
    ['ZRANGEBYSCORE', K.pending, '-inf', now, 'LIMIT', '0', String(limit)]
  ]);
  let e = 0, f = 0;
  for (const id of stale) if (await purge(db, s3, id, 'transfers_failed')) f++;
  for (const id of expired) if (await purge(db, s3, id, 'transfers_expired')) e++;
  return { expired: e, failed: f };
}

export function adminOk(request, cfg) {
  const h = request.headers.get('authorization') || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  return !!cfg.adminToken && cfg.adminToken.length >= 24 && safeEqual(t, cfg.adminToken);
}

export function guard(fn) {
  return async request => {
    try { return await fn(request); }
    catch (e) { console.error(e); return fail(e.status || 500, e.status ? e.message : 'Something went wrong on the server. Please try again.'); }
  };
}
