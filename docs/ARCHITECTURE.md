# MFV platform architecture

Status: **approved, 22 December 2026.** Phase 1 is done ([SETUP-DATABASE.md](SETUP-DATABASE.md)). Phases 2 (accounts), 3 (user dashboard) and 4 (transfers) are written but not yet connected to a real project ([SETUP-ACCOUNTS.md](SETUP-ACCOUNTS.md), [SETUP-TRANSFER.md](../SETUP-TRANSFER.md)). Later phases are not built yet. The brief calls the product SFV; this document uses MFV, the name the live site has now.

## 1. The existing project

| Area | What is there |
| --- | --- |
| Framework | None. Plain HTML, CSS and JavaScript, about 5,400 lines, no build step and no `package.json` |
| Routing | Hash routes (`#/tools`, `#/transfer`), handled in `js/app.js` |
| Components | Functions that write HTML into the page, registered under `window.MFV.pages`; one shared stylesheet |
| Dependencies | 13 browser libraries, loaded from jsDelivr at pinned versions when first needed |
| File processing | 46 tools that run entirely in the browser. No file is uploaded to convert it |
| Transfer | Direct (WebRTC, live). Cloud links (Vercel Functions, Cloudflare R2, Upstash) are written and tested locally, but not committed or connected to real services |
| Deployment | GitHub `main` deploys to Vercel; other branches get previews |
| Accounts, database, email | None |

**The frontend stays as it is.** Accounts can be added as new pages in the same structure. Moving to React or Next.js would mean rewriting working code for no user benefit.

Two things in the current code affect the design:

- **Hash routes clash with Supabase's default sign-in links**, which put tokens after the `#`. MFV will use the PKCE flow for Google, and one-time token links for email. Email links then also work when opened on a different device.
- **Third-party scripts share the page with signed-in sessions.** Today that is low risk because there is nothing to steal. Before accounts launch, the Supabase library and all other CDN files are locked with integrity hashes, and a Content Security Policy will be added.

## 2. Proposed architecture

```
 mfv site (Vercel)              admin app (separate Vercel project)
 convert, transfer, dashboard   staff only, two-step sign-in
        |                                   |
        |  public key + the user's session  |
        +----------------+------------------+
                         |
                 Supabase project
   Auth  |  PostgreSQL + Row Level Security  |  Realtime
         |  Edge Functions (hold all secrets)
                    |                |
                 Resend         Cloudflare R2
                 (email)     (temporary transfer files)

 Conversion: stays in the browser and touches none of this
 Direct transfer: device to device over WebRTC
```

- **Reads and simple edits** go from the browser to PostgreSQL, limited by Row Level Security (RLS).
- **Anything privileged** goes through an Edge Function that checks the session, role, input and rate limit before acting: admin actions, email, account deletion, signed file URLs.
- **If Supabase is down, conversion still works**, and so does direct transfer. Accounts are optional.

### Where this differs from the brief or from earlier work

| Decision | Why |
| --- | --- |
| **Drop Upstash.** PostgreSQL stores transfer records and rate limits | Admins must be able to search and revoke transfers beside users. One database does that, and it is one less account and set of keys |
| **Keep Cloudflare R2 for transfer files** instead of Supabase Storage | Supabase Free allows 1 GB stored, 5 GB of downloads a month and 50 MB per file. R2 allows 10 GB with free downloads |
| **Move the transfer API from Vercel Functions to Edge Functions** | Both apps then share one backend, and all secrets sit in one place. The current code uses web-standard requests, so it ports with modest changes |
| **Admin as its own deployment** | It gets its own address, loads no conversion libraries, and never shares a session with the public site |

The earlier `api/` code was removed once its replacement passed its tests.

### Edge Functions

| Function | Job |
| --- | --- |
| `transfers` | Create, complete, look up, download, revoke |
| `account` | Delete account, export data, sign out other devices |
| `admin` | Staff actions that need the server key, such as deleting an account. Other staff actions are database functions that check permission and log in one step |
| `send-email` | Called by Supabase Auth for verification and reset emails |
| `jobs` | Deletes stored files whose links have ended. Expiry and removing old records run inside the database. Also sends queued email |
| `track` | Anonymous conversion totals (as now) |

## 3. Database schema

All tables have RLS on and deny access by default. IDs are UUIDs and times are `timestamptz`. Passwords are held only by Supabase Auth, as hashes in its own `auth.users` table.

### Users

| Table | Main columns | Who can access it |
| --- | --- | --- |
| `auth.users` | Email, password hash, providers (managed by Supabase) | Supabase only. This is the "Users" table; copying it would create two versions of the truth |
| `profiles` | `id` → `auth.users`, `display_name`, `avatar_path`, `terms_accepted_at`, `status` (active, suspended, banned), `status_reason`, `status_until` | Owner reads; owner edits name and avatar only |
| `user_preferences` | `user_id`, `theme`, `language`, `default_expiry_hours` | Owner |
| `user_settings` | `user_id`, `save_history`, `save_file_names`, `email_security`, `email_announcements`, `email_support`, `notify_transfers` | Owner |
| `user_activity` | `user_id`, `action`, `details`, `created_at` | Owner reads; server writes |

### Product

| Table | Main columns | Who can access it |
| --- | --- | --- |
| `conversion_history` | `user_id`, `tool`, `file_count`, `bytes_in`, `bytes_out`, `status`, `file_names` (only if switched on) | Owner reads, adds, deletes |
| `transfer_sessions` | `id`, `owner_id` (empty for guests), `method`, `code_hash`, `owner_token_hash`, `status`, `total_bytes`, `downloads`, `expires_at` | Owner reads; server writes |
| `transfer_files` | `transfer_id`, `name`, `size`, `mime`, `storage_key` | Owner reads, without `storage_key` |
| `storage_deletions` | `storage_key`, `uploads_until`, `next_try`, `attempts` | Nobody directly. Any stored file that is no longer needed is queued here, including when an account is deleted |
| `notifications` | `user_id`, `kind`, `title`, `body`, `link`, `read_at` | Owner reads and marks read; delivered live by Realtime |
| `support_requests`, `support_messages` | `user_id` or email, `category`, `subject`, `status`, `priority`, `assigned_to`; messages with `author_id` and `internal` | Owner reads own, without internal notes |
| `usage_daily` | `day`, `metric`, `tool`, `count` | Staff |

### Administration and security

| Table | Main columns | Who can access it |
| --- | --- | --- |
| `admin_members` | `user_id`, `role`, `granted_by`, `disabled_at` | Staff read; Super Admin changes, through the server |
| `role_permissions` | `role`, `permission` | Server |
| `admin_activity_logs` | `actor_id`, `action`, `target_type`, `target_id`, `before`, `after`, `reason` | Permitted staff read. **Add-only**: updates and deletes are blocked, including for Super Admin |
| `platform_settings` | `key`, `value`, `updated_by` (limits, switches, paused tools and file types, site message) | Everyone reads the public ones; Super Admin changes, through the server |
| `security_events` | `user_id`, `kind`, `severity`, `ip_hash`, `created_at` | Permitted staff |
| `rate_limits` | `bucket`, `window_start`, `hits` | Server |
| `email_outbox` | `to_user`, `template`, `status`, `attempts`, `send_after` | Server |

**Names used in the project brief:** `user_roles` is `admin_members` with `role_permissions`, so a role can never sit in a row its owner can edit. `support_tickets` is `support_requests` with `support_messages`. There is no `transfer_participants` table: recording who received a file would break the privacy policy, so only the sender, the status and a download count are kept.

**Profile pictures** are in the private Supabase Storage bucket `avatars`, one 256-pixel JPEG per person, readable only by its owner. The browser redraws the picture first, which drops hidden photo details.

**Platform switches** are public rows in `platform_settings`. `js/controls.js` reads them when the site opens and at most every five minutes after. Converting happens in the visitor's browser, so pausing a tool hides it but cannot stop someone running saved code. New cloud links and new accounts are also refused by the server.

**Indexes:** `(user_id, created_at desc)` on every per-user list; `expires_at` on live transfers; a unique `code_hash` among live transfers; `(status, priority)` on support.

**Deleting an account** cascades to the user's own rows. Audit entries stay, but hold only the ID.

**Retention** (keeps the database under the 500 MB free limit): activity 90 days, transfer records 90 days, conversion history 12 months, security events 12 months, audit log 24 months.

Example policies:

```sql
create policy "read own history" on conversion_history for select to authenticated
  using (user_id = (select auth.uid()));

-- Reads the table on every request, so removing a role takes effect at once.
create policy "staff read security events" on security_events for select to authenticated
  using ((select private.staff_can('security.read')));
```

`private.staff_can()` returns true only if the person is an enabled member of staff, their role has the permission, **and** they signed in with two-step verification.

## 4. Authentication

| Feature | How |
| --- | --- |
| Register and verify | Email and password, at least 10 characters. The account cannot sign in until the email is confirmed |
| Google | Supabase OAuth with PKCE |
| Password reset | One-time emailed link. The reply is the same whether or not the address exists |
| Sessions | Short-lived access tokens with rotating refresh tokens. Users can sign out of all other devices |
| Two-step verification | Authenticator app. Optional for users, **required for staff** |
| Changing password or email, deleting the account | Requires a fresh sign-in, and sends a security alert |
| Suspended or banned | Sign-in is blocked, and RLS also checks `status`, so an open session stops working straight away |
| Bots | Cloudflare Turnstile on register, sign-in and reset, plus Supabase's own rate limits |

**Limits to know about:** checking passwords against known leaks, session time-outs and one-session-per-user need Supabase Pro. Failed password attempts appear in Supabase's own logs (24 hours on Free), not in MFV's `security_events`.

**Guests** can still convert and transfer. An account adds history, notifications and transfer management.

## 5. Admin application

A second Vercel project built from an `admin/` folder in the same repository, using the same Supabase project. It replaces the earlier `#/admin` page and its shared key, which have been removed.

| Permission | Super Admin | Admin | Support | Analyst |
| --- | --- | --- | --- | --- |
| View overview and analytics | Yes | Yes | Yes | Yes |
| View users and their activity | Yes | Yes | Yes | No personal details |
| Suspend and restore | Yes | Yes | No | No |
| Ban and delete accounts | Yes | Yes | No | No |
| View and revoke transfers and stored files | Yes | Yes | View | Totals only |
| Answer support | Yes | Yes | Yes | No |
| Send notifications and announcements | Yes | Yes | No | No |
| Security events and audit log | Yes | Yes | No | No |
| Change platform settings | Yes | No | No | No |
| **Add, change or remove staff** | **Yes** | No | No | No |

Enforced in the database, not only on screen:

- Nobody can change their own role, including a Super Admin.
- The last active Super Admin cannot be removed or demoted.
- Admins cannot suspend, ban or delete other staff.
- Suspensions, bans, deletions and role changes need a written reason, and are logged in the same transaction as the change.
- **Staff cannot open users' files.** They see name, size and status, and can delete.

The first Super Admin is created once, by you, by running a single SQL statement in the Supabase dashboard. No page or API can do it.

## 6. Files and transfers

- Converting stays local. History saves the tool, size and time only. File names are saved only if the user turns that on.
- Transfers work as already built: direct, link, code and QR, progress, cancel, expiry. Signed-in users also see their transfers on every device.
- Files are reached only through signed URLs that expire in minutes. There are no public or permanent links.
- **Optional saved files** come later, off by default: a private Supabase bucket, one folder per user, a quota, and RLS on every object.
- Direct transfer currently finds devices through the free public PeerJS server, which has no uptime guarantee. Supabase Realtime can replace it later.

## 7. Email

Supabase Auth and MFV both send through one `send-email` path using Resend, with shared MFV templates: verification, password reset, welcome, security alert, account notice and announcement.

- Announcements go only to people who opted in, and always include an unsubscribe link.
- Email is queued, so a busy day waits for the next day's allowance instead of failing. Verification and reset emails go first.

## 8. External services

| Service | Needed for | What you set up |
| --- | --- | --- |
| **A domain name** | **Email. This blocks registration.** Resend only sends from a domain you own, so `mfv-six.vercel.app` cannot be used. Supabase's built-in sender only reaches your own team, 2 an hour | Buy one and add the DNS records shown |
| Supabase | Everything here | Two projects: staging and production |
| Resend | Email | Account and verified domain |
| Google Cloud | Google sign-in | OAuth client and consent screen. Google's brand check can take a few business days |
| Cloudflare | R2 and Turnstile | Bucket and keys, plus a Turnstile widget |
| Vercel, GitHub | Hosting, code and automated tests | A second Vercel project for admin |

## 9. Environment variables

You enter every secret yourself, in the dashboards. None go in the code or in chat.

| Name | Where | Secret? |
| --- | --- | --- |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | `js/config.js` in each app | No. Designed to be public; RLS protects the data |
| Supabase secret key | Edge Functions only | **Yes** |
| `RESEND_API_KEY`, `SEND_EMAIL_HOOK_SECRET` | Edge Function secrets | **Yes** |
| `EMAIL_FROM`, `SITE_URL`, `ADMIN_URL` | Edge Function secrets | No |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | Edge Function secrets | **Yes** |
| Google client ID and secret, Turnstile secret | Supabase Auth settings | **Yes** |
| `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, project IDs | GitHub Actions secrets | **Yes** |

MFV will use Supabase's new publishable and secret keys. Supabase is retiring the older `anon` and `service_role` keys in early 2027.

## 10. Costs and free limits (checked 22 December 2026)

| Service | Free | Paid |
| --- | --- | --- |
| Supabase | 50,000 monthly users, 500 MB database, 500,000 function calls, 200 live connections. **No backups. Pauses after a week without activity** | From $25 a month: daily backups, never pauses, 8 GB |
| Resend | 3,000 emails a month, **100 a day** | $20 a month for 50,000 |
| Cloudflare R2 | 10 GB, free downloads | $0.0185 per GB a month |
| Vercel | Hobby | Pro, $20 per developer a month. Check Vercel's terms before earning money on the free plan |
| Domain | None | Often around $10 to $20 a year (estimate) |

- **While building and testing:** $0 a month, plus the domain.
- **With real users:** about $25 a month. Supabase Pro is recommended before launch, because the free plan has no backups of people's accounts.
- **As it grows:** about $65 a month with paid Resend and Vercel Pro, before usage charges.

The first free limit you are likely to hit is 100 emails a day, which is roughly 50 new users if each gets a verification and a welcome email.

## 11. Build phases

Each phase ends with a working preview and passing tests before the next one starts.

| Phase | Delivers | Needs from you |
| --- | --- | --- |
| 1. Foundation | Migrations, RLS, role rules, automated database tests in GitHub Actions, security headers | Supabase staging project |
| 2. Accounts | Register, verify, sign in, reset, Google, two-step, deletion, email templates | Domain, Resend, Google |
| 3. User dashboard | Profile, settings, history, activity, notifications, privacy, support | Nothing |
| 4. Transfers | Transfer API moved to Supabase, transfer history, live status | R2 keys |
| 5. Admin app | Everything in section 5 | Second Vercel project |
| 6. Launch | [Security review](SECURITY-REVIEW.md), updated privacy policy and terms, setup guide, production | Production project, final approval |

**How it is tested:** every migration runs on a real PostgreSQL database in GitHub Actions. The tests act as a guest, a user, a second user and each staff role, and confirm that every forbidden action is refused. Sign-in, email and transfers are then tested on staging.

**Also needed before launch:** the privacy policy must describe accounts and stored history. As you will hold personal data, consider having the policy and terms checked by a lawyer.
