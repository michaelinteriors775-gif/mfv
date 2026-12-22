# Account setup (Phase 2)

Do [SETUP-DATABASE.md](SETUP-DATABASE.md) first. Set up **staging** now, and repeat for production at launch. Enter secret values only in the Supabase dashboard, never in the code or in chat. Dashboard names may differ slightly.

## 1. Sign-in settings (Supabase > Authentication)

| Setting | Value |
| --- | --- |
| Site URL | The address of the site you are testing |
| Redirect URLs | The same address, plus `http://localhost:8080` for staging only |
| Confirm email | On |
| Secure email change | On |
| Secure password change | Off. It needs an extra emailed code that the site does not have, and "Require current password" already protects this |
| Require current password | On |
| Minimum password length | 10 |
| Authenticator app (TOTP) | On |

## 2. Hooks (Authentication > Hooks)

| Hook | Type | Choose |
| --- | --- | --- |
| Before User Created | Postgres | `public.hook_before_user_created` |
| Custom Access Token | Postgres | `public.hook_access_token` |
| Send Email | HTTPS | `https://PROJECT-ID.supabase.co/functions/v1/send-email`. Turn on only after step 4 |

## 3. Server addresses (needed now)

In **Edge Functions > Secrets**, add:

| Name | Value |
| --- | --- |
| `SITE_URL` | The site address, no slash at the end |
| `ALLOWED_ORIGINS` | Other allowed addresses, separated by commas. `http://localhost:8080` for staging only |

Without `SITE_URL` the functions refuse every request.

## 4. Email (needs your domain)

1. In Resend, add your domain and copy the DNS records it shows to where you bought the domain.
2. Create an API key that can only send.
3. In Supabase, open **Edge Functions > Secrets** and add:

| Name | Value |
| --- | --- |
| `RESEND_API_KEY` | From Resend |
| `EMAIL_FROM` | For example `MFV <hello@your-domain.com>` |
| `SEND_EMAIL_HOOK_SECRET` | Generated on the Send Email hook page. Starts with `v1,whsec_` |

4. Turn on the Send Email hook, and the security notification emails (password, email and two-step changes).

**Before you have a domain:** leave the Send Email hook off. Supabase's own sender reaches only members of your Supabase team, 2 an hour. Its email templates are locked until you connect your own sender, so they use the standard links. Those work, but only in the browser where the person started.

**If you connect a custom SMTP sender instead of the hook,** open **Email Templates** and change these links so they work in any browser:

| Template | Link |
| --- | --- |
| Confirm sign up | `{{ .SiteURL }}/?token_hash={{ .TokenHash }}&type=signup` |
| Reset password | `{{ .SiteURL }}/?token_hash={{ .TokenHash }}&type=recovery` |
| Change email address | `{{ .SiteURL }}/?token_hash={{ .TokenHash }}&type=email_change` |

## 5. Google sign-in (optional)

1. In Google Cloud, create a project, fill in the consent screen and create a **Web application** OAuth client.
2. As the redirect URI, use the callback address shown on Supabase's Google provider page.
3. Paste the client ID and secret into that Supabase page.
4. Set `google: true` in `js/config.js`.

Until you pay for a Supabase custom domain, Google shows `PROJECT-ID.supabase.co` on its sign-in screen.

## 6. Bot protection (before launch)

Create a Cloudflare Turnstile widget for the site. Put its secret in Supabase's bot protection settings and its site key in `js/config.js`. Do both together: if only one is set, sign-in fails.

## 7. Turn accounts on

The project address and publishable key are already in `js/config.js`. Both are safe to publish. On `localhost` accounts are on, so you can test. On the public site they stay off until you change `live` to `true` in that file. Do that only after the checks below pass.

MFV has no build step, so it does not read `.env.local`. That file is kept only for tools that expect it, and Git ignores it.

## Check on staging

- Register, confirm by email and sign in. Open the email on a different device too. (Needs step 4.)
- Reset the password. Confirm that the old one fails and other devices are signed out.
- Turn on two-step sign-in, sign out and back in.
- Change the email address, using both links.
- Delete the account and confirm it can't sign in.
- Set `signups_enabled` to `false` in `platform_settings`, and confirm registration is refused.

- Sign in with "Keep me signed in" unticked, and check that closing the tab signs you out.
- Add, change and remove a profile picture.
- Under Security, sign out one other device.
- In the admin app, pause a tool, and check the site shows it as paused within five minutes.
- Convert a file while signed in, and check it appears under Conversions. Turn history off and check the next one does not.
- Change the password with the site open in another tab. The Notifications badge should go up by itself.
- Open a support request and reply to it.
- Download your data, and check the file opens.

Next: [SETUP-ADMIN.md](SETUP-ADMIN.md).

## Before real users register

The privacy policy and terms describe accounts as soon as they are switched on. Check them against how you run the service, and set `contactEmail` in `js/core.js`.
