// Public, non-secret settings the web app needs. Never returns credentials.
import { config, json } from './_lib/core.mjs';
export async function GET() {
  const c = config();
  return json({
    cloud: c.redisOk && c.r2Ok, stats: c.redisOk,
    limits: { maxTransferBytes: c.lim.maxTransferBytes, maxFiles: c.lim.maxFiles, expiryHours: c.lim.expiryHours, maxDownloads: c.lim.maxDownloads }
  });
}
