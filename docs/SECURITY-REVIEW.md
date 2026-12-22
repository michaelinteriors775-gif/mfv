# Security review before launch (22 December 2026)

A read-through of phases 1 to 5: database rules, server functions, the main site, the admin app and the build workflow. It was done by Claude, not by an independent tester.

## Fixed

| Found | Fix |
| --- | --- |
| Staff could read the profiles and activity tables directly, without the log entry that opening a record leaves | Direct access removed. Both now come only from `admin_view_user`, which always logs. Tested in `03_staff.sql` and `07_admin.sql` |
| The site allowed code built from text (`'unsafe-eval'`), because the HEIC library needed it | Library replaced with `heic-to`. The setting now allows only WebAssembly |
| The GitHub workflow used version tags that their owners can move, in a job that will hold deploy keys | Fixed to exact commits |
| No test covered which private database functions a browser role can run | Added to `01_lockdown.sql` |

## Checked, no change needed

- Every table has Row Level Security. Guests can read only public settings.
- Staff powers need an enabled role, an active account and two-step sign-in, checked in the database on every call. Nobody can change their own role, and the last Super Admin cannot be removed.
- Transfer codes and sender tokens are stored only as hashes. Limits and download counts are enforced in one database step.
- Email links use the site's own address, never one from the request. The sign-in email hook checks a signature.
- Text from users is escaped before it is shown, on both sites and in emails.
- A search of the whole Git history for common key formats found only a published example key.

## Known limits

- The PDF and text recognition workers load from jsDelivr at a fixed version, but browsers cannot check their fingerprint as they do for the other libraries.
- Someone with a banned account can register again with a different email address.
- Staff who can look up users can page through the email list. Searches are not logged; opening a record is.
- Anyone can call the public functions. Limits stop abuse of the data, but a flood of requests could still use up the free monthly allowance.

## To check on staging

- The visitor's address reaches the functions as `cf-connecting-ip` and cannot be faked, because the hourly limits depend on it.
- The account functions work with the new secret key alone.
- Two-step sign-in is required to change a password or email address when it is switched on.
- Sign-in, email, Google and storage work with the real services.

## Before real users

- Set `contactEmail` in `js/core.js`. The privacy policy and terms send people to the contact page.
- Have a lawyer read the privacy policy and terms, including the minimum age of 13.
- Move to a Supabase plan with backups.
