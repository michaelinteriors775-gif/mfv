/* Account service settings. These values are public by design: Row Level Security protects the data.
   Never put a secret key (sb_secret_...) here. */
window.MFV.platform = (() => {
  const live = false;   // set to true to switch accounts and cloud links on for the public site, once the database is set up and tested
  const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const project = {
    supabaseUrl: 'https://gwhjlmlameddcxyuaxwn.supabase.co',
    supabaseKey: 'sb_publishable_bO_F3_kCDRADFGK-2-EVnQ_adraZbwJ',
    google: false,        // true once Google sign-in is set up in Supabase
    turnstileKey: ''      // Cloudflare Turnstile site key, once bot protection is on in Supabase
  };
  return live || local ? project : { supabaseUrl: '', supabaseKey: '', google: false, turnstileKey: '' };
})();
