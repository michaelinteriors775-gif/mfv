/* Same project as the main site. These values are public by design: the database decides what each person may do.
   Never put a secret key (sb_secret_...) here. */
window.MFV_ADMIN = {
  supabaseUrl: '',   // https://<project-id>.supabase.co
  supabaseKey: '',   // sb_publishable_...
  turnstileKey: '',  // the same Turnstile site key as the main site, if bot protection is on
  siteUrl: 'https://mfv-six.vercel.app'
};
