/* Same project as the main site. These values are public by design: the database decides what each person may do.
   Never put a secret key (sb_secret_...) here. */
window.MFV_ADMIN = {
  supabaseUrl: 'https://gwhjlmlameddcxyuaxwn.supabase.co',
  supabaseKey: 'sb_publishable_bO_F3_kCDRADFGK-2-EVnQ_adraZbwJ',
  turnstileKey: '',  // the same Turnstile site key as the main site, if bot protection is on
  // On this computer the links go to the local copy, because accounts are still off on the public site.
  siteUrl: /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'http://' + location.hostname + ':8080' : 'https://mfv-six.vercel.app'
};
