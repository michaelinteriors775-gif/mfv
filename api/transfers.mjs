// MFV Transfer cloud links.
// POST ?action=create   {files:[{name,size,type}], expiryHours}   -> presigned upload URLs + owner token
// POST ?action=complete {id, token}                               -> verifies uploads, makes the link live
// GET  ?code=XXXX | ?id=ID                                         -> file list (no download URLs)
// GET  ?id=ID&dl=FID|all                                           -> short-lived signed download URLs
// GET  ?id=ID with header x-mfv-token                              -> owner status (downloads, expiry)
// DELETE ?id=ID with header x-mfv-token [&reason=cancel]           -> revoke and delete files now
import { config, json, fail, readJson, originAllowed, ipHash, randomId, randomCode, normCode, validId, safeName, safeType,
  redis, storage, limited, K, count, purge, cleanupDue, sha256, safeEqual, guard } from './_lib/core.mjs';

function setup() {
  const cfg = config();
  if (!cfg.redisOk || !cfg.r2Ok) throw Object.assign(new Error('Cloud transfers are not set up on this server yet. Direct transfers still work.'), { status: 503 });
  return { cfg, db: redis(cfg), s3: storage(cfg) };
}
async function load(db, id) { const raw = validId(id) ? await db.cmd('GET', K.t(id)) : null; return raw ? JSON.parse(raw) : null; }
async function owner(meta, request) { const t = request.headers.get('x-mfv-token') || ''; return !!t && safeEqual(await sha256(t), meta.th); }
const publicView = (meta, downloads) => ({ id: meta.id, code: meta.code, status: meta.status, created: meta.created, expires: meta.expires, total: meta.total, downloads,
  files: meta.files.map(f => ({ fid: f.fid, name: f.name, size: f.size, type: f.type })) });

export const POST = guard(async request => {
  const { cfg, db, s3 } = setup();
  if (!originAllowed(request, cfg)) return fail(403, 'Requests are only accepted from MFV.');
  const action = new URL(request.url).searchParams.get('action');
  const body = await readJson(request);

  if (action === 'create') {
    const who = await ipHash(request, cfg);
    if (await limited(db, 'up', who, cfg.lim.uploadsPerHour, 3600)) return fail(429, 'Upload limit reached: up to ' + cfg.lim.uploadsPerHour + ' cloud transfers an hour. Try a direct transfer, or try again later.');
    const list = Array.isArray(body.files) ? body.files : [];
    if (!list.length) return fail(400, 'Choose at least one file.');
    if (list.length > cfg.lim.maxFiles) return fail(400, 'Up to ' + cfg.lim.maxFiles + ' files per cloud transfer.');
    const files = [];
    for (const f of list) {
      const size = Number(f && f.size);
      if (!Number.isInteger(size) || size <= 0) return fail(400, 'Every file must have a size greater than 0 bytes.');
      files.push({ fid: randomId(10), name: safeName(f.name), size, type: safeType(f.type) });
    }
    const total = files.reduce((n, f) => n + f.size, 0);
    if (total > cfg.lim.maxTransferBytes) return fail(413, 'Cloud transfers are limited to ' + Math.round(cfg.lim.maxTransferBytes / 1048576) + ' MB. Use a direct transfer for larger files.');
    const hours = cfg.lim.expiryHours.includes(Number(body.expiryHours)) ? Number(body.expiryHours) : cfg.lim.expiryHours[cfg.lim.expiryHours.length - 1];
    // reserve storage first so the cap holds under concurrent uploads
    const used = await db.cmd('INCRBY', K.stored, String(total));
    if (used > cfg.lim.storageCapBytes) { await db.cmd('DECRBY', K.stored, String(total)); return fail(507, 'MFV’s temporary storage is full right now. Use a direct transfer, or try again later.'); }
    const id = randomId(22), token = randomId(32), now = Date.now(), expires = now + hours * 3600e3;
    let code = null;
    for (let i = 0; i < 5 && !code; i++) { const c = randomCode(); if (await db.cmd('SET', K.c(c), id, 'NX', 'EX', String(hours * 3600)) === 'OK') code = c; }
    if (!code) { await db.cmd('DECRBY', K.stored, String(total)); return fail(500, 'Could not create a transfer code. Please try again.'); }
    const meta = { v: 1, id, code, status: 'uploading', created: now, expires, total, th: await sha256(token), files };
    await db.pipe([
      ['SET', K.t(id), JSON.stringify(meta), 'EX', String(hours * 3600 + 3 * 86400)],
      ['ZADD', K.exp, String(expires), id],
      ['ZADD', K.pending, String(now + 3600e3), id] // uploads must finish within an hour
    ]);
    await count(db, { transfers_created: 1 });
    await cleanupDue(db, s3, 3).catch(e => console.error(e)); // opportunistic housekeeping
    const uploads = await Promise.all(files.map(async f => ({ fid: f.fid, url: await s3.putUrl(`t/${id}/${f.fid}`, f.size, 3600) })));
    return json({ id, code, token, expires, hours, uploads });
  }

  if (action === 'complete') {
    const meta = await load(db, body.id);
    if (!meta) return fail(404, 'This transfer no longer exists.');
    if (!safeEqual(await sha256(String(body.token || '')), meta.th)) return fail(403, 'Not allowed.');
    if (meta.status === 'ready') return json({ ok: true, expires: meta.expires });
    for (const f of meta.files) {
      const size = await s3.head(`t/${meta.id}/${f.fid}`);
      if (size !== f.size) return fail(409, '“' + f.name + '” did not upload completely. Please try again.');
    }
    meta.status = 'ready';
    await db.pipe([['SET', K.t(meta.id), JSON.stringify(meta), 'KEEPTTL'], ['ZREM', K.pending, meta.id]]);
    await count(db, { transfers_ready: 1, files_uploaded: meta.files.length, bytes_uploaded: meta.total });
    return json({ ok: true, expires: meta.expires });
  }
  return fail(400, 'Unknown action.');
});

export const GET = guard(async request => {
  const { cfg, db, s3 } = setup();
  const q = new URL(request.url).searchParams;
  const who = await ipHash(request, cfg);
  if (await limited(db, 'look', who, cfg.lim.lookupsPerMinute, 60)) return fail(429, 'Too many attempts. Wait a minute and try again.');
  let id = q.get('id');
  if (!id && q.get('code')) {
    const code = normCode(q.get('code'));
    if (!code) return fail(400, 'Codes have 10 letters and numbers, like 7KQ2M-X9PTB.');
    id = await db.cmd('GET', K.c(code));
    if (!id) return fail(404, 'No cloud transfer uses this code.', { found: false });
  }
  const meta = await load(db, id);
  if (!meta || meta.expires <= Date.now()) return fail(410, 'This link has expired or was removed by the sender. Files are deleted automatically when a link expires.');
  const downloads = Number(await db.cmd('GET', K.d(meta.id)) || 0);
  if (await owner(meta, request)) return json(Object.assign(publicView(meta, downloads), { owner: true }));
  if (meta.status !== 'ready') return fail(409, 'The sender is still uploading these files. Try again in a moment.', { status: 'uploading' });
  const dl = q.get('dl');
  if (!dl) return json(publicView(meta, downloads));
  if (downloads >= cfg.lim.maxDownloads) return fail(429, 'This link has reached its download limit (' + cfg.lim.maxDownloads + ').');
  const pick = dl === 'all' ? meta.files : meta.files.filter(f => f.fid === dl);
  if (!pick.length) return fail(404, 'File not found in this transfer.');
  const ttl = Math.min(cfg.lim.urlTtl, Math.max(30, Math.floor((meta.expires - Date.now()) / 1000)));
  const urls = await Promise.all(pick.map(async f => ({ fid: f.fid, name: f.name, size: f.size, url: await s3.getUrl(`t/${meta.id}/${f.fid}`, f.name, f.type, ttl) })));
  await db.pipe([['INCR', K.d(meta.id)], ['EXPIREAT', K.d(meta.id), String(Math.ceil(meta.expires / 1000) + 86400)]]);
  await count(db, { downloads: 1, bytes_download_issued: pick.reduce((n, f) => n + f.size, 0) });
  return json({ urls, ttl });
});

export const DELETE = guard(async request => {
  const { cfg, db, s3 } = setup();
  if (!originAllowed(request, cfg)) return fail(403, 'Requests are only accepted from MFV.');
  const q = new URL(request.url).searchParams;
  const meta = await load(db, q.get('id'));
  if (!meta) return json({ ok: true, gone: true });
  if (!(await owner(meta, request))) return fail(403, 'Only the sender can remove this link.');
  await purge(db, s3, meta.id, q.get('reason') === 'cancel' ? 'transfers_cancelled' : 'transfers_revoked');
  return json({ ok: true });
});
