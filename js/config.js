/* Account service settings. These values are public by design: Row Level Security protects the data.
   Never put a secret key (sb_secret_...) here. Accounts stay hidden until both of the first two are set. */
window.MFV.platform = {
  supabaseUrl: '',      // https://<project-id>.supabase.co
  supabaseKey: '',      // sb_publishable_...
  google: false,        // true once Google sign-in is set up in Supabase
  turnstileKey: ''      // Cloudflare Turnstile site key, once bot protection is on in Supabase
};
