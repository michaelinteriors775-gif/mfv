# Database setup (Phase 1)

The database is defined by the files in `supabase/migrations/`. Never change tables by hand in the dashboard: add a new migration, so staging and production stay the same.

## Automated tests

Every push that touches `supabase/` runs `.github/workflows/database.yml` on GitHub. It starts a real Supabase database, applies every migration, and runs the checks in `supabase/tests/`. No keys are needed.

| File | Checks |
| --- | --- |
| `01_lockdown.sql` | Nothing is reachable unless it is on a reviewed list |
| `02_users.sql` | Guests and users see only their own data; suspension; deletion |
| `03_staff.sql` | What each staff role can and cannot do; the audit log |
| `04_accounts.sql` | Two-step enforcement, sign-in hooks, security records |
| `05_support.sql` | Support requests: ownership, size limits, daily limits |
| `06_transfers.sql` | Cloud links: every limit, download counting, expiry, and stored files always being deleted |
| `07_admin.sql` | The admin functions: each role's limits, logging, and the email queue |
| `08_controls.sql` | Platform switches, profile pictures, signed-in devices, notification choices, support categories |

The same tests run a second time on a database made from the single file `supabase/setup.sql`. After adding a migration, run `bash supabase/build-setup.sh` to refresh that file.

## Apply the database to the project

The project is `gwhjlmlameddcxyuaxwn`. Use **one** of these. Both record what was applied, so you can start with B and move to A later.

**A. Through GitHub (recommended).** It also publishes the server functions, which the SQL Editor cannot do. Follow "Connect GitHub" below.

**B. By hand.** In Supabase, open **SQL Editor > New query**, paste the whole of `supabase/setup.sql` and press **Run**. It works only on an empty project, and changes nothing if any part fails. The result should read `MFV database ready: 19 tables`. This sets up the database only, not the server functions.

Then run this once, so the database can call the server functions:

```sql
select private.set_project_url('https://gwhjlmlameddcxyuaxwn.supabase.co');
```

## Connect GitHub

Do these yourself. Keep keys and passwords out of the code and out of chat.

1. Have the project's database password ready. If you don't have it, reset it in Supabase under **Database > Settings**.
2. In Supabase, open your account's **Access Tokens** page and create a token.
3. In GitHub, open the `mfv` repository, then **Settings > Environments**, and create an environment named `staging`. Add:

| Type | Name | Value |
| --- | --- | --- |
| Secret | `SUPABASE_ACCESS_TOKEN` | The token from step 2 |
| Secret | `SUPABASE_DB_PASSWORD` | The password from step 1 |
| Variable | `SUPABASE_PROJECT_ID` | `gwhjlmlameddcxyuaxwn` |

The token needs access to this project with these permissions: **Read only** for Project settings, API keys, API key secrets and Connection pooling; **Read and write** for Database and Edge Functions. Without Connection pooling, the update fails with "IPv6 is not supported". The password must be a **secret**: variables are shown in plain text.

4. Push the code to a branch named `staging`. If the tests pass, GitHub applies the migrations to the staging project.

## Create the first Super Admin (after accounts launch in Phase 2)

Register and verify your own account on the site. Then run this once in the Supabase **SQL Editor**, with your own email:

```sql
select private.bootstrap_super_admin('you@example.com');
```

It works only while no Super Admin exists. Staff powers also need two-step verification, which you set up on the site first.

## Rules to keep

- Staff changes go through the `admin_` database functions. Each checks permission, requires a reason and writes the audit log in one step.
- New tables start closed. Turn on Row Level Security, then add the grants and policies it needs, and update `01_lockdown.sql`.
- `transfer_sessions` and `transfer_files` must be read by naming columns. `select *` is refused, because some columns are secret.

## Security headers

`vercel.json` sets a Content Security Policy that lists every script the site may load, and `js/core.js` holds a hash for each library. When you change a library version, update both, then test the tools that use it, including OCR and HEIC.

The policy blocks code built from text (`eval`). `'wasm-unsafe-eval'` allows only WebAssembly, which text recognition needs. Do not add `'unsafe-eval'` back: choose a library that works without it.
