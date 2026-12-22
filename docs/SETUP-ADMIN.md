# Admin app setup (Phase 5)

Do [SETUP-DATABASE.md](SETUP-DATABASE.md) and [SETUP-ACCOUNTS.md](SETUP-ACCOUNTS.md) first. The admin app is a second website, made from the `admin/` folder, that uses the same Supabase project.

## 1. Connect it

In `admin/config.js`, enter the project address, the **publishable** key, the main site's address and, if bot protection is on, the same Turnstile site key. All of these are safe to publish. Never put a secret key there.

## 2. Host it

In Vercel, add a **new project** from the same GitHub repository:

| Setting | Value |
| --- | --- |
| Root Directory | `admin` |
| Framework preset | Other |
| Build command | None |

If bot protection is on, add the new address to the Turnstile widget's allowed hostnames.

## 3. Create the first Super Admin

1. Register on the **main** site and confirm your email.
2. Turn on two-step sign-in under **Account > Security**. The admin app refuses staff without it.
3. In Supabase, open the **SQL Editor** and run this once with your own address:

```sql
select private.bootstrap_super_admin('you@example.com');
```

4. Sign in to the admin app. Add everyone else under **Staff**.

Add a second Super Admin you trust. If you lose your authenticator and are the only one, you have to repair it in the Supabase dashboard.

Staff sign in with a password. Someone who registered with Google can set one with "Forgot your password?" on the main site.

## What each role can do

See the table in [ARCHITECTURE.md](ARCHITECTURE.md#5-admin-application). The database enforces it. The app only hides what a role can't use.

## Good to know

- Every action, and every time staff open someone's account record, goes in the audit log.
- Reasons for suspending or banning are **emailed to the person**.
- Staff can't see file names, file contents or which tools a person used.
- The session ends when the tab closes or after 30 minutes without activity.
- Queued email needs Resend, and the project address saved with `private.set_project_url` (see [SETUP-TRANSFER.md](../SETUP-TRANSFER.md)). `email_daily_limit` leaves room for sign-up and reset emails, which are sent directly.
- Unsubscribe links are signed with the project's secret key. If you replace that key, links in older emails stop working; people can still opt out under Privacy.

## Check on staging

- Sign in as each role and confirm the sections match the table.
- Suspend a test account while it is signed in: it should lose access, and get an email.
- Reply to a support request, and check the user gets a notification and an email but never sees private notes.
- Remove a live link, and check it stops working and its file disappears from R2.
- Send an announcement by email to a test account that opted in, and unsubscribe using the link.
- Change the site message under Settings, and reload the main site.
