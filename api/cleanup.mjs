// Deletes expired and abandoned cloud transfers. Called daily by Vercel Cron (Authorization: Bearer CRON_SECRET)
// or by the owner from #/admin (Authorization: Bearer ADMIN_TOKEN). New uploads also trigger a small cleanup.
import { config, json, fail, redis, storage, cleanupDue, adminOk, safeEqual, guard } from './_lib/core.mjs';
export const GET = guard(async request => {
  const cfg = config();
  const h = request.headers.get('authorization') || '';
  const cron = cfg.cronSecret.length >= 16 && safeEqual(h, 'Bearer ' + cfg.cronSecret);
  if (!cron && !adminOk(request, cfg)) return fail(401, 'Not allowed.');
  if (!cfg.redisOk || !cfg.r2Ok) return fail(503, 'Cloud storage is not configured.');
  const db = redis(cfg), s3 = storage(cfg), t0 = Date.now(), total = { expired: 0, failed: 0 };
  while (Date.now() - t0 < 8000) {
    const r = await cleanupDue(db, s3, 20);
    total.expired += r.expired; total.failed += r.failed;
    if (!r.expired && !r.failed) break;
  }
  return json(total);
});
