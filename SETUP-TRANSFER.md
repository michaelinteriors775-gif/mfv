# Setting up cloud links for MFV Transfer

Converting and direct transfers work without any of this. These steps switch on **shareable links**. Until they are done, the site shows the link option as "Not available yet on this site".

Do [docs/SETUP-DATABASE.md](docs/SETUP-DATABASE.md) and step 6 of [docs/SETUP-ACCOUNTS.md](docs/SETUP-ACCOUNTS.md) first. Set up staging, then repeat for production at launch, with a separate bucket for each.

Enter all keys yourself, only in the Supabase dashboard. Never put them in the code, a chat or a screenshot.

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

## 2. Give the keys to Supabase

In Supabase, open **Edge Functions > Secrets** and add:

| Name | Value |
| --- | --- |
| `R2_ACCOUNT_ID` | The account ID shown in the R2 overview |
| `R2_ACCESS_KEY_ID` | From step 1.5 |
| `R2_SECRET_ACCESS_KEY` | From step 1.5 |
| `R2_BUCKET` | `mfv-transfer` |
| `SITE_URL` | The site address, no slash at the end (you may already have this from account setup) |
| `ALLOWED_ORIGINS` | Optional: other addresses allowed to use it, separated by commas |

## 3. Turn on automatic cleanup

In the Supabase **SQL Editor**, run this once with your own project address:

```sql
select private.set_project_url('https://PROJECT-ID.supabase.co');
```

The database then ends expired links and deletes their files every 5 minutes. It makes its own key for this, so there is nothing to copy.

### Limits

Limits are kept in the `platform_settings` table and enforced by the database. A Super Admin can change them in the admin app ([docs/SETUP-ADMIN.md](docs/SETUP-ADMIN.md)).

| Setting | Default | Meaning |
| --- | --- | --- |
| `transfer_max_mb` | 100 | Largest cloud link |
| `transfer_max_files` | 20 | Files per link |
| `transfer_expiry_hours` | [1, 24] | Expiry choices |
| `storage_cap_gb` | 8 | New uploads are refused above this |
| `transfer_per_hour` | 10 | Links per visitor, and per account, per hour |
| `transfer_max_downloads` | 50 | Downloads per link |

If you raise the expiry above 24 hours, lengthen the lifecycle rule in step 1.4 too.

## 4. Check it

1. Open Transfer > Send. "Shareable link" should be selectable.
2. Send a small file, scan the QR code with a phone on mobile data, and download it.
3. Delete the link from **My links** and confirm it no longer opens.
4. Sign in, send another file, and find it under **Account > Transfers** on a second device.
5. Create a 1-hour link and leave it. Afterwards, check in the R2 dashboard that its file is gone. Files are deleted again 65 minutes after the link was created, so check after that.
6. Compare two visitors: 10 links from one connection should not stop someone on another connection. If it does, the visitor's address is not reaching the function.

If uploads fail straight away, the site address in the CORS policy is usually wrong.

## Costs (checked 22 December 2026)

| Service | Free each month | Beyond that |
| --- | --- | --- |
| Cloudflare R2 | 10 GB stored, 1 million writes, 10 million reads, downloads free | $0.0185 per GB stored, $4.50 per million writes, $0.36 per million reads |
| Supabase Free | 500,000 function calls, 500 MB database | See docs/ARCHITECTURE.md |

The 8 GB storage cap keeps stored files under R2's free 10 GB. Files go straight between the browser and R2, so they don't use Supabase or Vercel traffic. Check Vercel's terms if you plan to earn money from the site: the free plan may not cover it.
