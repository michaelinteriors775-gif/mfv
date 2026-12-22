// POST: anonymous usage counters (tool id and totals only: no file names, no contents, no visitor ids).
// GET:  owner statistics, requires Authorization: Bearer ADMIN_TOKEN.
import { config, json, fail, readJson, originAllowed, ipHash, redis, limited, K, count, adminOk, guard } from './_lib/core.mjs';

const int = (v, max) => { const n = Math.floor(Number(v)); return n > 0 ? Math.min(n, max) : 0; };

export const POST = guard(async request => {
  const cfg = config();
  if (!cfg.redisOk) return json({ ok: false });
  if (!originAllowed(request, cfg)) return fail(403, 'Not allowed.');
  const db = redis(cfg);
  if (await limited(db, 'ev', await ipHash(request, cfg), 120, 3600)) return json({ ok: false });
  const b = await readJson(request, 1024);
  if (b.type === 'convert' && /^[a-z0-9-]{2,40}$/.test(b.tool || '')) {
    await count(db, { conversions: 1, conversion_files: int(b.files, 500) });
    await db.cmd('HINCRBY', K.tools, b.tool, '1');
  } else if (b.type === 'convert-failed') await count(db, { conversions_failed: 1 });
  else if (b.type === 'direct' && b.event === 'started') await count(db, { direct_started: 1 });
  else if (b.type === 'direct' && b.event === 'failed') await count(db, { direct_failed: 1 });
  else if (b.type === 'direct' && b.event === 'completed') await count(db, { direct_completed: 1, direct_files: int(b.files, 500), direct_bytes: int(b.bytes, 2147483648) });
  else return fail(400, 'Unknown event.');
  return json({ ok: true });
});

const toObj = a => { const o = {}; if (Array.isArray(a)) for (let i = 0; i < a.length; i += 2) o[a[i]] = Number(a[i + 1]); return o; };

export const GET = guard(async request => {
  const cfg = config();
  if (!cfg.adminToken || cfg.adminToken.length < 24) return fail(503, 'Set ADMIN_TOKEN (at least 24 characters) in Vercel to use this page.');
  if (!cfg.redisOk) return fail(503, 'Upstash Redis is not connected yet.');
  const db = redis(cfg);
  if (await limited(db, 'adm', await ipHash(request, cfg), 60, 600)) return fail(429, 'Too many attempts. Wait a few minutes.');
  if (!adminOk(request, cfg)) return fail(401, 'That owner key is not correct.');
  const now = Date.now(), days = [];
  for (let i = 13; i >= 0; i--) days.push(new Date(now - i * 86400e3).toISOString().slice(0, 10));
  const r = await db.pipe([
    ['HGETALL', K.stats], ['HGETALL', K.tools], ['GET', K.stored], ['ZCOUNT', K.exp, String(now), '+inf'], ['ZCARD', K.pending],
    ...days.map(d => ['HGETALL', K.day(d)])
  ]);
  return json({
    totals: toObj(r[0]), tools: toObj(r[1]), stored: Number(r[2] || 0), active: Number(r[3]) - Number(r[4]) < 0 ? 0 : Number(r[3]) - Number(r[4]), uploading: Number(r[4]),
    days: days.map((d, i) => Object.assign({ date: d }, toObj(r[5 + i]))),
    limits: { storageCapBytes: cfg.lim.storageCapBytes, maxTransferBytes: cfg.lim.maxTransferBytes, uploadsPerHour: cfg.lim.uploadsPerHour, expiryHours: cfg.lim.expiryHours, maxDownloads: cfg.lim.maxDownloads },
    r2: cfg.r2Ok
  });
});
