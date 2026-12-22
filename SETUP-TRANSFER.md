# Setting up cloud links for MFV Transfer

Converting and direct transfers work without any of this. These steps switch on **shareable links** and the **owner dashboard**. Until they are done, the site shows the link option as "Not available yet on this site".

Enter all keys yourself, only in Vercel's settings. Never put them in the code, a chat or a screenshot.

## 1. Cloudflare R2 (stores the files temporarily)

1. Sign up at cloudflare.com, open **R2 object storage** and activate it. Cloudflare requires R2 billing to be set up before it will issue keys, even if you stay in the free tier.
2. Create a bucket named `mfv-transfer`. Leave public access **off**.
3. In the bucket, open **Settings > CORS Policy > Add CORS policy > JSON**. Paste this, and save. If your address changes, update it here (no slash at the end). Add preview addresses as extra entries if you want to test on them.

```json
[
  {
    "AllowedOrigins": ["https://mfv-six.vercel.app"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["Content-Type"],
    "MaxAgeSeconds": 3600
  }
]
```

4. In **Settings > Object Lifecycle Rules > Add rule**, delete objects with the prefix `t/` after **2 days**. This is the safety net if the site's own cleanup ever fails.
5. In the R2 **Overview**, find **API Tokens > Manage** and create a token with **Object Read & Write**, limited to this bucket. Keep the page open: the keys are shown once.

> **Skip this step for now.** The approved architecture replaces Upstash with the Supabase database in Phase 4. See `docs/ARCHITECTURE.md`.

## 2. Upstash Redis (remembers links, expiry and counters)

In Vercel, open your project, then **Storage**, and add **Upstash for Redis** on the free plan. Connect it to the project. Vercel then adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` for you.

## 3. Environment variables

In Vercel, open **Settings > Environment Variables** and add these for Production and Preview:

| Name | Value |
| --- | --- |
| `R2_ACCOUNT_ID` | The account ID shown in the R2 overview |
| `R2_ACCESS_KEY_ID` | From step 1.5 |
| `R2_SECRET_ACCESS_KEY` | From step 1.5 |
| `R2_BUCKET` | `mfv-transfer` |
| `ADMIN_TOKEN` | A random password of 24 characters or more. It opens the dashboard at `/#/admin` |
| `CRON_SECRET` | A different random password of 16 characters or more. It protects the daily cleanup |

Redeploy afterwards: variables only apply to new deployments.

### Optional limits

| Name | Default | Meaning |
| --- | --- | --- |
| `MFV_MAX_TRANSFER_MB` | 100 | Largest cloud link |
| `MFV_MAX_FILES` | 20 | Files per link |
| `MFV_EXPIRY_HOURS` | 1,24 | Expiry choices |
| `MFV_STORAGE_CAP_GB` | 8 | New uploads are refused above this |
| `MFV_UPLOADS_PER_HOUR` | 10 | Links per visitor per hour |
| `MFV_LOOKUPS_PER_MINUTE` | 30 | Code lookups per visitor (stops guessing) |
| `MFV_MAX_DOWNLOADS` | 50 | Downloads per link |
| `MFV_ALLOWED_ORIGINS` | the site itself | Extra addresses allowed to call the API |

If you raise the expiry above 24 hours, lengthen the lifecycle rule in step 1.4 too.

## 4. Check it

1. Open Transfer > Send. "Shareable link" should be selectable.
2. Send a small file, scan the QR code with a phone on mobile data, and download it.
3. Delete the link from **My links** and confirm it no longer opens.
4. Open `/#/admin` with your `ADMIN_TOKEN`.

If uploads fail straight away, the site address in the CORS policy is usually wrong.

## Costs (checked 22 December 2026)

| Service | Free each month | Beyond that |
| --- | --- | --- |
| Cloudflare R2 | 10 GB stored, 1 million writes, 10 million reads, downloads free | $0.0185 per GB stored, $4.50 per million writes, $0.36 per million reads |
| Upstash Redis | 500,000 commands, 250 MB | Pay as you go: $0.20 per 100,000 commands |
| Vercel Hobby | 1 million function calls, 100 GB site traffic | Paused until the limit resets, not billed |

The 8 GB storage cap keeps stored files under R2's free 10 GB. Files go straight between the browser and R2, so they don't use Vercel traffic. Check Vercel's terms if you plan to earn money from the site: the free plan may not cover it.
